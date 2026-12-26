import test from 'node:test'
import assert from 'node:assert/strict'
import {crc32,inflateSync} from 'node:zlib'
import path from 'node:path'
import {bundle} from './bundle.mjs'
import fixtures from '../world/test/fixtures.cjs'
import {openWorld,colorForBlock} from '../world/index.cjs'

const {queryMap,sceneIndex,fresh,makeRoad,makePrefab}=bundle(
 "export {queryMap,sceneIndex} from './mcp/map.ts';export {fresh} from './src/model';export {makeRoad,makePrefab} from './engine/index.ts'")
const ctx=(project=fresh(),world)=>({project,world,signal:new AbortController().signal})
const capture=(context,args={})=>queryMap(context,'capture_view',{x:0,z:0,size:16,...args})
const single=(id,x,y,z,state)=>makePrefab(id,x,y,z,{name:id,width:1,depth:1,height:1,palette:[state],blocks:[0,0],warnings:[]},{includeAir:true})
const air='minecraft:air',stone='minecraft:stone',bricks='minecraft:bricks',grass='minecraft:grass_block'
function decode({image,width,height,minX,minZ,pixelsPerBlock}){
 assert.equal(image.mimeType,'image/png')
 const bytes=Buffer.from(image.data,'base64')
 assert.equal(bytes.subarray(0,8).toString('hex'),'89504e470d0a1a0a')
 let raw
 for(let i=8;i<bytes.length;){
  const length=bytes.readUInt32BE(i),end=i+8+length
  assert.equal(crc32(bytes.subarray(i+4,end)),bytes.readUInt32BE(end))
  const type=bytes.toString('ascii',i+4,i+8)
  if(type==='IHDR'){
   assert.equal(bytes.readUInt32BE(i+8),width)
   assert.equal(bytes.readUInt32BE(i+12),height)
  }
  if(type==='IDAT')raw=inflateSync(bytes.subarray(i+8,end))
  i=end+4
 }
 assert.equal(raw.length,(width*3+1)*height)
 return (x,z)=>raw.readUIntBE((z-minZ)*pixelsPerBlock*(width*3+1)+1+(x-minX)*pixelsPerBlock*3,3)
}

test('immutable snapshots share the spatial index only while objects are unchanged',()=>{
 const p=fresh(),index=sceneIndex(p)
 assert.equal(sceneIndex({...p,ground:70}),index)
 const next={...p,objects:[single('A',0,65,0,stone)]}
 assert.notEqual(sceneIndex(next),index)
 const clip={minX:0,minZ:0,maxX:0,maxZ:0}
 assert.equal(index.query(clip).length,0)
 assert.deepEqual(sceneIndex(next).query(clip),next.objects)
})

test('headless preview uses north-up coordinates, clipping, explicit air and protected columns',async()=>{
 const project=fresh()
 project.objects=[single('cap',-2,66,1,bricks),single('base',-2,65,1,stone),
  single('blocked',-4,67,2,'minecraft:gold_block'),single('carve',-6,64,3,air)]
 project.zones=[{id:'zone',name:'zone',minX:-4,maxX:-4,minY:66,maxY:68,minZ:2,maxZ:2}]
 const context=ctx(project)
 const result=await capture(context)
 assert.deepEqual([result.minX,result.minZ,result.maxX,result.maxZ],[-8,-8,7,7])
 assert.equal(result.unknownColumns,0)
 const pixel=decode(result)
 assert.equal(pixel(-2,1),colorForBlock(bricks))
 assert.equal(pixel(-4,2),colorForBlock(grass))
 assert.notEqual(pixel(-6,3),colorForBlock(grass))
 assert.equal(decode(await capture(context,{y:65}))(-2,1),colorForBlock(stone))
 assert.equal(decode(await capture(context,{layer:'world'}))(-2,1),colorForBlock(grass))
 assert.equal(decode(await capture(context,{layer:'design'}))(-4,2),0x1e2630)
 const {blocks}=await queryMap(context,'read_blocks',{points:[[-2,65,1],[-4,67,2],[-6,64,3]]})
 assert.deepEqual(blocks.map(v=>v.state),[stone,air,air])
 assert.equal(blocks[1].protected,true)
})

