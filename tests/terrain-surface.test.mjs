import test from 'node:test'
import assert from 'node:assert/strict'
import {join} from 'node:path'
import {bundle} from './bundle.mjs'
import {world,chunk,section,region} from '../world/test/fixtures.cjs'
import {openWorld,blockAt} from '../world/index.cjs'
import {fixtureBeam,axisState} from './fixtures/terrain-sources.mjs'

const {
 fresh,initialView,parseProject,serialize,previewNature,natureProject,createGrid,extractRecipe,makeRoad,
 sampling,readAgentSurface,readAgentBlocks,inspectRoad,districtSampler,proposal
}=bundle(
 "export * from './src/model';export {createGrid} from './src/terrain/grid';"+
 "export {previewNature,natureProject} from './src/terrain/plan';export {extractRecipe} from './src/terrain/recipes';"+
 "export {readAgentBlocks,readAgentSurface} from './src/agent-sample';export {districtSampler} from './src/district-sample';"+
 "export {makeRoad} from './engine/model.ts';export {proposal} from './src/planner';"+
 "export {inspectRoad} from './mcp/road';export {sampling} from './mcp/map'"
)
const box={minX:-2,maxX:1,minZ:0,maxZ:0,minY:60,maxY:82}
const points=[-2,-1,0,1].map(x=>({x,y:64,z:0}))
const road=makeRoad('profile',points)
const query={x:-2,z:0,width:4,depth:1}
const context=(project,world)=>({project,world,signal:new AbortController().signal})
const reopen=p=>parseProject(serialize(p,initialView()))
const read=(project,w,layer='terrain')=>readAgentSurface(sampling(context(project,w)),{...query,layer})
const profile=(p,w)=>inspectRoad(context({...p,objects:[...p.objects,road]},w),{id:road.id,offset:0})
const implicit=project=>proposal(JSON.stringify({operations:[{type:'road.add',centerlineXZ:points.map(({x,z})=>[x,z])}]}),project)
const material=state=>[{state,weight:1}]
function field(state){
 return {kind:'heightmap',baseY:60,field:{x:-2,z:0,width:4,depth:1,min:70,max:70,invert:false,heights:new Uint16Array(4)},
  recipe:{format:'mc-terrain-recipe-1',id:'sample',name:'支撑种类',seed:1,revision:1,
   layers:[{id:'foundation',role:'rock',thickness:'base',material:material(state)}]}}
}
async function layer(project,spec,area=box){
 const p=await previewNature(sampling(context(project)),{area,spec})
 assert.ok(p.ready,JSON.stringify(p.stats.problems))
 return natureProject(project,p)
}
async function sparse(x,X,y,Y){
 const bounds={...box,minX:x,maxX:X,minY:y,maxY:Y}
 return (await layer(fresh(),{kind:'snapshot',bounds},bounds)).objects[0]
}

test('表层与覆盖物按配方用途识别，砖铺地不会被认作屋顶，积雪层不会抬高裸地',async()=>{
 const spec=field('minecraft:bricks')
 spec.recipe.layers.push({id:'winter',role:'cover',thickness:1,material:material('minecraft:snow_block')})
 const p=reopen(await layer(fresh(),spec))
 const grid=createGrid(p,box),c=grid.column(0,0)
 assert.equal(c.top,71)
 assert.equal(c.ground,70)
 assert.equal(c.artificial,undefined)
 assert.equal(c.cover,'minecraft:snow_block')
 assert.equal(grid.role(0,71,0),'cover')
 assert.equal(grid.role(0,70,0),'rock')
 const sampled=extractRecipe(grid,{depth:3})
 assert.equal(sampled.layers[0].material[0].state,'minecraft:bricks')
 const q=await layer(p,{kind:'strata',baseY:60,recipe:field('minecraft:smooth_stone').recipe,roles:['rock']})
 const updated=createGrid(reopen(q),box)
 assert.equal(updated.column(0,0).ground,70)
 assert.equal(updated.block(0,70,0),'minecraft:smooth_stone')
 assert.equal(updated.block(0,71,0),'minecraft:snow_block')
 assert.deepEqual((await read(q)).palette,['minecraft:smooth_stone'])
})

test('稀疏挖空、局部重绘与隐藏地层按当前层序求值，代理、巡检、道路纵断面和隐式路点一致',async()=>{
 const p=await layer(fresh(),field('minecraft:stone'))
 // These fragments were sampled in another project. Their cached ground
 // was 64, which must never replace the live surface of these columns.
 const cut=await sparse(-2,-1,69,70),patch=await sparse(0,0,64,64)
 const edited=reopen({...p,objects:[...p.objects,cut,patch]})
 const expected=[68,68,70,70]
 assert.deepEqual((await read(edited)).heights,[expected])
 assert.deepEqual((await read(edited)).palette,['minecraft:stone'])
 assert.deepEqual((await read(edited,undefined,'world')).heights,[[64,64,64,64]])
 const report=await profile(edited)
 assert.deepEqual(report.samples.map(s=>s.ground),expected)
 assert.equal(report.readChunks,0)
 assert.deepEqual(implicit(edited).objects.at(-1).points.map(p=>p.y),expected)
 const ctx=sampling(context(edited)),sampler=districtSampler(ctx)
 const [window]=await sampler.sample([box])
 await sampler.overlay(window)
 const cells=[]
 for(const {x} of points)for(let y=60;y<=82;y++)cells.push([x,y,0])
 const {blocks}=await readAgentBlocks(ctx,{points:cells})
 for(const {x,y,z,state,source,objectId} of blocks){
  const value=window.get(x,y,z)
  assert.equal(value.state,state,[x,y,z].join())
  assert.equal(value.source,source)
  assert.equal(value.objectId,objectId)
 }
 assert.equal(window.get(-1,70,0).state,'minecraft:air')
 assert.equal(window.get(-1,70,0).objectId,cut.id)
 assert.equal(window.get(-1,68,0).objectId,p.objects[0].id)
 assert.equal(window.get(0,64,0).objectId,patch.id)
 const hidden={...p,objects:[...p.objects,{...cut,hidden:true},patch]}
 assert.deepEqual((await read(hidden)).heights,[[70,70,70,70]])
 const onlyCut={...p,objects:[{...p.objects[0],hidden:true},cut,patch]}
 assert.deepEqual((await read(onlyCut)).heights,[[64,64,64,64]])
})

