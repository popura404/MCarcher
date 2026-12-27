'use strict'
// node --test tests/mcp-protocol.test.cjs
const test=require('node:test')
const assert=require('node:assert/strict')
const {Readable,Writable,PassThrough}=require('node:stream')
const {setTimeout:wait}=require('node:timers/promises')
const {createProtocol,check}=require('../mcp/protocol.cjs')
const {serve}=require('../mcp/stdio.cjs')

const tools=[
 {name:'read_map',description:'查看当前区域',inputSchema:{type:'object',
  properties:{label:{type:'string',maxLength:24}},additionalProperties:false}},
 {name:'propose',description:'提交地图草案',inputSchema:{type:'object',required:['operations'],
  properties:{operations:{type:'array',minItems:1,maxItems:32,items:{type:'object'}}},additionalProperties:false}}
]
const request=(id,method,params)=>({jsonrpc:'2.0',id,method,params})
const notify=(method,params)=>({jsonrpc:'2.0',method,params})
const init=(protocolVersion='2025-11-25')=>request(0,'initialize',{
 protocolVersion,capabilities:{},clientInfo:{name:'codex',version:'1.0.0'}
})
const ready=notify('notifications/initialized')
const cancel=requestId=>notify('notifications/cancelled',{requestId,reason:'停止本次读图'})
const invoke=(id,name='read_map',args={})=>request(id,'tools/call',{name,arguments:args})
const encode=m=>JSON.stringify(m)+'\n'
const png='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII='
const echo=async(name,args)=>({name,args})
const modern=(id,method,params={})=>request(id,method,{...params,_meta:{
 'io.modelcontextprotocol/protocolVersion':'2026-07-28',
 'io.modelcontextprotocol/clientCapabilities':{}
}})

async function run(input,options={}){
 const lines=[]
 const output=new Writable({
  highWaterMark:options.slow?16:65536,
  write(bytes,_enc,done){
   lines.push(new TextDecoder('utf-8',{fatal:true}).decode(bytes))
   if(options.slow)setImmediate(done)
   else done()
  }
 })
 await serve({input:Readable.from(input),output,tools,call:echo,...options})
 const text=lines.join('')
 if(!text)return []
 assert.ok(text.endsWith('\n'),'responses must be newline terminated')
 return text.slice(0,-1).split('\n').map(row=>JSON.parse(row))
}
const play=(messages,options)=>run([Buffer.from(messages.map(encode).join(''))],options)

test('classic initialize, notification, discovery and ping across four revisions',async()=>{
 for(const v of ['2025-11-25','2025-06-18','2025-03-26','2024-11-05']){
  const [hello,ping,list,result,...rest]=await play([init(v),ready,request(1,'ping'),request('tools','tools/list'),invoke(2)])
  assert.deepEqual(rest,[])
  assert.equal(hello.id,0)
  assert.equal(hello.result.protocolVersion,v)
  assert.deepEqual(hello.result.capabilities,{tools:{}})
  assert.ok(hello.result.serverInfo.name)
  assert.equal(hello.result.serverInfo.version,require('../package.json').version)
  assert.deepEqual(ping,{jsonrpc:'2.0',id:1,result:{}})
  assert.deepEqual(list.result.tools,tools)
  assert.equal(result.result.isError,false)
  const obj={name:'read_map',args:{}}
  assert.deepEqual(JSON.parse(result.result.content[0].text),obj)
  if(v>='2025-06-18')assert.deepEqual(result.result.structuredContent,obj)
  else assert.equal(Object.hasOwn(result.result,'structuredContent'),false)
 }
 const [ping,hello]=await play([request('a','ping'),init('2030-01-01')])
 assert.deepEqual(ping.result,{})
 assert.equal(hello.result.protocolVersion,'2025-11-25')
})

