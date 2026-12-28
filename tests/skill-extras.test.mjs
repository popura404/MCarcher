// node --test tests/skill-extras.test.mjs
// Set MAPSTUDIO_SKILL_CATALOG to also compare against a local /mapstudio catalog export.
import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'
import {readSkill} from '../mcp/skill-files.cjs'
import {bundle} from './bundle.mjs'
import {packDocument} from './pack-document.mjs'

const {fresh,bounds,baseBlocks,loadCatalog,parseSkill,exercise,proposal,compile}=bundle(`
 export {fresh,bounds} from './src/model'
 export {loadCatalog,baseBlocks} from './src/registry'
 export {parseSkill,exercise} from './src/skills'
 export {proposal} from './src/planner'
 export {compile} from './src/compile-worker'
`)
const center={x:0,y:64,z:0}
const air='minecraft:air'
const vanilla=new Set(['air','stone','yellow_concrete','sea_lantern','polished_andesite','smooth_stone',
 'light_blue_stained_glass','polished_basalt','cyan_concrete','white_concrete','orange_concrete'].map(id=>'minecraft:'+id))

// The small fixture models independent registry entries, not whatever the
// exercise happens to request. Unknown IDs and unsupported states must fail.
function entry(id,kind='plain'){
 const properties={}
 if(kind==='directional')properties.facing=['east','north','south','west']
 if(kind!=='plain')properties.waterlogged=['false','true']
 const defaultState=id+(kind==='plain'?'':kind==='directional'?'[facing=north,waterlogged=false]':'[waterlogged=false]')
 return {id,properties,defaultState,blockEntity:false}
}
const fixture={format:'mc-map-catalog-1',dataVersion:3465,blocks:[
 ...baseBlocks.filter(b=>vanilla.has(b.id)),
 entry('yuushya:asphalt'),entry('yuushya:medieval_street_light_pole','directional'),
 entry('doomsday_decoration:cement'),entry('doomsday_decoration:trafficcone','wet'),
 ...['bench','bus_stop_board','trashcan'].map(id=>entry('doomsday_decoration:'+id,'directional'))
]}

async function lesson(name){
 const path=fileURLToPath(packDocument(name))
 const {text}=await readSkill(path)
 assert.ok(Buffer.byteLength(text)<25000)
 const doc=parseSkill(text)
 assert.equal(doc.name,name)
 const {anchor,operations}=JSON.parse(doc.example)
 assert.equal(anchor,'center')
 const expected=structuredClone(operations)
 for(const op of expected){
  if(op.type==='road.add'){
   for(const p of op.points)p[1]+=64
  }else{
   assert.equal(op.type,'structure.add')
   op.y+=64
  }
 }
 const plan=exercise(doc,center)
 assert.deepEqual(JSON.parse(plan),{operations:expected})
 return {doc,plan}
}

async function build(name,catalog){
 const {doc,plan}=await lesson(name)
 const project=fresh(name)
 const blocks=catalog?[...loadCatalog(catalog).values()]:baseBlocks
 const names=Object.fromEntries(blocks.map(b=>[b.id,b.name||b.id]))
 if(catalog)project.catalog={blocks,names}
 for(const id of doc.ids)assert.ok(Object.hasOwn(names,id),id)
 const {objects,notes}=proposal(plan,project,undefined,names)
 assert.equal(project.objects.length,0)
 assert.equal(notes.length,objects.length)
 const r=await compile({op:'patch',items:objects,old:[],zones:[],flat:center.y,catalog:blocks})
 assert.deepEqual(r.problems,[])
 assert.equal(r.skipped,0)
 const patch=JSON.parse(r.text)
 assert.equal(patch.format,'mc-map-patch-1')
 const cells=new Map()
 for(const [x,y,z,index] of patch.changes)cells.set([x,y-64,z].join(),patch.palette[index])
 assert.equal(cells.size,r.count)
 const state=(x,y,z)=>cells.get([x,y,z].join())
 const id=(x,y,z)=>state(x,y,z)?.split('[')[0]
 return {objects,patch,state,id}
}

function walk(id,x,z){
 const queue=[[x,z]],visited=new Set()
 for(let i=0;i<queue.length;i++){
  const [u,v]=queue[i],key=u+','+v
  if(visited.has(key)||!id(u,0,v)||id(u,0,v)===air)continue
  if([1,2].some(y=>(id(u,y,v)??air)!==air))continue
  visited.add(key)
  queue.push([u-1,v],[u+1,v],[u,v-1],[u,v+1])
 }
 return (u,v)=>assert.ok(visited.has(u+','+v),'no walking path to '+[u,v])
}

