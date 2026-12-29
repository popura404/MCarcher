import assert from 'node:assert/strict'
import test from 'node:test'
import {bundle} from './bundle.mjs'
import {box,at,seed,connectedColumns,waterColumns} from './fixtures/nature.mjs'
import {planningContext} from './fixtures/planning.mjs'
import {districtClient} from './fixtures/city-mcp.mjs'
import {tools} from '../mcp/tools.cjs'
import {temporary} from '../world/test/fixtures.cjs'
import {createFlatWorld} from '../world/new-world.cjs'
import {openWorld,blockAt} from '../world/index.cjs'

const {fresh,serialize,parseProject,initialView,design,createGrid,makeRoad,previewNature,acceptNature,
 validateNatureTool,riverNames,riverPreset,compileWorld,createSession}=bundle(`
 export {createSession} from './mcp/session'
 export {fresh,serialize,parseProject,initialView,design} from './src/model'
 export {makeRoad} from './engine/index.ts'
 export {createGrid} from './src/terrain/grid'
 export {previewNature,acceptNature} from './src/terrain/plan'
 export {validateNatureTool} from './src/terrain/tools'
 export {riverNames,riverPreset} from './src/terrain/river-presets'
 export {compileWorld} from './src/compile-worker'
`)

const area=box(-64,63,-32,31,48,80)
const water='minecraft:water[level=0]',air='minecraft:air',grass='minecraft:grass_block[snowy=false]'
const bed='minecraft:stone_bricks',north='minecraft:bricks',south='minecraft:light_gray_concrete'
const one=state=>[{state,weight:1}]
const bank=(width,height,state)=>({width,height,material:one(state)})
const canal=(options={})=>({...riverPreset('canal'),width:9,depth:4,bed:one(bed),
 left:bank(2,3,north),right:bank(3,2,south),...options})
// Deliberately give the legacy points a different size. Segment dimensions
// define the cross-section, but point levels and drops must still take effect.
const river=(segments,path=[at(-36,0),at(36,0)])=>({kind:'river',level:63,seed,segments,
 points:path.map(p=>({...p,width:5,depth:2}))})
const reopen=p=>parseProject(serialize(p,initialView()))
async function build(spec,project=fresh(),replaceId){
 const ctx=planningContext({project})
 const preview=await previewNature(ctx,{area,spec,replaceId})
 assert.ok(preview.ready,JSON.stringify(preview.stats.problems))
 const next=await acceptNature(ctx,structuredClone(preview))
 return {next,preview,grid:createGrid(next,area)}
}
async function blocked(spec,reason,project=fresh()){
 const ctx=planningContext({project})
 const preview=await previewNature(ctx,{area,spec})
 assert.equal(preview.ready,false)
 const issue=preview.stats.problems.find(p=>p.fatal&&reason.test(p.reason))
 assert.ok(issue,JSON.stringify(preview.stats.problems))
 await assert.rejects(acceptNature(ctx,preview))
 return issue.point
}
function section(grid,x){
 const row=[]
 for(let z=area.minZ;z<=area.maxZ;z++){
  const c=grid.column(x,z)
  if(c.water!==null)row.push([z,c.depth])
 }
 return row
}

test('河道 · 五种预设均可单独施工，参数互相独立，拒绝漏段、未知类型与非法材料',async()=>{
 const presets=['natural','urban','canal','flood','irrigation']
 assert.deepEqual(Object.keys(riverNames).sort(),[...presets].sort())
 for(const id of presets){
  const seg=riverPreset(id)
  assert.equal(seg.preset,id)
  const spec=river([seg])
  const parsed=validateNatureTool(spec)
  const compact={kind:'river',level:63,points:[at(-36,0),at(36,0)],segments:[{preset:id}]}
  assert.deepEqual(validateNatureTool(compact),parsed)
  assert.deepEqual(validateNatureTool(structuredClone(parsed)),parsed)
  const {grid}=await build(spec)
  assert.equal(section(grid,0).length,seg.width,id)
  assert.equal(grid.column(0,0).water,spec.level,id)
  seg.left.material[0].weight=0
  assert.notEqual(riverPreset(id).left.material[0].weight,0)
 }
 const regular=canal()
 assert.throws(()=>validateNatureTool({...river([regular]),bed:one(bed)}))
 for(const bad of [[],[regular,regular],[{...regular,preset:'unknown'}],[{...regular,depth:0}],
  [{...regular,width:-1}],[{...regular,bed:one('minecraft:water')}],[{...regular,left:bank(-1,1,north)}],
  [{...regular,right:bank(1,-1,south)}],[{...regular,right:bank(1,1,'minecraft:chest')}],
  [{...regular,script:'ignored'}]])assert.throws(()=>validateNatureTool(river(bad)))
})

