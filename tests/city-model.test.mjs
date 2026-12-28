import test from 'node:test'
import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {once} from 'node:events'
import {readFileSync} from 'node:fs'
import {createRequire} from 'node:module'
import {dirname} from 'node:path'
import {setImmediate} from 'node:timers/promises'
import {fileURLToPath} from 'node:url'
import {compileFunction} from 'node:vm'
import {buildSync} from 'esbuild'
import {cityPrompt,citySite,planningContext} from './fixtures/city.mjs'

const main=fileURLToPath(new URL('../desktop/main.cjs',import.meta.url))
const require=createRequire(main)
const loadMain=compileFunction(readFileSync(main,'utf8'),['require','__dirname','process','AbortSignal'],{filename:main})
const {outputFiles}=buildSync({
 entryPoints:[fileURLToPath(new URL('../src/planning/assistant.ts',import.meta.url))],
 platform:'node',target:'node22',bundle:true,write:false,format:'cjs',external:['lucide'],loader:{'.md':'text'}
})
const loadAssistant=compileFunction(outputFiles[0].text,['exports','module','require','document','window'])

// Run the registered studio handler including its real fetch, cancellation map and
// error mapping. Only the timeout signal uses a manual clock, scoped to main.cjs.
function desktop(){
 const sender={setWindowOpenHandler(){},on(){},session:{setPermissionRequestHandler(){}}}
 let handle,deadline
 const electron={
  app:{commandLine:{appendSwitch(){}},getPath:()=>'.',on(){},whenReady:()=>({then:ready=>ready()})},
  ipcMain:{handle(name,fn){if(name==='studio')handle=fn},on(){}},Menu:{setApplicationMenu(){}},
  BrowserWindow:class{webContents=sender;on(){}once(){}loadFile(){}}
 }
 const clock={any:AbortSignal.any,timeout(ms){
  const controller=new AbortController()
  deadline={ms,controller}
  return controller.signal
 }}
 const dependencies={electron,'./agent.cjs':{editorBridge:()=>({})}}
 loadMain(name=>dependencies[name]??require(name),dirname(main),{argv:[],env:{}},clock)
 return {
  invoke:(op,data)=>handle({sender},op,structuredClone(data)),
  expire(){
   assert.equal(deadline.ms,90_000)
   deadline.controller.abort(new DOMException('Timed out','TimeoutError'))
  }
 }
}

// Bind only on loopback. Tests release the HTTP response and the renderer's
// delivery of a completed IPC result separately, without races against sleeps.
async function panel(t,deliver=value=>value){
 const request=Promise.withResolvers()
 const server=createServer(async(req,res)=>{
  let body=''
  req.setEncoding('utf8')
  for await(const chunk of req)body+=chunk
  request.resolve({req,res,body})
 })
 server.listen(0,'127.0.0.1')
 await once(server,'listening')
 t.after(()=>{server.close();server.closeAllConnections()})
 const url='http://127.0.0.1:'+server.address().port+'/v1/chat/completions'
 const {invoke,expire}=desktop()
 const calls=[],applied=[],elements={}
 function element(id){
  return elements[id]??={
   value:'',innerHTML:'',hidden:false,disabled:false,classList:{toggle(){}},setAttribute(){},
   replaceChildren(){this.innerHTML=''},
   querySelector:selector=>element(selector.match(/^\[data-field="(.+)"\]$/)[1])
  }
 }
 const studio={call(op,data){
  calls.push(op)
  const result=invoke(op,data)
  return op==='ask'?deliver(result):result
 }}
 const module={exports:{}},lucide={Sparkles:[],ChevronDown:[],createElement:()=>({outerHTML:''})}
 loadAssistant(module.exports,module,name=>name==='lucide'?lucide:require(name),{getElementById:element},{studio})
 const site=citySite(),base={area:site.area,counts:site.counts},before=structuredClone(site)
 let shown=Promise.withResolvers()
 module.exports.planningAssistant(planningContext(site),{
  check(){},params:()=>({base}),apply:value=>applied.push(value),
  waiting(){if(!elements.planAnswer.hidden&&elements.planUnderstanding.innerHTML)shown.resolve(elements.planUnderstanding.innerHTML)}
 },{url,model:'local-test',key:'session-only',prompt:cityPrompt},true)
 const e=elements
 e.planService.onclick()
 e.planAsk.onclick()
 assert.ok(e.planAsk.disabled&&e.planLocal.disabled&&!e.planAskStop.hidden)
 const {req,res,body}=await request.promise
 assert.equal(req.method,'POST')
 assert.equal(req.url,'/v1/chat/completions')
 assert.equal(req.headers.authorization,'Bearer session-only')
 assert.equal(JSON.parse(body).model,'local-test')
 assert.ok(body.includes(cityPrompt))
 assert.ok(!body.includes('session-only'))
 function unchanged(){
  assert.deepEqual(site,before)
  assert.deepEqual(base,{area:before.area,counts:before.counts})
  assert.deepEqual(applied,[])
 }
 return {
  e,applied,calls,res,expire,unchanged,
  async message(){
   const html=await shown.promise
   shown=Promise.withResolvers()
   assert.ok(!e.planAnswer.hidden&&e.planAskStop.hidden&&!e.planAsk.disabled&&!e.planLocal.disabled)
   assert.ok(!html.includes('session-only'))
   unchanged()
   return html
  },
  async failure(pattern){
   assert.match(await this.message(),pattern)
   assert.ok(e.planFill.hidden)
   e.planFill.onclick()
   unchanged()
  }
 }
}
const reply=proposal=>JSON.stringify({choices:[{message:{content:JSON.stringify(proposal)}}]})
const suggestion={mode:'plan',city:{water:'new',waterY:63}}
const options={timeout:10_000}

