import test from 'node:test'
import assert from 'node:assert/strict'
import {copyFile,readFile} from 'node:fs/promises'
import {join} from 'node:path'
import {gunzipSync} from 'node:zlib'
import {temporary} from '../world/test/fixtures.cjs'
import {readHeight} from '../world/height.cjs'
import {openWorld} from '../world/index.cjs'
import {bundle} from './bundle.mjs'
import {planningContext} from './fixtures/planning.mjs'
import {box} from './fixtures/nature.mjs'
import {valleyArea as area,surfaceY} from './fixtures/terrain-sources.mjs'
import {unpackTerrainWorld,verifyTerrainWorld,valleyReference} from '../tools/nature-example.mjs'
import {exportExampleWorld} from '../tools/example-world.mjs'

const {
 parseProject,serialize,design,fresh,initialView,createGrid,compareTerrain,acceptNature,previewNature,
 natureProject,archiveDelta,archiveSnapshot,parseRecipe,copyRecipe,mapRecipe,exportRecipe,reviseRecipe,BrushStroke,createSession
}=bundle(`
 export {parseProject,serialize,design,fresh,initialView} from './src/model'
 export {createGrid} from './src/terrain/grid'
 export {compareTerrain} from './src/terrain/sources'
 export {acceptNature,previewNature,natureProject} from './src/terrain/plan'
 export {archiveDelta,archiveSnapshot} from './src/archive'
 export {parseRecipe,copyRecipe,mapRecipe,exportRecipe,reviseRecipe} from './src/terrain/recipes'
 export {BrushStroke} from './src/brush'
 export {createSession} from './mcp/session'
`)

const file=suffix=>new URL('../docs/examples/v0.7-'+suffix,import.meta.url)
const report=JSON.parse(await readFile(new URL('../docs/verification/v0.7-nature.json',import.meta.url),'utf8'))
const encoded=p=>serialize(p,p.view??initialView())
const deserialized=p=>JSON.parse(encoded(p))
async function project(key){
 const text=gunzipSync(await readFile(file(key+'.mcs'))).toString('utf8')
 const p=parseProject(text)
 assert.deepEqual(deserialized(p),JSON.parse(text))
 assert.equal(p.world,undefined)
 return p
}
async function temp(t){
 const tmp=await temporary()
 t.after(()=>tmp.cleanup())
 return tmp.dir
}