test('关联存档只精读稀疏挖空所在区块，读取历史原层且不改缓存，离线和保护范围不会猜高度',async t=>{
 const dir=await world(t)
 for(const cx of [-1,0])await region(join(dir,'region'),cx,0,[{cx,cz:0,raw:chunk(cx,0,[section(4,['minecraft:stone'])])}])
 const w=await openWorld(dir)
 try{
  const calls=[],raw=await w.getChunk(-1,0,true)
  const handle={info:w.info,getChunk:(x,z,detail)=>{
   calls.push([x,z,detail])
   return x===-1&&z===0&&detail?raw:w.getChunk(x,z,detail)
  }}
  const cut=await sparse(-2,-1,79,79)
  const project={...fresh(),world:{path:dir,dimension:w.info.dimension,dataVersion:3465},objects:[cut],
   patches:[{status:'applied',ids:['baseline'],palette:['minecraft:stone','minecraft:granite'],changes:[[-2,78,0,0,1,0,0]]}]}
  const surface=await read(project,handle)
  assert.deepEqual(surface.heights,[[78,78,79,79]])
  assert.deepEqual(surface.palette,['minecraft:granite','minecraft:stone'])
  assert.equal(blockAt(raw,-2,78,0),'minecraft:stone')
  assert.deepEqual(calls,[[0,0,false],[-1,0,true]])
  calls.length=0
  assert.deepEqual((await profile(project,handle)).samples.map(s=>s.ground),[78,78,79,79])
  assert.deepEqual(calls,[[0,0,false],[-1,0,true]])
  calls.length=0
  assert.deepEqual((await read(project,handle,'world')).heights,[[79,79,79,79]])
  assert.ok(calls.every(([, ,detail])=>!detail))
  assert.deepEqual((await read(project)).heights,[[null,null,null,null]])
  const zone={id:'keep',name:'不可挖',...box,minX:-2,maxX:-2,minY:79,maxY:79}
  assert.deepEqual((await read({...project,zones:[zone]},handle)).heights,[[79,78,79,79]])
  assert.throws(()=>implicit(project),/精读存档/)
 }finally{await w.close()}
})

test('隐式路点保留模组地形的已验证支撑，拒绝使用未核实的承重或悬空填料',async()=>{
 for(const [beam,baseY,ok] of [[fixtureBeam,60,true],[{...fixtureBeam,physics:undefined},60,false],[fixtureBeam,67,false]]){
  const spec=field(axisState('x'))
  spec.baseY=baseY
  const p=await layer({...fresh(),catalog:{blocks:[beam],names:{}}},spec)
  assert.deepEqual((await read(p)).heights,[[70,70,70,70]])
  if(ok)assert.deepEqual(implicit(p).objects.at(-1).points.map(s=>s.y),[70,70,70,70])
  else assert.throws(()=>implicit(p),/承重|连续支撑/)
 }
})

test('群系色按方块 ID 获取，带 waterlogged 属性的树叶不会被判为水',()=>{
 const biome='minecraft:meadow',previous=globalThis.self
 let result
 try{
  globalThis.self={postMessage:value=>{result=value}}
  const {biomeColor}=bundle("import './src/render-worker';export {biomeColor} from './src/terrain/tint'")
  const dispatch=data=>globalThis.self.onmessage({data})
  dispatch({type:'scene',patch:{reset:[]},zones:[],ground:64,cut:null})
  const palette=['minecraft:air','minecraft:oak_leaves[distance=4,persistent=true,waterlogged=false]',
   'minecraft:dark_oak_leaves[distance=1,persistent=false,waterlogged=true]',
   'minecraft:water[level=0]','minecraft:bubble_column[drag=true]','minecraft:grass_block[snowy=false]']
  const blocks=new Uint16Array(4096)
  blocks.set([1,2,3,4,5])
  const chunk={palette,sections:[{y:4,blocks}],heights:new Int16Array(256).fill(64),colors:new Uint32Array(256),
   biomes:[{y:4,palette:[biome],cells:new Uint8Array(64)}]}
  const tints=['foliage','foliage','water','water','grass'].map(type=>biomeColor(biome,type))
  for(const enabled of [false,true]){
   dispatch({type:'decorations',enabled,vanilla:palette.map(s=>s.split('[')[0])})
   dispatch({cx:0,cz:0,chunk,mesh:true,version:1,empty:false})
   assert.deepEqual([...result.rgb.slice(0,5)],tints)
   if(enabled)assert.deepEqual(result.mods.map(m=>m.tint),tints)
  }
 }finally{
  if(previous===undefined)delete globalThis.self
  else globalThis.self=previous
 }
})