test('C5 · 90 秒超时中断慢响应，离线理解仍须手动核对',options,async t=>{
 const p=await panel(t)
 const closed=once(p.res,'close')
 p.res.write('{"choices":[')
 p.expire()
 await p.failure(/模型请求超时/)
 await closed
 assert.equal(p.res.writableEnded,false)
 assert.equal(p.e.planPrompt.value,cityPrompt)
 p.e.planLocal.onclick()
 assert.match(await p.message(),/本地理解.*待核对/)
 assert.ok(!p.e.planFill.hidden)
 p.e.planFill.onclick()
 assert.deepEqual(p.calls,['ask'])
 assert.equal(p.applied.length,1)
 assert.equal(p.applied[0].source,'local')
 assert.equal(p.applied[0].spec.city.waterY,62)
})

test('C5 · 模型有效建议只有点击填入参数后才进入表单',options,async t=>{
 const p=await panel(t)
 p.res.end(reply(suggestion))
 assert.match(await p.message(),/模型建议.*水位 Y63/)
 assert.ok(!p.e.planFill.hidden)
 p.e.planFill.onclick()
 assert.equal(p.applied.length,1)
 assert.equal(p.applied[0].source,'model')
 assert.equal(p.applied[0].spec.city.waterY,63)
})

for(const late of ['合法模型回复','超时错误']){
test('C5 · 用户改写指令后迟到的'+late+'不能覆盖新指令与本地建议',options,async t=>{
 const arrived=Promise.withResolvers(),release=Promise.withResolvers()
 const p=await panel(t,async pending=>{
  try{
   const value=await pending
   arrived.resolve(value)
   await release.promise
   return value
  }catch(error){
   arrived.resolve(error.message)
   await release.promise
   throw error
  }
 })
 if(late==='合法模型回复'){
  p.res.end(reply(suggestion))
  assert.equal(await arrived.promise,JSON.stringify(suggestion))
 }else{
  p.expire()
  assert.match(await arrived.promise,/模型请求超时/)
 }
 const prompt=cityPrompt+'河宽 14 到 26 格，水位 61。'
 p.e.planPrompt.value=prompt
 p.e.planAssistant.oninput()
 assert.ok(p.e.planAnswer.hidden&&!p.e.planLocal.disabled)
 p.e.planLocal.onclick()
 const pending=await p.message()
 assert.match(pending,/本地理解.*河宽 14–26.*水位 Y61/)
 release.resolve()
 await setImmediate()
 assert.deepEqual(p.calls,['ask','cancelAsk'])
 assert.equal(p.e.planPrompt.value,prompt)
 assert.equal(p.e.planUnderstanding.innerHTML,pending)
 assert.ok(!p.e.planFill.hidden)
 p.unchanged()
 p.e.planFill.onclick()
 assert.equal(p.applied.length,1)
 assert.equal(p.applied[0].source,'local')
 assert.equal(p.applied[0].spec.city.waterY,61)
})
}

for(const [label,send,error] of [
 ['服务断连',res=>res.destroy(),/无法连接模型/],
 ['服务不可用',res=>res.writeHead(503).end(),/模型接口返回 503/],
 ['无效 JSON',res=>res.end('{"choices":['),/未返回有效的 Chat Completions JSON/],
 ['缺少模型正文',res=>res.end('{"choices":[]}'),/模型未返回可用的设计/],
 ['夹带河道坐标',res=>res.end(reply({mode:'plan',city:{river:[{x:0,z:0}]}})),/请补充要求/],
 ['夹带直接写入操作',res=>res.end(reply({...suggestion,operations:[{type:'write'}]})),/请补充要求/]
]){
 test('C5 · '+label+' 时不改动规划参数或工程',options,async t=>{
  const p=await panel(t)
  send(p.res)
  await p.failure(error)
  assert.deepEqual(p.calls,['ask'])
  assert.equal(p.e.planPrompt.value,cityPrompt)
 })
}