test('河道 · 运河和城市内河的 8、9 格矩形断面全宽等深，平头以外不延长水面',async()=>{
 for(const [preset,width] of [['canal',8],['urban',9]]){
  const spec=river([canal({preset,width})])
  const {grid,preview}=await build(spec)
  const expected=Array.from({length:width},(_,i)=>[i-4,4])
  for(const x of [-36,-17,-1,0,16,36]){
   assert.deepEqual(section(grid,x),expected)
   for(const [z] of expected){
    assert.equal(grid.block(x,59,z),bed)
    for(let y=60;y<=63;y++)assert.equal(grid.block(x,y,z),water)
    assert.equal(grid.block(x,64,z),air)
   }
  }
  assert.equal(preview.report.wetColumns,73*width)
  assert.equal(preview.stats.materials[water],73*width*4)
  for(const x of [-37,37])assert.deepEqual(section(grid,x),[])
 }
})

test('河道 · 自然河岸浅心深，两种梯形渠道按坡比收窄，均保留平底',async()=>{
 for(const preset of ['natural','flood','irrigation']){
  const spec=river([{...riverPreset(preset),width:15,depth:4,bankSlope:preset==='natural'?.5:1}])
  const {grid}=await build(spec)
  const row=section(grid,0).map(([,depth])=>depth)
  assert.equal(row.length,15)
  assert.equal(row[0],1)
  assert.equal(row[7],4)
  assert.deepEqual(row,[...row].reverse())
  assert.deepEqual(row,preset==='natural'?[1,1,2,2,3,3,4,4,4,3,3,2,2,1,1]:[1,2,3,4,4,4,4,4,4,4,4,4,3,2,1])
 }
})

test('河道 · 左右岸随绘制方向切换，岸顶按水面计高，零高贴地，零宽不改原岸',async()=>{
 for(const sign of [1,-1]){
  const {grid}=await build(river([canal()],[at(-36*sign,0),at(36*sign,0)]))
  for(const [side,width,top,state] of [[-sign,2,66,north],[sign,3,65,south]]){
   for(let i=1;i<=width;i++){
    const z=side*(4+i)
    assert.equal(grid.column(0,z).ground,top)
    assert.equal(grid.block(0,top,z),state)
    assert.equal(grid.block(0,top+1,z),air)
   }
   assert.equal(grid.block(0,64,side*(5+width)),grass)
  }
 }
 const flat=canal({left:bank(2,0,north),right:bank(0,3,south)})
 const {grid}=await build(river([flat]))
 assert.equal(grid.block(0,64,-5),north)
 assert.equal(grid.block(0,65,-5),air)
 assert.equal(grid.block(0,64,5),grass)
 assert.equal(grid.block(0,65,5),air)
})

test('河道 · 直角弯转向南方后左岸在东，弯角没有断流或缺口',async()=>{
 const spec=river([canal(),canal()],[at(-36,0),at(0,0),at(0,20)])
 const {next,preview,grid}=await build(spec)
 assert.equal(grid.block(5,66,12),north)
 assert.equal(grid.block(-5,65,12),south)
 const flow=waterColumns(emit=>design(next.objects,emit))
 assert.deepEqual(connectedColumns(flow.water,63),[preview.report.wetColumns])
 for(const key of flow.water.keys()){
  const [x,z]=key.split(',').map(Number)
  for(const [u,v] of [[x-1,z],[x+1,z],[x,z-1],[x,z+1]]){
   if(flow.water.has([u,v].join()))continue
   assert.ok([north,south].includes(grid.block(u,63,v)),[u,v].join())
  }
 }
})

test('河道 · 自然、运河、排洪渠相接不断流，重开工程仅改中段，旧河床和高岸无残留',async()=>{
 const path=[at(-48,0),at(-16,0),at(16,0),at(48,0)]
 const spec=river([riverPreset('natural'),canal(),riverPreset('flood')],path)
 const first=await build(spec)
 const disk=reopen(first.next),[item]=disk.objects
 assert.deepEqual(item.nature.parameters,validateNatureTool(spec))
 const flow=waterColumns(emit=>design(disk.objects,emit))
 assert.deepEqual(connectedColumns(flow.water,63),[first.preview.report.wetColumns])
 for(let x=-48;x<=48;x++)assert.ok(flow.water.get(x+',0')?.has(63))
 const update=structuredClone(item.nature.parameters)
 update.segments[1]=canal({width:5,depth:2,bed:one('minecraft:granite'),left:bank(1,1,north),right:bank(0,0,south)})
 const {next}=await build(update,disk,item.id)
 assert.equal(next.objects.length,1)
 assert.equal(next.objects[0].id,item.id)
 assert.equal(next.objects[0].nature.revision,item.nature.revision+1)
 const after=createGrid(reopen(next),area)
 for(const x of [-32,32])for(let z=-20;z<=20;z++)for(let y=54;y<=69;y++)
  assert.equal(after.block(x,y,z),first.grid.block(x,y,z))
 assert.equal(after.block(0,61,0),'minecraft:granite')
 assert.equal(after.block(0,59,0),createGrid(fresh(),area).block(0,59,0))
 assert.equal(after.block(0,64,4),grass)
 assert.equal(after.block(0,66,-5),air)
 assert.equal(first.grid.block(0,66,-5),north)
 assert.equal(first.grid.block(0,63,4),water)
})

