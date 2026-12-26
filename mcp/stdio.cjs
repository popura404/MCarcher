#!/usr/bin/env node
'use strict'

const {TextDecoder}=require('node:util')
const {createProtocol,error}=require('./protocol.cjs')

const MAX_LINE_BYTES=2*1024*1024

// Keep discovery independent of world loading and the design worker.
async function serve({
 input=process.stdin,output=process.stdout,
 tools=require('./tools.cjs').tools,call,serverInfo,instructions,
 maxLineBytes=MAX_LINE_BYTES,shutdownMs=4000,maxConcurrent,timeoutMs
}={}){
 const protocol=createProtocol({tools,call,maxConcurrent,timeoutMs,serverInfo,instructions})
 const line=Buffer.allocUnsafe(maxLineBytes)
 const decoder=new TextDecoder('utf-8',{fatal:true})
 const pending=new Set()
 let used=0,dropping=false,failed,resume,stopped=false
 function wake(){
  if(resume){resume();resume=undefined}
 }
 function fail(e){
  if(failed)return
  failed=e
  protocol.close()
  input.destroy()
  wake()
 }
 function send(message){
  if(!message||failed||stopped)return
  const text=JSON.stringify(message)+'\n'
  return new Promise((resolve,reject)=>{
   output.write(text,'utf8',e=>e?reject(e):resolve())
  })
 }
 function enqueue(response){
  if(!response)return
  // Synchronous responses retain their wire order. Tool invocations run
  // independently so that a later ping or cancellation can get through.
  const writing=response instanceof Promise?response.then(send):send(response)
  if(!writing)return
  const task=writing.catch(fail).finally(()=>{pending.delete(task);wake()})
  pending.add(task)
 }
 function accept(){
  if(!used||dropping)return
  let message
  try{
   const text=decoder.decode(line.subarray(0,used))
   if(!text.trim())return
   message=JSON.parse(text)
  }catch{
   enqueue(error(null,-32700,'无效的 UTF-8 JSON 消息'))
   return
  }
  enqueue(protocol.handle(message))
 }
 output.on('error',fail)
 try{
  // Frame bytes first. A UTF-8 character can be split over several reads.
  // Oversize lines consume at most one buffer and generate one error; skip
  // the remaining bytes up to LF, even if they look like a second request.
  for await(const raw of input){
   const bytes=Buffer.isBuffer(raw)?raw:Buffer.from(raw)
   let start=0
   while(start<bytes.length&&!failed){
    // Limit outstanding writes. Throttle before the next frame rather than
    // after the previous one so a final blocked write cannot hide EOF.
    while(!failed&&(pending.size>=64||output.writableNeedDrain&&pending.size))
     await new Promise(resolve=>{resume=resolve})
    if(failed)break
    const lf=bytes.indexOf(10,start),end=lf<0?bytes.length:lf
    if(!dropping){
     if(used+end-start>line.length){
      dropping=true
      enqueue(error(null,-32700,'单条 MCP 消息超过 '+line.length+' 字节'))
     }else{
      bytes.copy(line,used,start,end)
      used+=end-start
     }
    }
    if(lf>=0){
     accept()
     used=0
     dropping=false
    }
    start=end+1
   }
   if(failed)break
  }
  if(!failed)accept() // A final complete JSON value without a trailing LF.
  if(pending.size){
   let timer
   try{
    await Promise.race([Promise.all(pending),new Promise(resolve=>{timer=setTimeout(resolve,shutdownMs)})])
   }finally{clearTimeout(timer)}
   if(pending.size&&output.writableNeedDrain)output.destroy()
  }
 }catch(e){
  throw failed||e
 }finally{
  stopped=true
  protocol.close()
  output.off('error',fail)
 }
 if(failed)throw failed
}

if(require.main===module){
 require('./runtime.cjs').run(serve).catch(e=>{
  if(e?.code==='EPIPE')return
  process.stderr.write('MCarcher: '+(e?.message||'MCP startup failed')+'\n')
  process.exitCode=1
 })
}

module.exports={serve,MAX_LINE_BYTES}
