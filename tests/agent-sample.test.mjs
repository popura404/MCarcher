import test from 'node:test'
import assert from 'node:assert/strict'
import {bundle} from './bundle.mjs'
import fixtures from '../world/test/fixtures.cjs'
import anvil from '../world/chunk.cjs'

const {readAgentBlocks,readAgentSurface,SceneIndex,fresh,makePrefab,makeRoad,indexHistory,restorePreview}=bundle(
 "export * from './src/agent-sample';export {SceneIndex} from './src/spatial';export {fresh} from './src/model';"+
 "export {makePrefab,makeRoad} from './engine/index.ts';export {indexHistory,restorePreview} from './src/baseline'")
const air='minecraft:air',stone='minecraft:stone',grass='minecraft:grass_block[snowy=false]',water='minecraft:water[level=0]'
const world=()=>({serial:13,minY:-64,maxY:319,path:'E:/private/SECRET',dimension:'minecraft:overworld'})
function view(objects=[],w=world(),zones=[],patches=[]){
 const project={...fresh(),objects,zones,patches}
 const rows=indexHistory(patches),hidden=new Set(objects.filter(o=>o.hidden).map(o=>o.id))
 return {world:w,project,index:new SceneIndex(objects),epoch:1,
  readChunks(coords,detail){return readChunks({coords,detail,serial:this.world.serial})},
  restore(c){restorePreview(c,rows.get(c.cx+','+c.cz),hidden,zones,w.minY)}}
}
let readChunks
function install(t,read){
 const requests=[]
 readChunks=async p=>{
  assert.deepEqual(Object.keys(p).sort(),['coords','detail','serial'])
  requests.push(p)
  return p.coords.map(([cx,cz])=>read(cx,cz,p.detail))
 }
 t.after(()=>{readChunks=undefined})
 return requests
}
function chunk(cx,cz,cells=[],detail=true){
 const palette=[air],heights=new Int16Array(256).fill(-65),top=new Uint16Array(256),colors=new Uint32Array(256)
 const sections=[],blockEntities=[]
 for(const [x,y,z,state,entity] of cells){
  assert.equal(x>>4,cx);assert.equal(z>>4,cz)
  const col=(z&15)*16+(x&15)
  if(!palette.includes(state))palette.push(state)
  const id=palette.indexOf(state)
  if(y>heights[col]){heights[col]=y;top[col]=id}
  let section=sections.find(s=>s.y===(y>>4))
  if(!section){section={y:y>>4,blocks:new Uint16Array(4096)};sections.push(section)}
  section.blocks[(y&15)*256+col]=id
  if(entity)blockEntities.push({x,y,z,id:'mod:machine',nbt:{secret:'SECRET'}})
 }
 return {cx,cz,partial:false,palette,blockEntities,heights,top,colors,...detail?{sections}:{},path:'SECRET'}
}
function one(id,x,y,z,state,options={}){
 return makePrefab(id,x,y,z,{name:'SECRET',width:1,height:1,depth:1,palette:[state],blocks:[0,0],warnings:[]},{includeAir:true,...options})
}
const zone=(x,y,z)=>({id:'protected',minX:x,maxX:x,minY:y,maxY:y,minZ:z,maxZ:z})
const at=(blocks)=>blocks.map(b=>[b.state,b.source])

test('virtual flat base, explicit design air, untouched positions and a disconnected linked world',async t=>{
 const calls=install(t,()=>assert.fail('no disk'))
 const vp=view([one('erase',0,64,0,air)],null)
 const points=[[0,-64,0],[0,-63,0],[0,63,0],[0,64,0],[0,65,0]]
 const combined=await readAgentBlocks(vp,{points})
 assert.equal(combined.layer,'combined')
 assert.deepEqual(at(combined.blocks),[['minecraft:bedrock','flat'],[stone,'flat'],['minecraft:dirt','flat'],[air,'design'],[air,'flat']])
 assert.equal(combined.blocks[3].objectId,'erase')
 assert.deepEqual(at((await readAgentBlocks(vp,{points:points.slice(3),layer:'design'})).blocks),[[air,'design'],[null,'none']])
 assert.equal((await readAgentBlocks(vp,{points,layer:'world'})).blocks[3].state,grass)
 const s=await readAgentSurface(vp,{x:-1,z:0,width:2,depth:1})
 assert.deepEqual(s.heights,[[64,64]]);assert.deepEqual(s.blocks,[[0,0]]);assert.deepEqual(s.palette,[grass])
 vp.project.world={path:'SECRET'}
 assert.deepEqual(at((await readAgentBlocks(vp,{points:[[0,64,0]],layer:'world'})).blocks),[[null,'unknown']])
 assert.deepEqual((await readAgentSurface(vp,{x:0,z:0,width:1,depth:1})).heights,[[null]])
 assert.equal(calls.length,0)
})

