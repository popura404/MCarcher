'use strict'

const path=require('node:path')
const fs=require('node:fs')
const {Worker,parentPort,workerData}=require('node:worker_threads')

function options(argv){
 const flags=new Map()
 for(let i=0;i<argv.length;i+=2){
  const key=argv[i],v=argv[i+1]
  if(!['--workspace','--project','--world','--dimension','--skills','--cache-mib','--chunk-edits'].includes(key)||!v||v.startsWith('--')||flags.has(key))
   throw Error('Invalid or missing option: '+key+' (see --help)')
  flags.set(key,v)
 }
 const cacheMiB=Number(flags.get('--cache-mib')??64)
 if(!Number.isInteger(cacheMiB)||cacheMiB<4||cacheMiB>512)throw Error('--cache-mib: expected 4..512')
 const chunkEdits=flags.get('--chunk-edits')??'copy'
 if(!['copy','in_place'].includes(chunkEdits))throw Error('--chunk-edits: expected copy or in_place')
 const root=fs.realpathSync(path.resolve(flags.get('--workspace')||process.env.MCARCHER_WORKSPACE||process.cwd()))
 if(!fs.statSync(root).isDirectory()||root===path.parse(root).root)throw Error('Choose a dedicated workspace directory')
 const project=flags.get('--project'),world=flags.get('--world'),dimension=flags.get('--dimension')
 if(project&&world||dimension&&!world)throw Error('Use --project or --world [--dimension ID]')
 const skills=flags.get('--skills')??process.env.MCARCHER_SKILLS
 return {root,project,world,dimension,cacheMiB,chunkEdits,enabled:skills==='none'?[]:skills?.split(',').map(s=>s.trim()).filter(Boolean)}
}

// One isolated, long-lived project owner. JSON-RPC discovery, pings and
// cancellation stay responsive while geometry or compression is running.
async function run(serve){
 const argv=process.argv.slice(2)
 if(argv.includes('--help')){
  console.log('node mcp/stdio.cjs [--print-config codex|json] [--workspace DIR] [--project FILE.mcs | --world DIR [--dimension ID]] [--skills name1,name2|none] [--cache-mib 64] [--chunk-edits copy|in_place]')
  console.log('Chunk deletion creates a new copy by default. Only --chunk-edits in_place permits changes to an offline world, with backup.')
  return
 }
 if(argv[0]==='--print-config'){
  const format=argv[1],rest=argv.slice(2)
  const config=options(rest)
  const args=[path.join(__dirname,'stdio.cjs'),'--workspace',config.root]
  for(let i=0;i<rest.length;i+=2)if(rest[i]!=='--workspace')args.push(rest[i],rest[i+1])
  if(format==='codex')console.log('[mcp_servers.mcarcher]\ncommand = '+JSON.stringify(process.execPath)+'\nargs = '+JSON.stringify(args))
  else if(format==='json')console.log(JSON.stringify({mcpServers:{mcarcher:{command:process.execPath,args}}},null,2))
  else throw Error('Expected --print-config codex or json')
  return
 }
 const config=options(argv)
 if(!fs.existsSync(path.join(__dirname,'../dist/session.cjs')))require('../tools/build.cjs')
 const io=new Worker(__filename,{workerData:config,stdout:true})
 io.stdout.pipe(process.stderr,{end:false})
 const pending=new Map()
 let serial=0,failure
 function fail(e){
  failure=e
  for(const job of pending.values())job.finish(e)
 }
 io.on('error',fail)
 io.on('exit',()=>fail(Error('Project worker stopped. Reconnect to reopen the last saved revision.')))
 io.on('message',({id,result,error})=>pending.get(id)?.finish(error?Error(error):null,result))
 function call(name,args,signal){
  if(failure)throw failure
  const id=++serial
  return new Promise((resolve,reject)=>{
   const cancel=()=>io.postMessage({cancel:id})
   pending.set(id,{finish(err,value){
    signal.removeEventListener('abort',cancel)
    pending.delete(id)
    if(err)reject(err);else resolve(value)
   }})
   signal.addEventListener('abort',cancel,{once:true})
   io.postMessage({id,name,args})
  })
 }
 try{await serve({call,shutdownMs:120000})}
 finally{
  // Let an in-flight atomic save finish even if the client disconnected.
  if(!failure){
   const done=new Promise(resolve=>io.once('exit',resolve))
   io.postMessage({close:true})
   const timer=setTimeout(()=>io.terminate(),120000)
   try{await done}finally{clearTimeout(timer)}
  }
 }
}

if(parentPort&&require.main===module){
 const {createSession}=require('../dist/session.cjs')
 const jobs=new Map()
 let session,tail=Promise.resolve()
 parentPort.on('message',({id,name,args,cancel,close})=>{
  if(cancel){jobs.get(cancel)?.abort();return}
  if(close){
   tail.finally(async()=>{await session?.close();parentPort.close()})
   return
  }
  if(jobs.size>=12){parentPort.postMessage({id,error:'Queue full, retry later'});return}
  const job=new AbortController()
  jobs.set(id,job)
  // Linearize commands in arrival order. A stale mutation cannot overtake a
  // read or another edit. The world's own chunk loader batches disk reads.
  tail=tail.then(async()=>{
   try{
    job.signal.throwIfAborted()
    session??=await createSession(workerData)
    const result=await session.call(name,args,job.signal)
    parentPort.postMessage({id,result})
   }catch(e){
    const reason=e?.code&&e?.path?'File access failed ('+e.code+')':String(e?.message||e).replaceAll(workerData.root,'<workspace>')
    parentPort.postMessage({id,error:reason.slice(0,1024)})
   }finally{jobs.delete(id)}
  })
 })
}
module.exports={run,options}
