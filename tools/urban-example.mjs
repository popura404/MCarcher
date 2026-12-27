import assert from 'node:assert/strict'
import {mkdir,readFile,readdir,writeFile} from 'node:fs/promises'
import {join,resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {gzipSync,gunzipSync} from 'node:zlib'
import {performance} from 'node:perf_hooks'
import {openWorld,blockAt} from '../world/index.cjs'
import {archive} from '../world/test/fixtures.cjs'
import {bundle} from '../tests/bundle.mjs'
import {flatSite,planningContext} from '../tests/fixtures/planning.mjs'

const {planDistrict,districtProject,createSession,serialize,initialView,parseProject,design,stateResolver}=bundle(`
 export {planDistrict} from './src/urban/plan'
 export {districtProject} from './src/urban/stage'
 export {createSession} from './mcp/session'
 export {serialize,initialView,parseProject,design} from './src/model'
 export {stateResolver} from './src/registry'
`)
const rounded=v=>Math.round(v*100)/100
const time=()=>performance.now()

/** Independently read every emitted cell, including explicit air and overlaps,
 * from the generated Java save. Never infer success from the export counts. */
export async function verifyUrbanWorld(project,folder){
 const expected=new Map(),normalize=stateResolver(project.catalog?.blocks)
 design(project.objects,(x,y,z,state)=>{
  const key=[x>>4,z>>4].join()
  if(!expected.has(key))expected.set(key,new Map())
  expected.get(key).set(y*256+(z&15)*16+(x&15),normalize(state))
 })
 const world=await openWorld(folder,'minecraft:overworld',{cacheMiB:8})
 let cells=0,solid=0
 try{
  assert.equal(world.info.dataVersion,3465)
  for(const [key,entries] of expected){
   const [cx,cz]=key.split(',').map(Number),c=await world.getChunk(cx,cz,true)
   assert.ok(c&&!c.partial,'未生成完整区块 '+key)
   for(const [pos,state] of entries){
    const x=cx*16+(pos&15),y=Math.floor(pos/256),z=cz*16+((pos>>4)&15)
    const actual=blockAt(c,x,y,z)
    if(state!==actual)assert.equal(actual,state,'读回不一致 '+[x,y,z].join())
    cells++
    if(actual!=='minecraft:air')solid++
   }
  }
  return {chunks:expected.size,cells,solid,dataVersion:world.info.dataVersion}
 }finally{await world.close()}
}

export async function pack(folder,name){
 const files=[[name+'/level.dat',await readFile(join(folder,'level.dat'))]]
 for(const f of (await readdir(join(folder,'region'))).sort()){
  assert.match(f,/^r\.-?\d+\.-?\d+\.mca$/)
  files.push([name+'/region/'+f,await readFile(join(folder,'region',f))])
 }
 return archive(files)
}

export async function generateExample(folder,site,options={}){
 const root=resolve(folder),{area,counts,connections,seed,project}=site
 if(project.world)throw Error('演示只接受未关联存档的合成平地工程')
 const name=options.name??'MCarcher-Neighborhood',signal=new AbortController().signal
 if(!/^MCarcher-[a-zA-Z0-9-]+$/.test(name))throw Error('无效的演示存档名称')
 const view={...initialView(),mode:'3d',zoom:options.zoom??4.3,pitch:.84,angle:.44,...options.view}
 const params={area,connections,counts,seed,...options.params}
 await mkdir(root)
 const original=serialize(project,view)
 await writeFile(join(root,'site.mcs'),gzipSync(original),{flag:'wx'})
 const times={},start=time()
 const preview=await planDistrict(planningContext(site),params,{signal})
 times.previewMs=rounded(time()-start)
 assert.ok(preview.ready,JSON.stringify(preview.issues))
 assert.deepEqual(preview.placed,counts)
 const existing=project.objects.filter(o=>o.kind==='building'&&!o.hidden).length
 assert.equal(preview.access.passed,Object.values(counts).reduce((a,b)=>a+b,0)+existing)
 assert.equal(serialize(project,view),original)
 const accepted=districtProject(project,preview)
 const session=await createSession({root,project:'site.mcs'})
 let revision=(await session.call('studio_status',{},signal)).revision
 async function call(tool,params){
  const r=await session.call(tool,{...params,revision},signal)
  revision=r.revision
  return r
 }
 try{
  let t=time()
  const trial=await call('plan_district',params)
  times.servicePreviewMs=rounded(time()-t)
  assert.equal(trial.ready,true)
  assert.deepEqual(trial.placed,counts)
  const applied=await call('apply_district',{districtId:trial.districtId,confirm:true})
  assert.equal(applied.added,preview.items.length)
  assert.equal((await call('studio_status',{})).undo,1)
  assert.equal((await call('manage_design',{action:'undo'})).objects,project.objects.length)
  assert.equal((await call('manage_design',{action:'redo'})).objects,accepted.objects.length)
  const save=await call('save_project',{path:'district.mcs'})
  const text=gunzipSync(await readFile(join(root,'district.mcs'))).toString('utf8')
  const readback=parseProject(text)
  assert.deepEqual(JSON.parse(serialize(readback,readback.view)),JSON.parse(text))
  const geometry=p=>JSON.parse(serialize(p,view)).objects.map(({id,...o})=>o)
  assert.deepEqual(geometry(readback),geometry(accepted))
  assert.deepEqual(readback.marks,accepted.marks)
  assert.deepEqual(readback.zones,project.zones)
  assert.equal((await call('open_project',{mode:'open',path:'district.mcs'})).objects,accepted.objects.length)
  t=time()
  const world=await call('export_design',{format:'world',path:name,name:project.name,dryRun:false,spawn:options.spawn})
  assert.equal(world.valid,true,JSON.stringify(world.issues))
  times.exportMs=rounded(time()-t)
  const dir=join(root,name)
  t=time()
  const verified=await verifyUrbanWorld(readback,dir)
  times.readbackMs=rounded(time()-t)
  const zip=await pack(dir,name)
  await writeFile(join(root,name+'.zip'),zip,{flag:'wx'})
  const result={name,seed,area,counts,objects:accepted.objects.length,added:preview.items.length,
   roads:preview.network.roads.length,lots:preview.lots.length,joins:preview.network.joins.length,
   deadEnds:preview.network.deadEnds.length,access:preview.access.passed,
   batches:preview.batches.map(b=>({objects:b.ids.length,estimated:b.estimated,writes:b.writes})),
   world:{batches:world.batches,changes:world.changes,chunks:world.chunks,regions:world.regions,bytes:world.bytes,spawn:world.spawn},
   projectBytes:save.bytes,zipBytes:zip.length,verified,times,peakRssMiB:rounded(process.resourceUsage().maxRSS/1024)}
  await writeFile(join(root,'results.json'),JSON.stringify(result,null,2)+'\n',{flag:'wx'})
  return result
 }finally{await session.close()}
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 if(process.argv.length!==3)throw Error('用法  npm run planning:sample -- <新目录>')
 console.log(await generateExample(process.argv[2],flatSite()))
}