test('cold negative chunks are read directly, duplicate coordinates preserve order, unknown never means air',async t=>{
 const vp=view()
 const calls=install(t,(x,z)=>{
  if(x===-2)return chunk(x,z,[[-17,-19,-1,'mod:machine[facing=east]',true]])
  if(x===0)return {...chunk(x,z),partial:true}
  if(x===1)return {error:'E:/private/SECRET'}
  if(x===2)return chunk(x,z,[],false)
  if(x===3)return chunk(0,0)
  return null
 })
 const points=[[-17,-19,-1],[-18,-19,-1],[-17,0,-1],[-17,-19,-1],[-1,0,-1],[1,0,-1],[16,0,-1],[32,0,-1],[48,0,-1],[-17,320,-1]]
 const result=await readAgentBlocks(vp,{points,layer:'world'})
 assert.deepEqual(result.blocks.map(b=>[b.x,b.y,b.z]),points)
 assert.deepEqual(result.blocks.map(b=>b.state),['mod:machine[facing=east]',air,air,'mod:machine[facing=east]',null,null,null,null,null,null])
 assert.ok(result.blocks[0].blockEntity&&result.blocks[3].blockEntity)
 assert.ok(result.blocks.slice(4).every(b=>b.source==='unknown'))
 assert.doesNotMatch(JSON.stringify(result),/SECRET|private|nbt|sections/)
 assert.deepEqual(calls,[{serial:13,detail:true,coords:[[-2,-1],[-1,-1],[0,-1],[1,-1],[2,-1],[3,-1]]}])
})

test('combined applies preview history, brush priority, protection and block entity warnings; design is disk-free',async t=>{
 const chest='minecraft:chest[facing=north,type=single,waterlogged=false]'
 const objs=[one('brush',0,64,0,air,{manual:true}),one('main',0,64,0,'minecraft:bricks'),
  one('locked',1,64,0,'minecraft:diamond_block'),one('off',3,64,0,grass,{hidden:true}),one('far',17,64,0,'minecraft:oak_log')]
 const patched={status:'applied',ids:['main','off'],palette:[stone,grass],changes:[[1,64,0,0,1,0,0],[2,64,0,0,1,0,0],[3,64,0,0,1,0,1]]}
 const vp=view(objs,world(),[zone(1,64,0)],[patched])
 const calls=install(t,(x,z)=>x===0?chunk(x,z,[[0,64,0,chest,true],[1,64,0,stone],[2,64,0,stone],[3,64,0,stone]]):null)
 const points=[0,1,2,3,17].map(x=>[x,64,0])
 const design=await readAgentBlocks(vp,{points,layer:'design'})
 assert.deepEqual(at(design.blocks),[[air,'design'],[null,'none'],[null,'none'],[null,'none'],['minecraft:oak_log[axis=y]','design']])
 assert.equal(calls.length,0)
 const result=await readAgentBlocks(vp,{points})
 assert.deepEqual(at(result.blocks),[[air,'design'],[stone,'world'],[grass,'restored'],[stone,'world'],['minecraft:oak_log[axis=y]','design']])
 assert.equal(result.blocks[0].objectId,'brush')
 assert.equal(result.blocks[0].blockEntity,true)
 assert.equal(result.blocks[1].protected,true)
 assert.equal(result.blocks[4].baseUnknown,true)
 assert.doesNotMatch(JSON.stringify(result),/SECRET/)
 assert.deepEqual(at((await readAgentBlocks(vp,{points,layer:'world'})).blocks),[[chest,'world'],[stone,'world'],[stone,'world'],[stone,'world'],[null,'unknown']])
})

