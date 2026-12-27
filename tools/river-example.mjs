import assert from 'node:assert/strict'
import {readFile,writeFile} from 'node:fs/promises'
import {join,resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {gzipSync,gunzipSync} from 'node:zlib'
import {riverSite,scaleSite,planningContext} from '../tests/fixtures/planning.mjs'
import {bundle} from '../tests/bundle.mjs'
import {generateExample} from './urban-example.mjs'

const {serialize,parseProject,createSession,planDistrict,replanDistrict,districtProject,interpretDistrict}=bundle(`
 export {serialize,parseProject} from './src/model'
 export {createSession} from './mcp/session'
 export {interpretDistrict} from './src/urban/intent'
 export {planDistrict,replanDistrict} from './src/urban/plan'
 export {districtProject} from './src/urban/stage'
`)
const read=async file=>parseProject(gunzipSync(await readFile(file)).toString())
const shape=p=>JSON.parse(serialize(p,p.view)).objects.map(({id,...o})=>o).sort((a,b)=>a.name.localeCompare(b.name))
export const instruction='沿河建一片九十年代工业区。仓库靠货运路，工人住宅靠东，沿街放几间商铺。保留旧厂房和河岸绿带，别堵住原来的入口。'
const sparse='只把东侧住宅改得更疏'

export async function riverExample(output){
 const root=resolve(output),site=riverSite(),base={area:site.area}
 const understanding=interpretDistrict(site.project,instruction,base)
 assert.deepEqual(understanding.questions,[])
 const params=understanding.spec
 const report=await generateExample(root,site,{name:'MCarcher-River',view:{zoom:2.35,pitch:1,angle:.27},spawn:{x:0,z:4},params})
 assert.deepEqual(report.world.spawn,{x:0,y:65,z:4})
 const source=await read(join(root,'site.mcs')),ctx=planningContext(site,source)
 const c=await planDistrict(ctx,params)
 const full=districtProject(source,c)
 const fromMcp=await read(join(root,'district.mcs'))
 assert.deepEqual(shape(fromMcp),shape(full))
 const change=interpretDistrict(source,sparse,undefined,c)
 const edit={...change.edit,lockLotIds:c.lots.filter(l=>l.use==='warehouse').map(l=>l.id),
  lockAreas:[{...base.area,maxX:-1}]}
 const revised=await replanDistrict(ctx,c,edit)
 assert.ok(revised.ready,JSON.stringify(revised.issues))
 assert.equal(revised.placed.residential,7)
 const reduced=districtProject(source,revised)
 // Both files use the same identifiers for every retained object.
 for(const [name,p] of [['river',full],['sparse',reduced]]){
  const file=join(root,name+'.mcs')
  await writeFile(file,gzipSync(serialize(p,source.view)),{flag:'wx'})
  assert.deepEqual((await read(file)).objects,p.objects)
 }
 const session=await createSession({root,project:'site.mcs'}),signal=new AbortController().signal
 try{
  const {revision}=await session.call('studio_status',{},signal)
  const call=(name,params)=>session.call(name,{revision,...params},signal)
  const understood=await call('interpret_district',{prompt:instruction,base})
  assert.deepEqual(understood.spec,params)
  const trial=await call('plan_district',understood.spec)
  assert.ok(trial.ready)
  const {districtId}=trial
  const adjustment=await call('interpret_district',{prompt:sparse,districtId})
  assert.deepEqual(adjustment.edit,change.edit)
  const next=await call('replan_district',{districtId,edit})
  assert.ok(next.ready)
  assert.equal(next.diff.retained.length,revised.diff.retained.length)
  const accepted=await call('apply_district',{districtId:next.districtId,confirm:true})
  await session.call('save_project',{revision:accepted.revision,path:'sparse-mcp.mcs'},signal)
  const fromService=await read(join(root,'sparse-mcp.mcs'))
  assert.deepEqual(shape(fromService),shape(reduced))
  assert.deepEqual(fromService.marks,reduced.marks)
 }finally{await session.close()}
 const result={...report,instruction,summary:understanding.summary,params,survey:c.survey,
  construction:c.construction,warehouseOnMain:c.lots.filter(l=>l.use==='warehouse'&&l.roadId===c.network.roads[0].id).length,
  shopOnMain:c.lots.filter(l=>l.use==='shop'&&l.roadId===c.network.roads[0].id).length,
  revision:{prompt:sparse,summary:change.summary,locks:edit.lockLotIds.length,areas:edit.lockAreas,
   gap:revised.spec.gap,placed:revised.placed,access:revised.access.passed,retained:revised.diff.retained.length,
   removed:revised.diff.removed.length,batches:revised.batches.map(b=>b.ids.length)}}
 await writeFile(join(root,'river.json'),JSON.stringify(result,null,2)+'\n',{flag:'wx'})
 return result
}

export async function compareRiverEditor(output,desktopDir){
 for(const [name,received] of [['river','accepted'],['sparse','sparse']]){
  const a=await read(join(output,name+'.mcs')),b=await read(join(desktopDir,received+'.mcs'))
  assert.deepEqual(shape(a),shape(b))
  assert.deepEqual(a.marks,b.marks)
  assert.deepEqual(a.zones,b.zones)
  assert.deepEqual(a.objects[0].heights,b.objects[0].heights)
  console.log(name,a.objects.length,'objects and all materials match the editor')
 }
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 if(process.argv[2]==='--compare'&&process.argv.length===5)await compareRiverEditor(process.argv[3],process.argv[4])
 else if(process.argv[2]==='--scale'&&process.argv.length===4)console.log(await generateExample(process.argv[3],scaleSite(),{
  name:'MCarcher-Eastport',view:{zoom:2.78,pitch:.608,angle:0},spawn:{x:0,z:4}
 }))
 else if(process.argv.length===3)console.log(await riverExample(process.argv[2]))
 else throw Error('用法  npm run planning:river -- [--scale] <新目录>，或追加 --compare <样例目录> <桌面场景目录>')
}