test('T1–T3 · 核对原始河谷，快照、灰度重建和双幅工程导出后逐格一致',async t=>{
 const root=await temp(t)
 const [site,snapshot,image,both]=await Promise.all(['site','snapshot','heightmap','comparison'].map(project))
 assert.equal(site.objects.length,0)
 assert.equal(site.format,'mc-map-studio-1')
 assert.equal(both.objects.length,2)
 for(const p of [both,snapshot,image])assert.equal(p.format,'mc-map-studio-3')
 const full=createGrid(snapshot,area),rebuilt=createGrid(image,area)
 const combined=createGrid(both,report.comparison.area)
 for(const [key,expected,grid] of [
  ['source',report.source,valleyReference()],['snapshot',report.snapshot.world,full],
  ['heightmap',report.heightmap.world,rebuilt],['comparison',report.comparison.world,combined]
 ]){
  // The original valley is an input. Rebuild its three derivatives from the saved projects.
  const path=join(root,key),zip=key==='source'?file('source.zip'):join(root,key+'.zip')
  if(key!=='source')await exportExampleWorld('v0.7-'+key,zip)
  await unpackTerrainWorld(zip,expected.prefix,path)
  const result=await verifyTerrainWorld(path,grid.area??area,grid)
  assert.deepEqual(result,expected.verified)
  assert.equal(result.quarts,key==='comparison'?3024:1344)
  assert.equal(result.cells,key==='comparison'?193536:86016)
  assert.equal(result.sources,key==='comparison'?2304:1152)
 }
 const exact=compareTerrain(full,combined,area,{x:-40,y:0,z:0},true)
 assert.equal(exact.changed+exact.unknown,0,JSON.stringify(exact.first))
 const heights=compareTerrain(full,combined,area,{x:40,y:0,z:0})
 assert.equal(heights.elevation+heights.unknown+heights.material,0)
 assert.equal(heights.missing,3072)
 assert.ok(heights.flags.every(n=>n===4))
 const changed=compareTerrain(full,rebuilt,area,undefined,true)
 assert.equal(changed.changed,report.heightmap.volume.changed)
 assert.ok(changed.changed>0,'灰度图无法提供洞穴与上覆物，必须单列统计')
 assert.deepEqual(changed.first,report.heightmap.volume.first)
 assert.equal(full.block(-22,57,16),'minecraft:cave_air')
 assert.notEqual(rebuilt.block(-22,57,16),'minecraft:cave_air')
 let differences=0
 for(let x=-32;x<32;x++)for(let z=-24;z<24;z++){
  const h=surfaceY(x,z)
  for(const [g,i] of [[full,x],[combined,x-40],[rebuilt,x],[combined,x+40]]){
   const c=g.column(i,z)
   assert.equal(c.ground,h)
   assert.equal(c.depth,Math.max(0,63-h))
   assert.equal(c.water,h<63?63:null)
  }
  if(x%4||z%4)continue
  for(let y=52;y<=79;y+=4){
   const original=full.biome(x,y,z)
   assert.equal(combined.biome(x-40,y,z),original)
   if(rebuilt.biome(x,y,z)!==original)differences++
  }
 }
 assert.equal(differences,35)
})

test('T2 / T3 · 独立读取 8 与 16 位 PNG、湿区及 JSON，重建与发布的每个区块完全相同',async()=>{
 const original=await project('heightmap'),site=await project('site')
 const ref=original.objects[0].nature
 const recipe=parseRecipe(await readFile(file('recipe.json'),'utf8'))
 assert.equal(recipe.seed,1997)
 assert.ok(recipe.layers.length>=5)
 assert.equal(recipe.layers.filter(l=>l.role==='water').length,1)
 assert.deepEqual(recipe,ref.parameters.recipe)
 for(const suffix of ['heightmap-8.png','heightmap.png']){
  const image=readHeight(await readFile(file(suffix)))
  const spec={kind:'heightmap',baseY:52,waterY:63,recipe,
   field:{...image,min:0,max:255,x:-32,z:-24,invert:false,sampling:'nearest'},
   wet:{...readHeight(await readFile(file('wet.png'))),sampling:'nearest'}}
  const ctx=planningContext({project:site})
  const candidate=await previewNature(ctx,{area,spec})
  assert.ok(candidate.ready,JSON.stringify(candidate.stats.problems))
  const accepted=await acceptNature(ctx,structuredClone(candidate))
  assert.deepEqual(accepted.objects[0].nature,ref)
  assert.equal(site.objects.length,0)
 }
})