test('harbor workshop imports as one reusable vanilla structure with two entrances and an internal passage',async()=>{
 const {objects,patch,id:world}=await build('harbor-workshop')
 assert.equal(objects.length,1)
 assert.equal(objects[0].kind,'prefab')
 assert.deepEqual(bounds(objects[0]),{minX:-12,maxX:12,minY:64,maxY:73,minZ:-17,maxZ:0})
 assert.ok(patch.palette.every(state=>state.startsWith('minecraft:')))
 const id=(x,y,z)=>world(x-12,y,z-17)
 const reachable=walk(id,17,17)
 for(const [x,z] of [[17,14],[18,10],[20,8],[16,7],[15,11],[14,11],[3,7],[8,16]])reachable(x,z)
 for(let x=5;x<=11;x++)for(let z=2;z<=17;z++){
  assert.ok(id(x,0,z)&&id(x,0,z)!==air)
  for(let y=1;y<=5;y++)assert.equal(id(x,y,z)??air,air)
 }
 // The three doorways include explicit removals. A previous wall should
 // not survive just because a flat-world test already contains air.
 for(let x=5;x<=11;x++)for(let y=1;y<=5;y++)assert.equal(id(x,y,14),air)
 for(let i=0;i<2;i++)for(let y=1;y<=3;y++){
  assert.equal(id(17+i,y,14),air)
  assert.equal(id(15,y,11+i),air)
 }
 for(let z=5;z<=9;z++)for(let y=2;y<=3;y++)assert.equal(id(15,y,z),'minecraft:glass')
 assert.equal(id(8,8,5),'minecraft:light_blue_stained_glass')
 assert.equal(id(3,7,6),'minecraft:sea_lantern')
 assert.equal(id(18,5,11),'minecraft:sea_lantern')
 assert.equal(id(2,1,7),'minecraft:smithing_table')
 assert.equal(id(2,1,4),'minecraft:crafting_table')
})

function verifyStop({objects,id,state}){
 assert.equal(objects.filter(o=>o.kind==='road').length,1)
 const road=objects.find(o=>o.kind==='road')
 assert.deepEqual(road.points,[{x:-32,y:64,z:0},{x:32,y:64,z:0}])
 for(const o of objects)if(o.kind==='prefab')assert.ok(bounds(o).maxZ<=-7)
 let marks=0
 for(let x=-32;x<=32;x++)for(let z=-6;z<=6;z++){
  const top=id(x,0,z)
  if(!z&&top==='minecraft:yellow_concrete')marks++
  else assert.equal(top,Math.abs(z)<=4?'yuushya:asphalt':'doomsday_decoration:cement')
  assert.equal(id(x,-1,z),'minecraft:stone')
  for(let y=1;y<=5;y++)assert.equal(id(x,y,z),air)
 }
 assert.ok(marks>0&&marks<65)
 const reachable=walk(id,0,-11)
 for(let x=-12;x<=12;x++)for(let z=-8;z<=-5;z++){
  reachable(x,z)
  for(let y=1;y<=3;y++)assert.equal(id(x,y,z)??air,air)
 }
 const south=(x,y,z,block)=>assert.equal(state(x,y,z),block+'[facing=south,waterlogged=false]')
 south(-9,1,-9,'yuushya:medieval_street_light_pole')
 south(-9,2,-9,'doomsday_decoration:bus_stop_board')
 south(7,1,-10,'doomsday_decoration:trashcan')
 for(const x of [-4,-3,-2,2,3,4]){
  south(x,1,-10,'doomsday_decoration:bench')
  reachable(x,-9)
  assert.equal(id(x,4,-10),'minecraft:light_blue_stained_glass')
 }
 for(const [x,z] of [[9,-10],[10,-12],[11,-10]]){
  assert.equal(state(x,1,z),'doomsday_decoration:trafficcone[waterlogged=false]')
  assert.equal(id(x,0,z),'doomsday_decoration:cement')
 }
}

test('bus shelter, seating, boarding strip and two traffic lanes compile with a portable catalog',async()=>{
 const {plan}=await lesson('bus-stop')
 assert.throws(()=>proposal(plan,fresh()),/未导入模组方块/)
 verifyStop(await build('bus-stop',fixture))
})

if(process.env.MAPSTUDIO_SKILL_CATALOG)test('local mod catalog yields the same deployable station as the portable fixture',async t=>{
 const catalog=JSON.parse(await readFile(process.env.MAPSTUDIO_SKILL_CATALOG,'utf8'))
 const full=await build('bus-stop',catalog)
 verifyStop(full)
 assert.deepEqual(full.patch,(await build('bus-stop',fixture)).patch)
 const workshop=await build('harbor-workshop',catalog)
 assert.deepEqual(workshop.patch,(await build('harbor-workshop')).patch)
 t.diagnostic(catalog.blocks.length+' registry entries, '+full.patch.changes.length+' station and '+workshop.patch.changes.length+' workshop writes')
})
