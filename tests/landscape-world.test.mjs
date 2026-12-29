import test from 'node:test'
import assert from 'node:assert/strict'
import {writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {gzipSync} from 'node:zlib'
import {openWorld,blockAt} from '../world/index.cjs'
import {temporary} from '../world/test/fixtures.cjs'
import {verifyUrbanWorld} from '../tools/urban-example.mjs'
import {bundle} from './bundle.mjs'
import {context} from './fixtures/estate.mjs'
import {medianSite} from './fixtures/median.mjs'
import {parkSite} from './fixtures/park.mjs'
import {waterfrontSite} from './fixtures/waterfront.mjs'

const {planDistrict,districtProject,createSession,initialView,serialize,parseProject,design,stateResolver}=bundle(`
 export {planDistrict} from './src/urban/plan'
 export {districtProject} from './src/urban/stage'
 export {createSession} from './mcp/session'
 export {initialView,serialize,parseProject,design} from './src/model'
 export {stateResolver} from './src/registry'
`)

// Compare against the unplanted project's original writes as well as the
// final design. Only the originally empty air over a median may change.
function verifySource(project,read){
 const normalize=stateResolver(project.catalog?.blocks)
 const green=new Set(),source=new Map()
 const emit=(x,y,z,state)=>source.set([x,y,z].join(),{x,y,z,state})
 emit.roadSurface=({x,z,cell})=>{
  if(cell?.kind==='green'&&!cell.crossing)green.add(x+','+z)
 }
 design(project.objects,emit)
 let checked=0
 for(const {x,y,z,state} of source.values()){
  if(y>project.ground&&state==='minecraft:air'&&green.has(x+','+z))continue
  assert.equal(read(x,y,z),normalize(state),'原有地表或设施变化 '+[x,y,z].join())
  checked++
 }
 assert.ok(checked>0)
}

function verifyMedian(read){
 for(let x=-33;x<=-31;x++)for(let z=-10;z<=10;z++){
  assert.match(read(x,64,z),/^minecraft:(black|white)_concrete$/)
  for(let y=65;y<=69;y++)assert.equal(read(x,y,z),'minecraft:air')
 }
 let low=0
 for(let x=-8;x<=18;x++){
  assert.equal(read(x,64,0),'minecraft:moss_block')
  if(read(x,65,0).includes('azalea_leaves'))low++
  assert.equal(read(x,66,0),'minecraft:air')
 }
 assert.ok(low>0)
}

function verifyPark(read){
 // The sample has a two-block entrance leading to the central plaza.
 for(const x of [-1,0]){
  for(let z=0;z<=28;z++){
   assert.equal(read(x,65,z),'minecraft:air')
   assert.equal(read(x,66,z),'minecraft:air')
   if(z===0)assert.equal(read(x,64,z),'minecraft:polished_diorite')
   if(z>=5&&z<=27)assert.equal(read(x,64,z),'minecraft:smooth_stone')
  }
  assert.match(read(x,64,28),/^minecraft:(mossy_stone_bricks|andesite)$/)
 }
}

function verifyWaterfront(read){
 for(let z=-6;z<=6;z++){
  assert.equal(read(0,63,z),'minecraft:water[level=0]')
  assert.equal(read(0,64,z),'minecraft:air')
 }
 for(const k of [-1,1]){
  assert.match(read(0,65,7*k),/^minecraft:iron_bars/)
  assert.equal(read(0,64,9*k),'minecraft:smooth_stone')
  for(const y of [65,66])assert.equal(read(0,y,9*k),'minecraft:air')
 }
}

for(const [label,site,format,spawnZ,verify] of [
 ['中央绿带',medianSite,4,11,verifyMedian],
 ['独立公园',parkSite,1,28,verifyPark],
 ['滨水绿化',waterfrontSite,3,9,verifyWaterfront]
])test(label+' · 工程重开后导出 Java 1.20.1 世界，校验植被、公共通道和既有设施',async t=>{
 const {project,area,landscape}=await site()
 const view=initialView(),before=serialize(project,view)
 const plan=await planDistrict(context(project),{area,landscape})
 assert.ok(plan.ready,JSON.stringify(plan.issues))
 const accepted=districtProject(project,plan)
 assert.equal(serialize(project,view),before)
 const saved=serialize(accepted,view),restored=parseProject(saved)
 assert.equal(restored.format,'mc-map-studio-'+format)
 assert.deepEqual(restored.landscapes,accepted.landscapes)
 assert.ok(plan.landscape.trees>0)
 const tmp=await temporary()
 t.after(()=>tmp.cleanup())
 await writeFile(join(tmp.dir,'site.mcs'),gzipSync(saved),{flag:'wx'})
 const session=await createSession({root:tmp.dir,project:'site.mcs',enabled:[]})
 let count
 try{
  const signal=new AbortController().signal
  const {revision}=await session.call('studio_status',{},signal)
  const result=await session.call('export_design',{revision,format:'world',path:'garden',spawn:{x:0,z:spawnZ}},signal)
  assert.ok(result.valid,JSON.stringify(result.issues))
  count=result.count
 }finally{await session.close()}
 const folder=join(tmp.dir,'garden')
 const checked=await verifyUrbanWorld(restored,folder)
 assert.equal(checked.cells,count)
 const world=await openWorld(folder)
 try{
  const chunks=new Map()
  const key=(x,z)=>(x>>4)+','+(z>>4)
  design(restored.objects,(x,y,z)=>chunks.set(key(x,z),null))
  for(const id of chunks.keys()){
   const [cx,cz]=id.split(',').map(Number)
   chunks.set(id,await world.getChunk(cx,cz,true))
  }
  const read=(x,y,z)=>blockAt(chunks.get(key(x,z)),x,y,z)
  verifySource(project,read)
  verify(read)
  // Each full or small tree has a single wooden trunk three blocks up.
  let trees=0
  for(const [id,chunk] of chunks){
   const [cx,cz]=id.split(',').map(Number)
   for(let x=0;x<16;x++)for(let z=0;z<16;z++)
    if(/^minecraft:(oak|dark_oak|jungle)_wood/.test(blockAt(chunk,cx*16+x,67,cz*16+z)))trees++
  }
  assert.equal(trees,plan.landscape.trees)
  t.diagnostic(label+' · '+checked.chunks+' 个区块，核对 '+checked.cells+' 格，读回 '+trees+' 棵乔木')
 }finally{await world.close()}
})