test('T3 · 改坡度门槛只影响陡坡，交换配方后按区块倒序生成与整图一致',async()=>{
 const p=await project('heightmap'),layer=p.objects[0]
 const params=layer.nature.parameters
 const original=createGrid(p,area)
 const count=[]
 for(const threshold of [35,60]){
  const recipe=copyRecipe(params.recipe,'rock-slope')
  const layers=structuredClone(recipe.layers)
  const surface=layers.find(l=>l.role==='surface')
  const mix=[{state:'minecraft:granite',weight:1},{state:'minecraft:andesite',weight:1}]
  surface.rules.push({id:'steep',priority:10,when:{depth:[0,0],slope:[threshold,90]},material:mix})
  const exchange=exportRecipe(reviseRecipe(recipe,{layers}))
  const spec={...params,recipe:parseRecipe(exchange)}
  const ctx=planningContext({project:p})
  const c=await previewNature(ctx,{area,spec,replaceId:layer.id})
  assert.ok(c.ready,JSON.stringify(c.stats.problems))
  const grid=createGrid(parseProject(encoded(await acceptNature(ctx,c))),area)
  let hits=0
  const materials=new Set()
  for(let x=-32;x<=31;x++)for(let z=-24;z<=23;z++){
   const x0=Math.max(-32,x-1),x1=Math.min(31,x+1),z0=Math.max(-24,z-1),z1=Math.min(23,z+1)
   const dx=(surfaceY(x1,z)-surfaceY(x0,z))/(x1-x0),dz=(surfaceY(x,z1)-surfaceY(x,z0))/(z1-z0)
   const h=surfaceY(x,z)
   const steep=h>=63&&Math.atan(Math.hypot(dx,dz))*180/Math.PI>=threshold
   for(let y=area.minY;y<=area.maxY;y++){
    const s=grid.block(x,y,z)
    if(y===h&&steep){
     hits++;materials.add(s)
     assert.equal(grid.rule(x,y,z),'steep')
    }else assert.equal(s,original.block(x,y,z),[x,y,z].join())
   }
  }
  count.push(hits)
  assert.equal(c.stats.rules.steep,hits)
  assert.deepEqual(materials,new Set(mix.map(m=>m.state)))
  if(threshold===35)for(let cx=1;cx>=-2;cx--)for(let cz=1;cz>=-2;cz--){
   const clip=box(cx*16,cx*16+15,Math.max(-24,cz*16),Math.min(23,cz*16+15),52,79)
   const other=planningContext({project:fresh('导入配方')})
   const tile=await previewNature(other,{area:clip,spec:{...params,recipe:parseRecipe(exchange)}})
   assert.ok(tile.ready,JSON.stringify(tile.stats.problems))
   const piece=createGrid(await acceptNature(other,tile),clip)
   const delta=compareTerrain(grid,piece,clip,undefined,true)
   assert.equal(delta.changed+delta.unknown,0,JSON.stringify(delta.first))
  }
 }
 assert.ok(count[0]>count[1]&&count[1]>0)
})

test('T3 · 跨四个 X 区块的手工笔触保留，重算只改变岩层，增量保存、撤销与重做一致',async()=>{
 const p=await project('heightmap'),layer=p.objects[0],params=layer.nature.parameters
 const stroke=new BrushStroke('minecraft:bricks',[])
 stroke.sample({x:-18,y:65,z:10});stroke.sample({x:18,y:65,z:10})
 const overlay=stroke.finish(),edited={...p,objects:[layer,overlay]}
 const original=encoded(edited)
 const nextRecipe=mapRecipe(copyRecipe(params.recipe,'tuff-valley'),{'minecraft:stone':'minecraft:tuff'})
 const ctx=planningContext({project:edited})
 const candidate=await previewNature(ctx,{area,replaceId:layer.id,spec:{...params,recipe:nextRecipe}})
 assert.ok(candidate.ready,JSON.stringify(candidate.stats.problems))
 assert.deepEqual(candidate.retained,[overlay.id])
 assert.equal(encoded(edited),original)
 const accepted=await acceptNature(ctx,candidate)
 assert.equal(accepted.objects[0].id,layer.id)
 assert.equal(accepted.objects[0].nature.revision,2)
 assert.equal(accepted.objects[1],overlay)
 const designMap=project=>{
  const result=new Map()
  design(project.objects,(x,y,z,state)=>result.set([x,y,z].join(),state))
  return result
 }
 const before=designMap(edited),after=designMap(accepted)
 assert.equal(after.size,before.size)
 let changed=0,hand=0
 for(const [pos,state] of before){
  const target=state==='minecraft:stone'?'minecraft:tuff':state
  if(state==='minecraft:bricks')hand++
  if(target!==state)changed++
  assert.equal(after.get(pos),target,pos)
 }
 assert.equal(hand,37)
 assert.ok(changed>10000)
 assert.equal(encoded(edited),original)
 // Exercise the actual serialization worker protocol on each transition.
 let previous,worker
 for(const step of [p,edited,accepted,edited,accepted]){
  worker=archiveSnapshot(worker,structuredClone(archiveDelta(previous,step)))
  const saved=serialize(worker,step.view)
  assert.deepEqual(JSON.parse(saved),deserialized(step))
  assert.deepEqual(designMap(parseProject(saved)),step===p?designMap(p):step===edited?before:after)
  previous=step
 }
})