test('河道 · 跨选区需明示出口，分段跌水保留上下游水位，只开挖不产生水源',async()=>{
 const spec=river([canal(),canal()],[at(-70,0),{x:0,z:0,drop:true,level:61},at(40,0)])
 await blocked(spec,/出口/)
 const open={...spec,outlets:[{edge:'west',min:-4,max:4}]}
 const {grid}=await build(open)
 assert.equal(grid.column(area.minX,0).water,63)
 assert.equal(grid.column(-1,0).water,63)
 assert.equal(grid.column(1,0).water,61)
 const dry=await build({...open,fillWater:false})
 assert.equal(dry.preview.stats.materials[water],undefined)
 for(const x of [-32,32]){
  const bottom=x<0?59:57
  assert.equal(dry.grid.block(x,bottom,0),bed)
  for(let y=bottom+1;y<=64;y++)assert.equal(dry.grid.block(x,y,0),air)
 }
})

test('河道 · 水面、岸墙碰保护区或既有道路时拒绝整条方案',async()=>{
 const spec=river([canal()])
 for(const [y,z] of [[62,0],[66,-5]]){
  const p=fresh()
  p.zones.push({...box(0,0,z,z,y,y),name:'保留单格',id:'keep'})
  assert.deepEqual(await blocked(spec,/保护|保留/,p),{x:0,y,z})
  assert.equal(p.objects.length,0)
 }
 const p=fresh()
 p.objects.push(makeRoad('old-road',[{x:0,y:64,z:-20},{x:0,y:64,z:20}],{width:3}))
 await blocked(spec,/道路/,p)
 assert.equal(p.objects.length,1)
})

test('河道 · 水面高于原地表时按建成的岸墙检查封水，任一侧过低或缺失均拒绝',async()=>{
 const raised=left=>({...river([canal(left?{left}:{})]),level:65})
 const {grid}=await build(raised())
 assert.equal(grid.block(0,65,0),water)
 assert.equal(grid.block(0,65,-5),north)
 assert.equal(grid.block(0,65,5),south)
 for(const left of [bank(0,3,north),bank(2,0,north)]){
  const point=await blocked(raised(left),/外泄/)
  assert.equal(point.y,65)
 }
})

test('河道 · 河床、水源、开挖及双岸经施工包写入临时世界，跨负区块逐格读回',async t=>{
 const {next}=await build(river([canal()],[at(-12,0),at(12,0)]))
 const p=reopen(next)
 const result=await compileWorld({flat:p.ground,name:p.name,items:p.objects,zones:p.zones})
 assert.deepEqual(result.problems,[])
 const temp=await temporary()
 t.after(()=>temp.cleanup())
 const output=await createFlatWorld({parent:temp.dir,folder:'river',name:p.name,ground:p.ground,
  patch:result.patches,spawn:{x:0,z:12},spawnRadius:0})
 const world=await openWorld(output.path)
 try{
  const chunks=new Map()
  for(const x of [-1,0])for(const z of [-1,0])chunks.set([x,z].join(),await world.getChunk(x,z,true))
  const counts=new Map()
  design(p.objects,(x,y,z,state)=>{
   assert.equal(blockAt(chunks.get([x>>4,z>>4].join()),x,y,z),state,[x,y,z].join())
   counts.set(state,(counts.get(state)??0)+1)
  })
  assert.equal(counts.get(water),25*9*4)
  for(const state of [north,south,bed,air])assert.ok(counts.get(state)>0,state)
 }finally{await world.close()}
})

test('河道 · 独立 MCP 用简写河段试算和确认，逐格读回左右岸，整条一次撤销',async t=>{
 const tmp=await temporary()
 let session,client
 t.after(async()=>{
  client?.close()
  try{await session?.close()}finally{await tmp.cleanup()}
 })
 session=await createSession({root:tmp.dir,enabled:[]})
 client=await districtClient(tools,session.call)
 const {call}=client
 const {revision}=await call('studio_status')
 const spec={kind:'river',level:63,points:[at(-36,0),at(0,0),at(36,0)],segments:[
  {preset:'urban',left:bank(2,3,north),right:bank(1,2,south)},
  {preset:'irrigation',left:{width:0},right:{material:one(bed)}}
 ]}
 const result=await call('preview_terrain',{revision,area,spec})
 assert.ok(result.ready,JSON.stringify(result.stats.problems))
 assert.equal(result.revision,revision)
 assert.equal((await call('studio_status')).objects,0)
 const applied=await call('apply_terrain',{revision,terrainId:result.terrainId,confirm:true})
 assert.equal(applied.objectId,result.objectId)
 // Eastbound urban water covers Z -5..4. The narrower second reach
 // retains its original left bank and inherits the right bank dimensions.
 const points=[[-16,66,-7],[-16,66,-6],[-16,63,-5],[-16,63,4],[-16,65,5],[-16,64,6],
  [16,64,-3],[16,63,-2],[16,63,2],[16,64,3],[16,64,4]]
 const {blocks}=await call('read_blocks',{points})
 assert.deepEqual(blocks.map(b=>b.state),[north,north,water,water,south,grass,grass,water,water,bed,grass])
 await call('manage_design',{revision:applied.revision,action:'undo'})
 assert.equal((await call('studio_status')).objects,0)
})