test('UTF-8 split at every byte, CRLF, escaped newlines, one PNG block and a final frame at EOF',async()=>{
 const label='海岸 🏗️\n平面图'
 const text=[init(),ready,invoke('图像','read_map',{label})].map(m=>JSON.stringify(m)).join('\r\n')
 const value=Object.freeze({label,center:[100,64,-204],imageBase64:png})
 const [_,reply,...extra]=await run(Array.from(Buffer.from(text),n=>Buffer.from([n])),{
  call:async(name,args,signal)=>{
   assert.equal(name,'read_map')
   assert.deepEqual(args,{label})
   assert.equal(signal.aborted,false)
   return value
  }
 })
 assert.equal(extra.length,0)
 assert.equal(reply.id,'图像')
 const {content,structuredContent}=reply.result
 assert.deepEqual(structuredContent,{label,center:[100,64,-204]})
 assert.deepEqual(JSON.parse(content[0].text),structuredContent)
 assert.deepEqual(content[1],{type:'image',mimeType:'image/png',data:png})
 assert.equal(JSON.stringify(reply).split(png).length,2)
 assert.ok(!JSON.stringify(reply).includes('imageBase64'))
 assert.equal(value.imageBase64,png)
})

test('stateless discovery, per-request version errors and legacy negotiation stay independent',async()=>{
 const unsupported=modern(4,'tools/list')
 unsupported.params._meta['io.modelcontextprotocol/protocolVersion']='2099-04-01'
 const missing=modern(5,'tools/list')
 delete missing.params._meta['io.modelcontextprotocol/clientCapabilities']
 const replies=await play([
  modern(1,'tools/call',{name:'read_map'}),modern(2,'server/discover'),modern(3,'tools/list'),
  unsupported,missing,request(6,'server/discover'),request(7,'tools/list'),modern(8,'ping'),
  init(),ready,request(9,'ping'),modern(10,'tools/list'),request(11,'tools/list')
 ])
 const byId=new Map(replies.map(r=>[r.id,r]))
 for(const key of [1,2,3,10]){
  const {result}=byId.get(key)
  assert.equal(result.resultType,'complete')
  assert.equal(result._meta['io.modelcontextprotocol/serverInfo'].name,byId.get(0).result.serverInfo.name)
 }
 assert.deepEqual(byId.get(1).result.structuredContent,{name:'read_map',args:{}})
 assert.ok(byId.get(2).result.supportedVersions.includes('2026-07-28'))
 assert.deepEqual(byId.get(2).result.capabilities,{tools:{}})
 assert.deepEqual(byId.get(3).result.tools,tools)
 assert.equal(byId.get(4).error.code,-32022)
 assert.equal(byId.get(4).error.data.requested,'2099-04-01')
 assert.ok(byId.get(4).error.data.supported.includes('2026-07-28'))
 for(const key of [5,6,7])assert.equal(byId.get(key).error.code,-32602)
 assert.equal(byId.get(8).error.code,-32601)
 assert.deepEqual(byId.get(9).result,{})
 assert.deepEqual(byId.get(11).result,{tools})
})

test('unknown tools, invalid envelopes and notifications cannot trigger a call',async()=>{
 let count=0
 const replies=await play([
  invoke(1),init(),ready,notify('tools/call',{name:'read_map'}),notify('notifications/custom'),
  invoke(2,'constructor'),invoke(3,'__proto__'),invoke(4,'read_map;run'),
  request(5,'unknown'),invoke(6,'read_map',[]),request(7,'tools/list',{cursor:'invalid'}),
  request(8,'tools/call',{name:'read_map',task:{}}),
  request(null,'ping'),request(.5,'ping'),null,[],{},request(12,'tools/list',null),
  {jsonrpc:'2.0',id:22,result:{}},cancel('absent')
 ],{call(){count++}})
 assert.equal(count,0)
 assert.equal(replies.length,15)
 assert.equal(replies.find(r=>r.id===5).error.code,-32601)
 for(const id of [1,2,3,4,6,7,8,12])assert.equal(replies.find(r=>r.id===id).error.code,-32602)
 assert.equal(replies.filter(r=>r.error?.code===-32600).length,5)
})