test('T3 · 真实会话跨区块试填、应用、撤销、重做、另存、重开与旧请求失效',async t=>{
 const root=await temp(t),path=join(root,'original.mcs')
 await copyFile(file('heightmap.mcs'),path)
 const session=await createSession({root,project:'original.mcs',enabled:[]})
 try{
  const signal=new AbortController().signal
  const query=(tool,args={})=>session.call(tool,args,signal)
  const first=await query('studio_status')
  let revision=first.revision
  const call=async(tool,args)=>{
   const result=await query(tool,{...args,revision})
   revision=result.revision
   return result
  }
  const points=Array.from({length:37},(_,i)=>[i-18,65,10])
  const read=async()=>(await query('read_blocks',{points})).blocks.map(b=>b.state)
  const original=await read()
  assert.ok(original.every(s=>s&&s!=='minecraft:bricks'))
  const edit={action:'fill',area:box(-18,18,10,10,65,65),state:'minecraft:bricks'}
  assert.equal((await call('edit_selection',{...edit,dryRun:true})).applied,false)
  assert.equal((await query('studio_status')).undo,0)
  assert.deepEqual(await read(),original)
  assert.equal(revision,first.revision)
  assert.equal((await call('edit_selection',{...edit,dryRun:false})).applied,true)
  assert.equal((await query('studio_status')).undo,1)
  assert.notEqual(revision,first.revision)
  const changed=Array(points.length).fill(edit.state)
  assert.deepEqual(await read(),changed)
  await assert.rejects(query('edit_selection',{...edit,dryRun:false,revision:first.revision}),/Stale revision/)
  await call('manage_design',{action:'undo'})
  assert.deepEqual(await read(),original)
  assert.equal((await query('studio_status')).redo,1)
  await call('manage_design',{action:'redo'})
  assert.deepEqual(await read(),changed)
  const saved=await call('save_project',{path:'edited.mcs'})
  assert.equal(saved.format,'mc-map-studio-3')
  const reopened=await call('open_project',{mode:'open',path:'edited.mcs'})
  assert.equal(reopened.objects,2)
  assert.equal(reopened.undo,0)
  assert.deepEqual(await read(),changed)
  assert.deepEqual(await readFile(path),await readFile(file('heightmap.mcs')))
 }finally{await session.close()}
})

