import assert from 'node:assert/strict'
import test from 'node:test'
import {bundle} from './bundle.mjs'
import fixtures from '../world/test/fixtures.cjs'
import {openWorld} from '../world/index.cjs'
import path from 'node:path'

const {inspectRoad,fresh,makeRoad}=bundle(
 "export {inspectRoad} from './mcp/road.ts';export {makeRoad} from './engine/model.ts';export {fresh} from './src/model.ts'")
const pt=(x,y=64,z=0)=>({x,y,z})
function context(points,options={}){
 const road=makeRoad('main',points,options)
 return {project:{...fresh(),objects:[road]},signal:new AbortController().signal}
}
const inspect=(ctx,a={})=>inspectRoad(ctx,{id:'main',...a})

test('road inspection reports existing slope and earthwork separately from a fitted suggestion',async()=>{
 const ctx=context([pt(0,60),pt(8,68)],{clearance:2,foundation:1})
 const original=structuredClone(ctx.project)
 const report=await inspect(ctx)
 assert.equal(report.length,8)
 assert.equal(report.maxSlope,1/8)
 assert.equal(report.peakSlope,1)
 assert.deepEqual(report.steepest,{fromIndex:0,toIndex:1,from:[0,60,0],to:[8,68,0]})
 assert.equal(report.maxCut,4)
 assert.equal(report.maxFill,4)
 assert.equal(report.issueCount,6)
 assert.deepEqual(report.issues,{slopeSegments:1,clearanceSamples:2,foundationSamples:3,protectedSamples:0,unknownSamples:0})
 assert.equal(report.samples,undefined)
 assert.deepEqual(report.examples.map(s=>s.index),[0,8])
 assert.deepEqual(report.suggested.points,[[0,64,0],[8,64,0]])
 assert.equal(report.suggested.peakSlope,0)
 assert.deepEqual(ctx.project,original)
})

test('profile pages follow the road direction, use gray soil, respect zones, and distinguish a missing world',async()=>{
 const ctx=context([pt(2),pt(-2)])
 const terrain={id:'hill',kind:'terrain',name:'hill',x:-2,y:64,z:0,width:5,depth:1,min:60,max:68,
  heights:Uint16Array.from([0,16384,32768,49151,65535]),invert:false,water:true,sea:65,material:'minecraft:dirt'}
 ctx.project.objects.push(terrain)
 ctx.project.zones=[{id:'zone',name:'zone',minX:0,maxX:0,minY:63,maxY:65,minZ:0,maxZ:0}]
 ctx.project.world={path:'private'}
 const one=await inspect(ctx,{offset:0,limit:3,maxSlope:0})
 assert.deepEqual(one.samples.map(s=>s.x),[2,1,0])
 assert.deepEqual(one.samples.map(s=>s.ground),[68,66,null])
 assert.equal(one.nextOffset,3);assert.equal(one.issues.protectedSamples,1)
 assert.equal(one.issues.unknownSamples,1);assert.equal(one.terrainSites,4)
 assert.equal(one.suggested.peakSlope,0)
 const two=await inspect(ctx,{offset:one.nextOffset,limit:3,maxSlope:0})
 assert.deepEqual(two.samples.map(s=>s.ground),[62,60])
 assert.equal(two.hasMore,false)
 assert.equal(two.nextOffset,undefined)
 assert.deepEqual(two.suggested,one.suggested)
 assert.doesNotMatch(JSON.stringify(two),/private/)
})

test('Anvil overview heights are sampled without loading sections, ungenerated chunks stay unknown',async t=>{
 const folder=await fixtures.world(t)
 await fixtures.region(path.join(folder,'region'),-1,0,[
  {cx:-1,cz:0,raw:fixtures.chunk(-1,0,[fixtures.section(4,['minecraft:stone'])])}
 ])
 const handle=await openWorld(folder)
 try{
  const calls=[]
  const ctx=context([pt(-1),pt(1)])
  ctx.world={info:handle.info,getChunk:(x,z,detail)=>{calls.push([x,z,detail]);return handle.getChunk(x,z,detail)}}
  const profile=await inspect(ctx,{offset:0})
  assert.deepEqual(profile.samples.map(s=>s.ground),[79,null,null])
  assert.equal(profile.issues.unknownSamples,2)
  assert.equal(profile.maxCut,15)
  assert.deepEqual(calls,[[-1,0,false],[0,0,false]])
 }finally{await handle.close()}
})

test('very long route limits disk reads, spans both endpoints, and omits unavailable slope suggestions',async()=>{
 const ctx=context([pt(-20_000_000),pt(20_000_000)])
 const chunks=[]
 ctx.world={info:{minY:-64,maxY:319},async getChunk(cx,cz,detail){
  chunks.push([cx,cz,detail])
  if(cx<0)throw Error('private file path')
  return {cx,cz,partial:true,heights:new Int16Array(256).fill(71)}
 }}
 const report=await inspect(ctx)
 assert.equal(report.sampleCount,1024)
 assert.equal(report.readChunks,128)
 assert.equal(report.skippedChunks,1024-128)
 assert.equal(chunks.length,128)
 assert.deepEqual(chunks[0],[-1250000,0,false]);assert.deepEqual(chunks.at(-1),[1250000,0,false])
 assert.equal(report.maxCut,null);assert.equal(report.maxFill,null)
 assert.equal(report.issues.unknownSamples,1024)
 assert.equal(report.suggested,null)
 assert.doesNotMatch(JSON.stringify(report),/private/)
 assert.ok(JSON.stringify(report).length<1500)
})

test('validation, hidden roads and cancellation stop before extra sampling',async()=>{
 const ctx=context([pt(0),pt(4000)])
 const ctrl=new AbortController()
 ctx.signal=ctrl.signal
 let reads=0
 ctx.world={info:{minY:-64,maxY:319},async getChunk(){reads++;ctrl.abort();return null}}
 for(const bad of [{id:'missing'},{offset:-1},{limit:65},{limit:0},{maxSlope:Infinity},{maxSlope:-1},{maxSlope:null},{path:'private'}]){
  await assert.rejects(inspect(ctx,bad))
 }
 await assert.rejects(inspect(context([pt(0),pt(1)],{hidden:true})))
 assert.equal(reads,0)
 await assert.rejects(inspect(ctx),{name:'AbortError'})
 assert.equal(reads,1)
 await assert.rejects(inspect(ctx),{name:'AbortError'})
 assert.equal(reads,1)
})