test('gray terrain and water feed both the height grid and horizontal image slices',async()=>{
 const terrain={id:'hill',kind:'terrain',name:'hill',x:0,y:64,z:0,width:3,depth:1,min:60,max:70,
  heights:Uint16Array.from([0,32768,65535]),invert:false,water:true,sea:63,material:stone}
 const context=ctx({...fresh(),objects:[terrain]})
 const sample=await queryMap(context,'read_surface',{x:0,z:0,width:3,depth:1})
 assert.deepEqual(sample.heights,[[60,65,70]])
 assert.deepEqual(sample.palette,[stone])
 const raw=decode(await capture(context))
 assert.equal(raw(2,0),colorForBlock(stone))
 const water=decode(await capture(context,{y:63}))
 assert.equal(water(0,0),colorForBlock('minecraft:water'))
 const clipped=decode(await capture(context,{y:60}))
 assert.equal(clipped(0,0),colorForBlock(stone))
})

test('real world preview reads only requested chunks, restores history on a copy and shows unknown cells',async t=>{
 const folder=await fixtures.world(t)
 const raw=fixtures.chunk(-1,-1,[fixtures.section(3,[stone]),fixtures.section(4,[bricks])],
  {entities:[[-2,79,-2,'example:private']]})
 await fixtures.region(path.join(folder,'region'),-1,-1,[{cx:-1,cz:-1,raw}])
 const handle=await openWorld(folder)
 try{
  const project={...fresh(),world:{path:folder},patches:[{status:'applied',ids:['gone'],palette:[bricks,air],changes:[[-2,79,-2,0,1,0,0]]}]}
  const calls=[]
  const world={info:handle.info,getChunk:(x,z,detail)=>{calls.push([x,z,detail]);return handle.getChunk(x,z,detail)}}
  const context=ctx(project,world)
  const surface=await capture(context,{layer:'world'})
  assert.equal(surface.unknownColumns,192)
  assert.equal(calls.length,4)
  assert.ok(calls.every(a=>!a[2]))
  const pixel=decode(surface)
  assert.equal(pixel(-2,-2),colorForBlock(bricks))
  assert.equal(pixel(0,0),0xcb49ab)
  const cut=decode(await capture(context,{x:-8,z:-8,y:63}))
  assert.equal(cut(-2,-2),colorForBlock(stone))
  const points=[[-2,79,-2],[0,69,0]]
  const {blocks}=await queryMap(context,'read_blocks',{points})
  assert.equal(blocks[0].source,'restored')
  assert.equal(blocks[0].state,air)
  assert.equal(blocks[0].blockEntity,true)
  assert.equal(blocks[1].state,null)
  const original=await queryMap(context,'read_blocks',{points,layer:'world'})
  assert.equal(original.blocks[0].state,bricks)
  assert.doesNotMatch(JSON.stringify([blocks,original]),/private|level.dat|anvil-fixture|Items/)
  assert.equal(handle.stats().decoded,2)
 }finally{await handle.close()}
})

test('design-only capture never reads world data, unrelated missing and malformed chunks stay unknown',async()=>{
 const road=makeRoad('long',[{x:-20000000,y:64,z:0},{x:20000000,y:64,z:0}],{width:7,markings:false})
 let calls=0
 const world={info:{minY:-64,maxY:319},async getChunk(x,z){
  calls++
  if(x<0)throw Error('C:/private/world')
  if(z<0)return {cx:x,cz:z,partial:true}
  return null
 }}
 const context=ctx({...fresh(),objects:[road]},world)
 const design=await capture(context,{layer:'design',size:128})
 assert.equal(calls,0)
 assert.equal(decode(design)(0,0),colorForBlock('minecraft:black_concrete'))
 const preview=await capture(context)
 assert.equal(calls,4)
 assert.equal(preview.unknownColumns,256)
 assert.doesNotMatch(JSON.stringify(preview),/private/)
 const samples=await queryMap(context,'read_blocks',{points:[[-1,64,0],[1,64,-1],[1,100,0]]})
 assert.equal(samples.blocks[0].baseUnknown,true)
 assert.equal(samples.blocks[1].baseUnknown,true)
 assert.equal(samples.blocks[2].state,null)
})

test('image requests enforce bounds and cancellation before reading more batches',async()=>{
 const abort=new AbortController()
 let calls=0
 const context={...ctx(),signal:abort.signal,world:{info:{minY:-64,maxY:319},async getChunk(){calls++;abort.abort();return null}}}
 for(const bad of [{size:7},{size:129},{x:29999983},{z:NaN},{x:0.5},{y:4097},{layer:'all'},{path:'no'}]){
  await assert.rejects(capture(context,bad))
 }
 assert.equal(calls,0)
 await assert.rejects(capture(context,{size:128}),{name:'AbortError'})
 assert.equal(calls,1)
 await assert.rejects(capture(context),{name:'AbortError'})
 assert.equal(calls,1)
})