test('T1 / T5 · 倒序加载同一河谷，底图方块或群系变化拒绝应用，取消不改工程与源存档',async t=>{
 const root=await temp(t),path=join(root,'source')
 await unpackTerrainWorld(file('source.zip'),report.source.prefix,path)
 const world=await openWorld(path)
 try{
  const {name,dimension,dataVersion}=world.info
  const p={...fresh(name),world:{path:'source',name,dimension,dataVersion}}
  const before=encoded(p)
  let reversed=false,mutation=''
  const ctx=planningContext({project:p,world:world.info,readChunks:async(coords,detail)=>{
   const rows=await world.getChunks(reversed?[...coords].reverse():coords,detail)
   if(reversed)rows.reverse()
   if(mutation){
    // Alter only disposable copies of the response. Never mutate the world cache.
    const i=rows.findIndex(c=>c?.cx===0&&c.cz===0)
    if(i>=0){
     const c=rows[i]=structuredClone(rows[i])
     if(mutation==='block'){
      const s=c.sections.find(s=>s.y===3),pos=12*256
      s.blocks[pos]=(s.blocks[pos]+1)%c.palette.length
     }else{
      const b=c.biomes.find(b=>b.y===3)
      b.cells[48]=(b.cells[48]+1)%b.palette.length
     }
    }
   }
   return rows
  }})
  const request={area,independent:true,spec:{kind:'snapshot',bounds:area,copyBiomes:true,lossless:true}}
  const first=await previewNature(ctx,request)
  assert.ok(first.ready,JSON.stringify(first.stats.problems))
  assert.equal(first.evidence.length,16)
  reversed=true
  const second=await previewNature(ctx,request)
  assert.deepEqual(second.item.nature,first.item.nature)
  assert.deepEqual(second.evidence,first.evidence)
  for(mutation of ['block','biome']){
   await assert.rejects(acceptNature(ctx,first),/底图区块 \(0, 0\) 已变化/)
  }
  mutation=''
  for(const stage of ['精读地形与群系','逐列核对地层与保护范围','核对底图']){
   const cancel=new AbortController()
   const options={signal:cancel.signal,onProgress:(name,done)=>{if(name===stage&&done>0)cancel.abort()}}
   const op=stage==='核对底图'?acceptNature(ctx,second,options):previewNature(ctx,request,options)
   await assert.rejects(op,{name:'AbortError'})
   assert.equal(encoded(p),before)
  }
  const tampered=structuredClone(second)
  tampered.item.nature.parameters.lossless=false
  assert.throws(()=>natureProject(p,tampered),/已变化/)
  assert.throws(()=>natureProject({...p,ground:p.ground+1},second),/已变化/)
  const copy=await acceptNature(ctx,structuredClone(second))
  assert.equal(copy.world,undefined)
  assert.deepEqual(copy.objects[0].nature,(await project('snapshot')).objects[0].nature)
  assert.equal(encoded(p),before)
 }finally{await world.close()}
 assert.deepEqual(await verifyTerrainWorld(path,area,valleyReference()),report.source.verified)
})

test('T3 · 重算不得借替换旧图层间接删除锁定笔触下的河床或被保护区遮蔽的旧值',async()=>{
 const p=await project('heightmap'),layer=p.objects[0]
 const stroke=new BrushStroke('minecraft:bricks',[])
 stroke.sample({x:0,y:65,z:0});stroke.sample({x:1,y:65,z:0})
 const locked={...stroke.finish(),locked:true}
 const zone={id:'river',name:'保护河床',...box(0,1,0,1,55,68)}
 const original=createGrid(p,area)
 assert.equal(original.block(0,60,0),'minecraft:water[level=0]')
 for(const edited of [{...p,objects:[layer,locked]},{...p,zones:[zone]}]){
  const before=encoded(edited)
  const ctx=planningContext({project:edited})
  let candidate
  try{
   candidate=await previewNature(ctx,{area,replaceId:layer.id,spec:layer.nature.parameters})
  }catch(error){
   assert.match(error.message,/锁定|保护/)
  }
  assert.equal(encoded(edited),before)
  if(!candidate)continue
  if(!candidate.ready){
   assert.ok(candidate.stats.problems.some(p=>p.fatal&&/锁定|保护/.test(p.reason)))
   assert.throws(()=>natureProject(edited,candidate))
   continue
  }
  const next=await acceptNature(ctx,candidate)
  // A zone masks the design at render/export time. Unmask only in the test
  // to ensure the previous layer survives re-planning under that mask.
  const grid=createGrid({...next,zones:[]},area)
  for(let x=0;x<=1;x++)for(let z=0;z<=1;z++)for(let y=55;y<=68;y++){
   assert.equal(grid.block(x,y,z),original.block(x,y,z),[x,y,z].join())
  }
  if(!edited.zones.length)assert.deepEqual(next.objects[1],locked)
 }
})
