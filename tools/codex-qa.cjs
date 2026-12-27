'use strict'

// node tools/codex-qa.cjs
// Disposable, offline Codex client. No login, model call or user configuration.
const fs=require('node:fs/promises')
const {existsSync}=require('node:fs')
const path=require('node:path')
const os=require('node:os')
const {spawn}=require('node:child_process')
const {createInterface}=require('node:readline')
const assert=require('node:assert/strict')

const server='mcarcher'
const expected=require('../mcp/tools.cjs').tools.map(t=>t.name).sort()

function cli(){
 // Run the same JS entry point as npm's codex.ps1/codex.cmd without a
 // shell. This avoids quoting user paths or transcoding JSON via PowerShell.
 const dirs=(process.env.PATH||'').split(path.delimiter).filter(p=>path.isAbsolute(p))
 if(process.env.APPDATA)dirs.unshift(path.join(process.env.APPDATA,'npm'))
 for(const dir of dirs){
  const js=path.join(dir,'node_modules/@openai/codex/bin/codex.js')
  if(existsSync(js)&&(existsSync(path.join(dir,'codex.ps1'))||existsSync(path.join(dir,'codex.cmd'))))
   return [process.execPath,js]
 }
 for(const dir of dirs){
  const native=path.join(dir,process.platform==='win32'?'codex.exe':'codex')
  if(existsSync(native))return [native]
 }
 throw Error('未找到本机 Codex CLI，无法验证客户端工具发现。')
}

function environment(root){
 // Use an allowlist. In particular, never forward user authentication,
 // application settings, NODE_OPTIONS or a live Codex session identity.
 const env={}
 for(const [key,value] of Object.entries(process.env))
  if(/^(SystemRoot|windir|ComSpec|PATHEXT|PROCESSOR_ARCHITECTURE|LANG|LC_ALL)$/i.test(key))env[key]=value
 const system=process.platform==='win32'?[path.join(process.env.SystemRoot,'System32'),process.env.SystemRoot]:['/usr/bin','/bin']
 const proxy='http://127.0.0.1:1'
 return {...env,PATH:[path.dirname(process.execPath),...system].join(path.delimiter),
  CODEX_HOME:root,HOME:root,USERPROFILE:root,APPDATA:root,LOCALAPPDATA:root,
  TEMP:root,TMP:root,TMPDIR:root,XDG_CACHE_HOME:root,XDG_CONFIG_HOME:root,
  HTTP_PROXY:proxy,HTTPS_PROXY:proxy,ALL_PROXY:proxy,CODEX_SANDBOX_NETWORK_DISABLED:'1',DO_NOT_TRACK:'1'}
}

function configuration(command){
 const isolation=[
  'check_for_update_on_startup = false','web_search = "disabled"',
  'cli_auth_credentials_store = "file"','mcp_oauth_credentials_store = "file"',
  'model_provider = "offline-qa"','[model_providers.offline-qa]',
  'name = "Offline QA"','base_url = "http://127.0.0.1:1/v1"','wire_api = "responses"',
  '[analytics]','enabled = false','[features]','apps = false','plugins = false',
  'remote_plugin = false','api_key_model_discovery = false','shell_snapshot = false',
  'system_proxy_fallback = false'
 ].join('\n')
 return isolation+'\n\n'+command+'\n'
}

function client(root,command,cwd){
 const [file,...args]=command
 const proc=spawn(file,[...args,'app-server','--stdio'],{
  env:environment(root),cwd,windowsHide:true,shell:false,stdio:['pipe','pipe','pipe']
 })
 const lines=createInterface({input:proc.stdout,crlfDelay:Infinity})
 let id=0,diagnostic='',pending,ended=false
 const exited=new Promise(resolve=>proc.once('close',(code,signal)=>{
  ended=true
  pending?.reject(Error('Codex app-server 已退出 '+(signal??code)+' '+diagnostic))
  resolve()
 }))
 const fail=e=>pending?.reject(e)
 proc.on('error',fail)
 proc.stdin.on('error',fail)
 proc.stderr.setEncoding('utf8')
 proc.stderr.on('data',chunk=>{diagnostic=(diagnostic+chunk).slice(-512)})
 const send=message=>proc.stdin.write(JSON.stringify(message)+'\n')
 lines.on('line',line=>{
  let msg
  try{msg=JSON.parse(line)}catch{fail(Error('Codex app-server 返回的消息不是 JSON'));return}
  if(msg.id===undefined)return
  if(msg.method){
   // No approval or reverse request is granted by the QA client.
   send({id:msg.id,error:{code:-32601,message:'Unsupported QA client method'}})
   return
  }
  if(!pending||msg.id!==pending.id)return
  if(msg.error)pending.reject(Error(pending.method+' · '+msg.error.message))
  else pending.resolve(msg.result)
 })
 async function ask(method,params){
  if(ended)throw Error('Codex app-server 已停止')
  if(pending)throw Error('验收调用必须串行')
  let timer
  try{
   return await new Promise((resolve,reject)=>{
    pending={method,id:++id,resolve,reject}
    timer=setTimeout(()=>reject(Error(method+' 等待 Codex 超时 '+diagnostic)),35000)
    send({id,method,params})
   })
  }finally{clearTimeout(timer);pending=undefined}
 }
 async function close(){
  if(!ended)proc.stdin.end()
  const timer=setTimeout(()=>proc.kill(),4000)
  try{await exited}finally{clearTimeout(timer);lines.close()}
 }
 return {ask,close,initialized:()=>send({method:'initialized'})}
}