test('terrain elevations use visible, unprotected graymap samples; raw raster retains water, canopy and voids',async t=>{
 const terrain={id:'hill',kind:'terrain',name:'SECRET',x:-1,y:64,z:-1,width:3,depth:1,min:60,max:70,
  heights:Uint16Array.from([0,32768,65535]),invert:false,water:true,sea:63,material:stone}
 const vp=view([terrain,{...terrain,id:'hidden',hidden:true,min:99,max:99}],world(),[zone(0,65,-1)])
 const calls=install(t,(cx,cz,detail)=>{
  if(cz===0)return cx===0?chunk(cx,cz,[[1,69,0,'minecraft:oak_leaves']],detail):null
  return cx<0?chunk(cx,cz,[[-1,63,-1,water]],detail):chunk(cx,cz,[[0,74,-1,'minecraft:oak_leaves']],detail)
 })
 const grid={x:-1,z:-1,width:3,depth:2}
 const s=await readAgentSurface(vp,grid)
 assert.equal(s.layer,'terrain')
 assert.deepEqual(s.heights,[[60,74,70],[null,null,69]])
 assert.deepEqual(s.palette,[stone,'minecraft:oak_leaves'])
 assert.deepEqual(s.blocks,[[0,1,0],[null,null,1]])
 const raw=await readAgentSurface(vp,{...grid,layer:'world'})
 assert.deepEqual(raw.heights,[[63,74,null],[null,null,69]])
 assert.deepEqual(raw.blocks,[[0,1,null],[null,null,1]])
 assert.deepEqual(raw.palette,[water,'minecraft:oak_leaves'])
 assert.ok(calls.every(c=>!c.detail))
 const q=await readAgentBlocks(vp,{points:[[-1,61,-1],[-1,63,-1],[-1,64,-1],[0,65,-1],[1,70,-1]]})
 assert.deepEqual(at(q.blocks),[[water,'design'],[water,'design'],[air,'design'],[air,'world'],[stone,'design']])
})

test('large roads clip to addressed sections and sparse grids batch only requested chunks',async t=>{
 const road=makeRoad('road',[{x:-20000000,y:64,z:0},{x:20000000,y:64,z:0}],{width:7,markings:false,clearance:4,foundation:1})
 const vp=view([road])
 const calls=install(t,(x,z,detail)=>chunk(x,z,[[x*16,71,z*16,stone]],detail))
 const points=Array.from({length:512},(_,i)=>[(i%64)*16,63+Math.floor(i/64),0])
 const {blocks}=await readAgentBlocks(vp,{points})
 assert.equal(blocks.length,512);assert.equal(blocks[0].state,stone)
 assert.equal(blocks[64].state,'minecraft:black_concrete')
 assert.equal(blocks[128].state,air);assert.equal(blocks[64].objectId,'road')
 assert.equal(blocks.at(-1).source,'world')
 assert.equal(calls.length,8);assert.ok(calls.every(c=>c.detail&&c.coords.length===8))
 calls.length=0
 const q=await readAgentSurface(vp,{x:-16,z:-32,width:32,depth:4,step:128})
 assert.ok(q.heights.flat().every(y=>y===71))
 assert.equal(calls.length,4);assert.ok(calls.every(c=>!c.detail&&c.coords.length===32))
 assert.deepEqual(calls[3].coords[31],[247,22])
})

test('guard the road sweep before rasterizing overlapping stacks without rejecting distant edges',async t=>{
 install(t,()=>assert.fail('design-only samples do not read the save'))
 const points=[[0,64,0],[15,64,15]]
 const stacked=makeRoad('stack',Array.from({length:300},(_,i)=>({x:i%2?16:-1,y:300-2*i,z:8})),{width:17})
 const vp=view([stacked],null)
 await assert.rejects(readAgentBlocks(vp,{points,layer:'design'}),/道路重叠/)
 const long=makeRoad('long',Array.from({length:8192},(_,i)=>({x:i*4,y:64,z:0})),{markings:false})
 const simple=view([long,{...stacked,hidden:true}],null)
 assert.equal((await readAgentBlocks(simple,{points,layer:'design'})).blocks[0].state,'minecraft:black_concrete')
})