test('schema and editor failures become actionable tool errors without killing discovery',async()=>{
 const calls=[]
 const replies=await play([init(),ready,
  invoke(1,'propose'),invoke(2,'propose',{operations:[]}),invoke(3,'propose',{operations:[1]}),
  invoke(4,'read_map',{label:'图'.repeat(25)}),invoke(5,'read_map',{label:'fail'}),
  invoke(6,'read_map',{label:'bad'}),invoke(7,'read_map',{label:'sync'}),
  invoke(8,'propose',{operations:[{type:'road.add'}]}),invoke(9,'read_map',{unknown:true})
 ],{call(name,args){
  calls.push(name)
  if(args.label==='fail')return Promise.reject(Error('地图已修改，请重新读图'))
  if(args.label==='sync')throw Error('编辑器未连接')
  if(args.label==='bad')return {imageBase64:'broken!'}
  return {accepted:true}
 }})
 const byId=new Map(replies.map(r=>[r.id,r]))
 assert.deepEqual(calls,['read_map','read_map','read_map','propose'])
 for(const id of [1,2,3,4,5,6,7,9]){
  const r=byId.get(id)
  assert.equal(r.result.isError,true)
  assert.ok(r.result.content[0].text)
  assert.equal(r.error,undefined)
 }
 assert.equal(byId.get(5).result.content[0].text,'地图已修改，请重新读图')
 assert.equal(byId.get(7).result.content[0].text,'编辑器未连接')
 assert.deepEqual(byId.get(8).result.structuredContent,{accepted:true})
})

test('the exported validator enforces object shape, nested revision fields and finite integer ranges',()=>{
 const schema={type:'object',required:['revision','points'],properties:{
  revision:{type:'string',minLength:1,maxLength:4},
  layer:{type:'string',enum:['map','world']},
  points:{type:'array',minItems:1,maxItems:4,items:{type:'array',minItems:3,maxItems:3,
   items:{type:'integer',minimum:-10,maximum:10}}}
 },additionalProperties:false}
 const args={revision:'版🚢',points:[[-10,0,10]],layer:'map'}
 assert.doesNotThrow(()=>check(args,schema))
 for(const value of [null,[],{...args,points:[]},{...args,points:[[1,2]]},{...args,revision:''},
  {...args,layer:'secret'},{...args,revision:'abcdefghijkl'},{...args,constructor:42},
  ...[11,1.2,-11,Infinity,NaN,null].map(v=>({...args,points:[[1,2,v]]}))])
  assert.throws(()=>check(value,schema))
 let nested={}
 for(let i=0;i<70;i++)nested={child:nested}
 assert.throws(()=>check(nested,{type:'object'}),/嵌套/)
})

test('invalid UTF-8 or oversized frames report once, discard the entire tail and recover at LF',async()=>{
 const ping=encode(request(10,'ping'))
 const replies=await run([Buffer.from('\r\n {broken}\n'),Buffer.from([0x22,0xc3,0x22,10]),
  Buffer.from('图'.repeat(57)),Buffer.from('图'.repeat(42)),Buffer.from(ping),Buffer.from(ping)],
  {maxLineBytes:256})
 assert.equal(replies.length,4)
 for(const r of replies.slice(0,3)){
  assert.equal(r.error.code,-32700)
  assert.equal(r.id,null)
 }
 assert.equal(replies[3].id,10)
})

