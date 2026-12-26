'use strict'
// Measure the actual stdio path. All mutations are in memory. No saves.
const {spawn}=require('node:child_process')
const {createInterface}=require('node:readline')
const path=require('node:path')
const assert=require('node:assert/strict')
const {performance}=require('node:perf_hooks')
const ms=x=>Math.round(x*100)/100

async function measure(){
 const start=performance.now()
 const io=spawn(process.execPath,[path.resolve(__dirname,'../mcp/stdio.cjs'),...process.argv.slice(2)],
  {windowsHide:true,stdio:['pipe','pipe','inherit']})
 const lines=createInterface({input:io.stdout})[Symbol.asyncIterator]()
 let id=0
 async function rpc(method,params){
  io.stdin.write(JSON.stringify({jsonrpc:'2.0',id:++id,method,params})+'\n')
  const {value,done}=await lines.next()
  if(done)throw Error('MCP stopped')
  const reply=JSON.parse(value)
  if(reply.error)throw Error(reply.error.message)
  assert.equal(reply.id,id)
  return reply.result
 }
 let revision
 async function call(name,args={}){
  const r=await rpc('tools/call',{name,arguments:args})
  if(r.isError)throw Error(r.content[0].text)
  revision=r.structuredContent.revision
  return r.structuredContent
 }
 async function repeat(n,run){
  const samples=[]
  for(let i=0;i<n;i++){
   const t=performance.now()
   await run(i)
   samples.push(performance.now()-t)
  }
  samples.sort((a,b)=>a-b)
  return {n,p50:ms(samples[Math.floor(n/2)]),p95:ms(samples[Math.ceil(n*.95)-1])}
 }
 try{
  await rpc('initialize',{protocolVersion:'2025-11-25',capabilities:{},clientInfo:{name:'bench',version:'1'}})
  io.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n')
  const stats={units:'ms',initialize:ms(performance.now()-start)}
  const status=await call('studio_status')
  stats.launchToStatus=ms(performance.now()-start)
  stats.regions=status.world?.regions
  stats.initialDecoded=status.world?.cache.decoded
  const {x,z}=status.world?.spawn??{x:0,z:0}
  const read=()=>call('read_surface',{x:x-16,z:z-16,width:32,depth:32})
  const first=performance.now()
  const surface=await read()
  stats.firstGrid=ms(performance.now()-first)
  stats.knownCells=surface.heights.flat().filter(h=>h!==null).length
  stats.warmGrid=await repeat(30,read)
  stats.decodedAfterGrids=(await call('studio_status')).world?.cache.decoded
  await call('open_project',{mode:'new',revision})
  const ops=[{type:'road.add',points:[[0,64,0],[100,64,0]],width:7},
   {type:'building.add',x:1,y:64,z:-40,style:'residential',width:21,depth:21,floors:5}]
  const {ids}=await call('apply_design',{revision,operations:ops})
  stats.readMapBytes=Buffer.byteLength(JSON.stringify(await call('read_map')))
  stats.roadEdit=await repeat(40,i=>call('apply_design',{revision,operations:[{type:'edit',id:ids[0],set:{width:i%2?7:9}}]}))
  stats.buildingEdit=await repeat(20,i=>call('apply_design',{revision,operations:[{type:'edit',id:ids[1],set:{floors:i%2?5:6}}]}))
  const inputs=[{type:'edit',id:ids[0],set:{width:11}}]
  const plan=await call('validate_design',{revision,operations:inputs})
  const t=performance.now()
  assert((await call('apply_design',{revision,planId:plan.planId})).applied)
  stats.applyValidated=ms(performance.now()-t)
  console.log(JSON.stringify(stats,null,2))
 }finally{io.stdin.end()}
}
measure().catch(e=>{console.error(e.message);process.exitCode=1})