test('cancelled surface and detailed queries stop before dispatching more work',async t=>{
 const vp=view()
 const ctrl=new AbortController()
 const requests=install(t,()=>{ctrl.abort();return null})
 const points=Array.from({length:16},(_,x)=>[x*16,64,0])
 await assert.rejects(readAgentBlocks(vp,{points},ctrl.signal),{name:'AbortError'})
 assert.equal(requests.length,1)
 await assert.rejects(readAgentSurface(vp,{x:0,z:0,width:16,depth:2},ctrl.signal),{name:'AbortError'})
 assert.equal(requests.length,1)
})

test('rejects malformed inputs and oversized samples before IPC',async t=>{
 const vp=view(),calls=install(t,()=>null)
 for(const args of [null,[],{}, {points:[]},{points:[[0,1]]},{points:[[1.5,1,2]]},{points:[[30000000,0,0]]},{points:[[0,Infinity,0]]},
  {points:[[0,0,0]],layer:'foo'},{points:[[0,0,0]],path:'SECRET'},
  {points:Array(513).fill([0,0,0])},{points:Array.from({length:65},(_,i)=>[i*16,0,0]),layer:'design'}])
  await assert.rejects(readAgentBlocks(vp,args),e=>!/SECRET/.test(e.message))
 const grid={x:0,z:0,width:1,depth:1}
 for(const extra of [{width:0},{depth:33},{step:129},{step:null},{step:1.5},{layer:'combined'},{step:16,width:32,depth:5},{x:29999983,width:2},{x:NaN}])
  await assert.rejects(readAgentSurface(vp,{...grid,...extra}))
 assert.equal(calls.length,0)
})

test('switching world or project during IPC cancels either query, transport errors never escape',async t=>{
 const vp=view()
 let cancel=()=>{vp.world=world()}
 install(t,(x,z)=>{cancel();return chunk(x,z)})
 await assert.rejects(readAgentBlocks(vp,{points:[[0,0,0]]}),/变化/)
 cancel=()=>{vp.world.serial++}
 await assert.rejects(readAgentSurface(vp,{x:0,z:0,width:1,depth:1}),/变化/)
 cancel=()=>{vp.project={...vp.project}}
 await assert.rejects(readAgentBlocks(vp,{points:[[0,0,0]]}),/变化/)
 cancel=()=>{throw Error('E:/private/SECRET')}
 await assert.rejects(readAgentBlocks(vp,{points:[[0,0,0]]}),e=>/读取存档/.test(e.message)&&!/SECRET|private/.test(e.message))
 const draft=view([],null)
 const pending=readAgentSurface(draft,{x:0,z:0,width:1,depth:1})
 draft.world=world()
 await assert.rejects(pending,/变化/)
})

test('packed NBT at negative coordinates uses real detail and overview decoders without exposing private data',async t=>{
 const p=[air,'minecraft:cave_air',{name:'city:street',props:{wet:'false',axis:'x'}}]
 const raw=fixtures.chunk(-33,-1,[fixtures.section(-4,[stone]),fixtures.section(-3,p,i=>i===2563?2:i&1)],{
  entities:[[-525,-38,-16,'city:sign']]})
 const calls=install(t,(x,z,detail)=>anvil.decodeChunk(raw,x,z,13005,-64,detail))
 const vp=view()
 const b=await readAgentBlocks(vp,{points:[[-525,-38,-16],[-525,-62,-16],[-525,-14,-16]]})
 const state='city:street[axis=x,wet=false]'
 assert.deepEqual(at(b.blocks),[[state,'world'],[stone,'world'],[air,'world']])
 assert.equal(b.blocks[0].blockEntity,true)
 const s=await readAgentSurface(vp,{x:-525,z:-16,width:2,depth:1})
 assert.deepEqual(s.heights,[[-38,-49]])
 assert.deepEqual(s.palette,[state,stone]);assert.deepEqual(s.blocks,[[0,1]])
 assert.deepEqual(calls.map(c=>c.detail),[true,false])
 assert.doesNotMatch(JSON.stringify([b,s]),/private|Items|city:sign|SECRET|sections/)
})