test('cancellation aborts the right request, ignores stale work and permits ID reuse',async()=>{
 const signals=[],resolve=[]
 const protocol=createProtocol({tools,call:(_name,_args,signal)=>new Promise(done=>{
  signals.push(signal);resolve.push(done)
 })})
 protocol.handle(init())
 protocol.handle(ready)
 const a=protocol.handle(invoke(1)),b=protocol.handle(invoke('1'))
 assert.equal(protocol.handle(invoke(1)).error.code,-32600)
 assert.equal(protocol.handle(cancel(1)),undefined)
 assert.equal(await a,undefined)
 assert.equal(signals[0].aborted,true)
 assert.equal(signals[1].aborted,false)
 const c=protocol.handle(invoke(1))
 resolve[0]({old:true})
 resolve[2]({new:true})
 resolve[1]({text:true})
 assert.deepEqual((await b).result.structuredContent,{text:true})
 assert.deepEqual((await c).result.structuredContent,{new:true})
 assert.equal(protocol.handle(cancel(1)),undefined)
 protocol.close()
})

test('a pending tool does not block a wire-level ping or cancellation',{timeout:2000},async()=>{
 const input=new PassThrough(),output=new PassThrough()
 const rows=[]
 let aborted=false
 output.on('data',chunk=>{
  const message=JSON.parse(chunk.toString())
  rows.push(message)
  if(message.id===3)input.end(encode(cancel(2)))
 })
 const finished=serve({input,output,tools,call:(_name,_args,signal)=>new Promise((_resolve,reject)=>{
  signal.addEventListener('abort',()=>{aborted=true;reject(Error('cancelled'))},{once:true})
 })})
 input.write([init(),ready,invoke(2),request(3,'ping')].map(encode).join(''))
 await finished
 assert.equal(aborted,true)
 assert.deepEqual(rows.map(r=>r.id),[0,3])
})

test('EOF flushes quick work, stops hung calls and honors concurrency limits',{timeout:2000},async()=>{
 const signals=[]
 const replies=await play([init(),ready,invoke(1),invoke(2),invoke(3)],{
  maxConcurrent:2,shutdownMs:80,
  call:(_name,_args,signal)=>{
   signals.push(signal)
   return signals.length===1?wait(5,{ok:true}):new Promise(()=>{})
  }
 })
 assert.equal(signals.length,2)
 assert.ok(!signals[0].aborted&&signals[1].aborted)
 assert.deepEqual(replies.find(r=>r.id===1).result.structuredContent,{ok:true})
 assert.ok(!replies.some(r=>r.id===2))
 assert.equal(replies.find(r=>r.id===3).result.isError,true)
 const expired=await play([init(),ready,invoke(4)],{timeoutMs:10,call:()=>new Promise(()=>{})})
 assert.match(expired[1].result.content[0].text,/超时/)
})

test('March 2025 batches collect requests only and later versions reject batches',async()=>{
 const batch=[request(1,'ping'),invoke(2),cancel('other'),request(3,'unknown')]
 const [_,response,...more]=await play([init('2025-03-26'),ready,batch,[notify('ignored')]])
 assert.deepEqual(more,[])
 assert.deepEqual(response.map(v=>v.id),[1,2,3])
 assert.equal(response[1].result.isError,false)
 assert.equal(response[2].error.code,-32601)
 const latest=await play([init(),ready,batch])
 assert.equal(latest[1].error.code,-32600)
})

test('slow stdout preserves framing and order of synchronous responses',async()=>{
 const messages=Array.from({length:500},(_,i)=>request(i,'ping'))
 const received=await play(messages,{slow:true})
 assert.deepEqual(received.map(m=>m.id),messages.map(m=>m.id))
})

test('a blocked final write cannot hide EOF; a broken stdout closes the bridge',{timeout:2000},async()=>{
 const input=()=>Readable.from([encode(request(1,'ping'))])
 const blocked=new Writable({highWaterMark:1,write(){}})
 await serve({input:input(),output:blocked,tools,call:echo,shutdownMs:15})
 assert.equal(blocked.destroyed,true)
 const broken=new Writable({write(_bytes,_encoding,done){
  done(Object.assign(Error('closed'),{code:'EPIPE'}))
 }})
 await assert.rejects(serve({input:input(),output:broken,tools,call:echo}),{code:'EPIPE'})
})