async function openThread(c,root){
 const opened=await c.ask('thread/start',{cwd:root,ephemeral:true,approvalPolicy:'never',sandbox:'read-only'})
 const threadId=opened?.thread?.id
 assert.ok(threadId,'Codex 未创建临时只读会话')
 return threadId
}
async function checkServer(c,threadId){
 async function read(tool,args={}){
  const r=await c.ask('mcpServer/tool/call',{threadId,server,tool,arguments:args})
  const text=r.content?.find(block=>block.type==='text')?.text
  if(r.isError)throw Error(tool+' · '+String(text).slice(0,300))
  return {...(r.structuredContent??JSON.parse(text)),image:r.content?.find(b=>b.type==='image')}
 }
 const status=await read('studio_status'),map=await read('read_map')
 assert.equal(status.revision,map.revision)
 assert.equal(status.objects,0)
 const {planId,valid}=await read('validate_design',{revision:status.revision,operations:[{
  type:'road.add',points:[[0,64,0],[24,64,0]],width:7
 }]})
 assert(valid&&planId)
 const {applied,ids}=await read('apply_design',{revision:status.revision,planId})
 assert(applied)
 const road=await read('inspect_road',{id:ids[0]})
 assert.equal(road.peakSlope,0)
 const frame=await read('capture_view',{x:12,z:0,size:32})
 assert.equal(frame.image?.mimeType,'image/png')
}

async function main(){
 const program=path.resolve(__dirname,'../mcp/stdio.cjs')
 const command=cli()
 const base=await fs.realpath(os.tmpdir())
 const root=await fs.mkdtemp(path.join(base,'map-studio-codex-'))
 const before=await fs.lstat(root)
 try{
  const workspace=path.join(root,'work')
  await fs.mkdir(workspace)
  const settings=['[mcp_servers.mcarcher]','command = '+JSON.stringify(process.execPath),
    'args = '+JSON.stringify([program,'--workspace',workspace])].join('\n')
  await fs.writeFile(path.join(root,'config.toml'),configuration(settings),{flag:'wx',mode:0o600})
  const c=client(root,command,workspace)
  try{
   const hello=await c.ask('initialize',{clientInfo:{name:'mcarcherqa',version:require('../package.json').version},capabilities:{experimentalApi:true}})
   assert.equal(await fs.realpath(hello.codexHome),root,'Codex 未采用隔离目录')
   c.initialized()
   const threadId=await openThread(c,workspace)
   const list=await c.ask('mcpServerStatus/list',{serverName:server,detail:'full',threadId})
   const item=list.data.find(row=>row.name===server)
   if(!item)throw Error('Codex 未发现 mcarcher 服务器')
   if(item.toolsError)throw Error('Codex 工具发现失败 · '+item.toolsError)
   const names=Object.values(item.tools).map(t=>t.name).sort()
   assert.deepEqual(names,expected,'Codex 发现的地图工具集与预期不一致')
   const version=hello.userAgent.match(/^[^/]+\/([^ ]+)/)?.[1]||'unknown'
   await checkServer(c,threadId)
   console.log('Codex',version,'discovered',names.length,'tools. Validated, applied and inspected a road. PNG received.')
  }finally{await c.close()}
 }finally{
  // Only delete the exact temporary directory allocated above. The caller's
  // profile, existing directories and their contents are never removed.
  const after=await fs.lstat(root)
  if(path.dirname(root)!==base||!/^map-studio-codex-[a-zA-Z0-9]{6}$/.test(path.basename(root))||
     !after.isDirectory()||after.isSymbolicLink()||await fs.realpath(root)!==root||
     before.ino!==after.ino||before.dev!==after.dev)throw Error('临时目录已更换，已停止清理。')
  await fs.rm(root,{recursive:true,maxRetries:5,retryDelay:100})
 }
}
main().catch(e=>{console.error(e.message);process.exitCode=1})
