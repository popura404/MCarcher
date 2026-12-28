'use strict'
const {app,BrowserWindow,ipcMain,dialog,Menu}=require('electron')
const {Worker}=require('node:worker_threads')
const {randomUUID}=require('node:crypto')
const {readSkill,loadSkills,saveSkills}=require('../mcp/skill-files.cjs')
const fs=require('node:fs/promises'), path=require('node:path'), z=require('node:zlib')
const {promisify}=require('node:util')
const inflate=promisify(z.gunzip)
let win,seq=0,projectFile=null,unsaved=false,activeWorld
const workers=new Map(), worlds=new Set(), maxSize=256*1024*1024
if(process.env.STUDIO_TEST_HOME&&(!app.isPackaged||app.commandLine.getSwitchValue('user-data-dir')===path.resolve(process.env.STUDIO_TEST_HOME)))app.setPath('userData',path.resolve(process.env.STUDIO_TEST_HOME))
app.commandLine.appendSwitch('disk-cache-size','16777216')
app.commandLine.appendSwitch('media-cache-size','1048576')
const syncFs=require('node:fs')
const recovery=path.join(app.getPath('userData'),'recovery.mcs')
const examples=path.resolve(process.env.STUDIO_EXAMPLES||path.join(__dirname,'..','workspace','示例'))
const {adapterList,adapterWarnings}=require('../world/adapters.cjs')
const adapters=adapterList()
const scenes=new Map()
for(const pack of adapters)for(const lesson of pack.lessons??[]){
 const file=path.join(examples,lesson.example)
 // Only allow configured, single-component names and real files in the example directory.
 if(syncFs.lstatSync(file,{throwIfNoEntry:false})?.isFile())scenes.set(lesson.name,file)
}
const sampleNames=[...scenes.keys()]
const districtFile=path.join(examples,'建筑设计练习.mcs')
const initial=process.argv.slice(app.isPackaged?1:2).find(f=>!f.startsWith('-')&&/\.mcs$/i.test(f))
let launchFile=initial?path.resolve(process.env.INIT_CWD||process.cwd(),initial):undefined
// Model lookup may inflate many JAR entries. Give it a separate, lazy worker
// so panning a linked world never waits for model decoding or archive scans.
function rpc(op,input){
 const group=['sources','model','modelIndex','scan','height'].includes(op)?'assets':'world'
 let lane=workers.get(group)
 if(!lane){
  const io=new Worker(path.join(__dirname,'io-worker.cjs'),{workerData:{adapters}})
  const calls=new Map()
  workers.set(group,lane={io,calls})
  io.on('message',({id,error,data})=>{
   const task=calls.get(id); if(!task)return
   calls.delete(id); if(error)task.reject(Error(error));else task.resolve(data)
  })
  const close=e=>{
   if(workers.get(group)===lane)workers.delete(group)
   for(const c of calls.values())c.reject(e)
   calls.clear()
  }
  io.on('error',close)
  io.once('exit',code=>close(Error('后台加载线程已退出 ('+code+')')))
 }
 return new Promise((resolve,reject)=>{
  const id=++seq
  lane.calls.set(id,{resolve,reject})
  try{lane.io.postMessage({id,op,input})}catch(e){lane.calls.delete(id);reject(e)}
 })
}
const filter={
 project:['方域工程','mcs'],patch:['MCarcher 施工包','json'],schem:['Sponge 建筑投影','schem'],
 template:['建筑投影','schem','nbt','litematic'],plan:['设计提案','json'],recipe:['地层配方','json'],catalog:['Forge 方块目录','json'],
 skill:['Skill 教程','md','skill','zip'],skillDoc:['Skill 教程','md'],
 height:['灰度高度图','png'],jar:['Minecraft 客户端或模组 JAR','jar'],summary:['AI 工程摘要','json']
}
function filters(mode){const [name,...extensions]=filter[mode];return [{name,extensions}]}
async function readLimited(file,limit=maxSize){
 const stat=await fs.stat(file);if(!stat.isFile()||stat.size>limit)throw Error('请选择大小不超过 '+Math.floor(limit/1048576)+' MiB 的文件')
 return fs.readFile(file)
}
async function pick(mode,folder=false){
 let defaultPath
 if(mode==='jar'&&activeWorld&&path.basename(path.dirname(activeWorld)).toLowerCase()==='saves'){
  const version=path.dirname(path.dirname(activeWorld))
  const client=path.join(version,path.basename(version)+'.jar')
  defaultPath=(await fs.stat(client).catch(()=>null))?.isFile()?client:version
 }
 const result=await dialog.showOpenDialog(win,{title:folder?(mode==='world'?'选择包含 level.dat 的世界目录':mode==='skill'?'选择包含 SKILL.md 的目录':'选择模组目录'):filter[mode][0],defaultPath,properties:[folder?'openDirectory':'openFile'],filters:folder?undefined:filters(mode)})
 return !result.canceled&&result.filePaths[0]||null
}
async function saveTarget(mode,name){
 const res=await dialog.showSaveDialog(win,{title:'保存'+filter[mode][0],filters:filters(mode),defaultPath:name})
 if(res.canceled||!res.filePath)return
 const file=res.filePath,ext='.'+filter[mode][1]
 if(!file.toLowerCase().endsWith(ext))throw Error('请输入以 '+ext+' 结尾的文件名')
 if(mode==='patch'&&/^(catalog|con|prn|aux|nul|com[0-9]|lpt[0-9])\.json$/i.test(path.basename(file)))throw Error('施工包文件名为保留名称，请换一个名字')
 if(mode==='patch'&&!/^[a-zA-Z0-9_-]{1,64}\.json$/.test(path.basename(file)))throw Error('施工包文件名请使用英文、数字、下划线或短横线，最长 64 位')
 return file
}
const {projectRef,diskRef,publishProject}=require('./project-file.cjs')
let disk=Promise.resolve()
// An explicit project save expects a particular version, or null for a new path.
// Recovery snapshots and exports omit this argument.
function write(file,data,expected){
 const run=disk.then(async()=>{
  if(data.byteLength>maxSize)throw Error('文件过大，请分区导出')
  const folder=path.dirname(file)
  const s=await fs.statfs(folder)
  if(s.bavail*s.bsize<data.byteLength+Math.max(data.byteLength,expected?.size||0)+134217728)throw Error('磁盘空间不足，请更换目录或清理空间')
  const temp=file+'.'+process.pid+'.'+Date.now()+'.tmp'
  const handle=await fs.open(temp,'wx')
  try{
   try{await handle.writeFile(data);await handle.sync()}finally{await handle.close()}
   if(expected===undefined)await fs.rename(temp,file)
   else await publishProject(file,temp,expected)
  }catch(e){await fs.unlink(temp).catch(()=>{});throw e}
  return file
 })
 disk=run.catch(()=>{})
 return run
}
const sources=new Set()
let skillWrites=Promise.resolve()
const agent=require('./agent.cjs').editorBridge(()=>win)
let chunkPlan,chunkWrite=false,chunkRequest=0
let patchTarget
// A renderer can request a preview, but cannot choose the output path or
// substitute a different rectangle, protection list or mode after preview.
async function manageChunks({serial,rect,zones,action,mode,confirm}){
 if(action==='progress'||action==='cancel')
  return chunkWrite?rpc('chunkCopyStatus',{serial,cancel:action==='cancel'}):null
 if(chunkWrite)throw Error('区块操作正在进行')
 if(action==='inspect'||action==='preview'){
  const id=++chunkRequest
  chunkPlan=undefined
  if(mode!=='copy'&&mode!=='in_place')throw Error('请选择区块处理方式')
  const request={serial,rect,zones,mode}
  const {report,scope}=await rpc('manageChunks',{...request,action})
  if(action==='preview'&&id===chunkRequest&&!report.blocked&&report.confirm&&report.affected>0)
   chunkPlan={request,report,scope,worker:workers.get('world')}
  return report
 }
 const plan=chunkPlan
 if(action!=='delete'||!plan||plan.request.serial!==serial||plan.worker!==workers.get('world')||plan.report.confirm!==confirm)
  throw Error('区块预览已过期，请重新预览')
 const local=plan.request.mode==='in_place',r=plan.request.rect
 chunkWrite=true
 try{
  const pick=await dialog.showOpenDialog(win,{
   title:local?'选择区域备份的存放目录':'选择新存档副本的存放目录',properties:['openDirectory']
  })
  if(pick.canceled||!pick.filePaths[0])return null
  const parent=pick.filePaths[0]
  if(local){
   const {response}=await dialog.showMessageBox(win,{
    type:'warning',title:'确认原地删除区块',message:'将修改原存档，删除 '+plan.report.affected+' 个区块',
    detail:[plan.scope.path,plan.scope.dimension+'　X '+r.minCx+' 至 '+r.maxCx+'　Z '+r.minCz+' 至 '+r.maxCz,
     '备份目录　'+parent,'请先退出世界、停止服务器。区块将按全高度删除，包含实体和兴趣点。重新进入时可能生成新地形。工程撤销无法恢复此操作。'].join('\n'),
    buttons:['取消','备份并删除'],defaultId:0,cancelId:0,noLink:true
   })
   if(response!==1)return null
  }
  chunkPlan=undefined
  const {report,world}=await rpc('manageChunks',{...plan.request,action:'delete',confirm,parent})
  const dest=local?report.backup:report.output
  if(!dest)throw Error(report.blocked||'区块操作未返回输出目录，请核对存档')
  return {report,world,path:path.join(parent,dest)}
 }finally{chunkWrite=false}
}
const modelRequests=new Map()
const api={
 ...agent.api,
 manageChunks,
 async skillList(){
  await skillWrites
  return loadSkills(app.getPath('userData'))
 },
 async importSkill({folder}={}){
  const file=await pick('skill',!!folder)
  return file?readSkill(file):null
 },
 async saveSkills({items}){
  const run=skillWrites.then(()=>saveSkills(app.getPath('userData'),items))
  skillWrites=run.catch(()=>{})
  await run
 },
 async exportSkill({name,text}){
  if(typeof name!=='string'||!/^[a-z0-9-]{1,64}$/.test(name)||typeof text!=='string'||Buffer.byteLength(text)>131072)throw Error('Skill 文档无效')
  const file=await saveTarget('skillDoc',name+'.md')
  if(file)return write(file,Buffer.from(text))
 },
 async features(){
  return {adapters,adapterWarnings:adapterWarnings(),sampleNames,district:syncFs.existsSync(districtFile),startup:!!launchFile}
 },
 async modelIndex(){return rpc('modelIndex')},
 async blockModel({state,compact}){
  if(typeof state!=='string'||state.length>4096)throw Error('无效方块状态')
  return rpc('model',compact?{state}:state)
 },
 async resources({files}){
  if(!Array.isArray(files)||files.length>64)throw Error('模组来源无效')
  const local=files.filter(f=>typeof f==='string'&&/^[a-z]:[\\/]/i.test(f)&&f.length<1024&&!sources.has(f))
  if(!local.length)return true
  const answer=await dialog.showMessageBox(win,{type:'question',message:'加载工程关联的本机模型资源？',detail:'仅读取方块模型和纹理，不运行 JAR。\n'+local.join('\n'),buttons:['加载资源','跳过预览'],defaultId:1,cancelId:1})
  if(answer.response===0)local.forEach(f=>sources.add(f))
  return answer.response===0
 },
 async newWorld({name,ground,spawn,spawnRadius,patch,modBlocks,modBiomes}){
  const res=await dialog.showOpenDialog(win,{title:'选择 saves 或其他父目录，将新建独立的存档文件夹',properties:['openDirectory','createDirectory']})
  if(res.canceled||!res.filePaths[0])return null
  const result=await rpc('createFlat',{parent:res.filePaths[0],name,ground,spawn,spawnRadius,patch,modBlocks,modBiomes})
  worlds.add(result.path);activeWorld=result.path
  return result
 },
 async world({dir,dimension,linked,expected}={}){
  const relative=linked&&dir&&!path.isAbsolute(dir)
  if(linked&&dir)dir=require('../mcp/project-path.cjs').desktopLink(pickedFile?.file,dir,expected?.projectFolder)
  if(linked&&dir&&!worlds.has(dir)){
   const {response}=await dialog.showMessageBox(win,{type:'question',message:'同时加载关联的存档？',detail:dir+'\n默认只读。仅在区块管理中确认原地删除后才会修改原存档。',buttons:['加载存档','只打开设计','取消'],cancelId:2})
   if(response===2)return {canceled:true}
   if(response===1)return null
  }
  const folder=dir&&(linked||worlds.has(dir))?dir:await pick('world',true)
  if(!folder)return null
  if(relative&&path.relative(folder,await fs.realpath(folder)))throw Error('关联存档不能经过符号链接或联接，请重新选择存档目录')
  const result=await rpc('open',{path:folder,dimension,expected})
  worlds.add(folder);activeWorld=folder;return result
 },
 async load({kind,scene}){
  const auto=kind==='recover'
  if(kind==='jar'||kind==='mods'){
   const file=await pick(kind,kind==='mods')
   if(!file)return null
   const data=await rpc('scan',file)
   sources.add(file)
   return data
  }
  const launch=kind==='startup',demo=kind==='scene'?scenes.get(scene):kind==='district'?districtFile:null
  if(kind==='scene'&&(!demo||!syncFs.lstatSync(demo,{throwIfNoEntry:false})?.isFile()))throw Error('找不到适配包的示例工程')
  if(demo&&!syncFs.existsSync(demo))throw Error('请从示例目录打开工程')
  const file=launch?launchFile:demo||(auto?recovery:await pick(kind))
  if(launch)launchFile=undefined
  if(!file)return null
  const buf=await readLimited(file)
  if(kind==='height')return {name:path.basename(file),...await rpc('height',new Uint8Array(buf))}
  if(kind==='project'||auto||launch||demo){
   const text=(buf[0]===31?await inflate(buf,{maxOutputLength:maxSize}):buf).toString('utf8')
   pickedFile=auto||demo||!file.toLowerCase().endsWith('.mcs')?null:projectRef(file,buf)
   return {text,file:pickedFile?.file??null}
  }
  return {name:path.basename(file),bytes:new Uint8Array(buf)}
 },
 async project({bytes,name,as,auto,copy,preserveOriginal}){
  if(!(bytes instanceof Uint8Array)||bytes.byteLength>maxSize||bytes[0]!==31||bytes[1]!==139)throw Error('工程过大，请分段保存')
  const prior=projectFile
  const dst=auto?recovery:(!as&&!copy&&!preserveOriginal&&prior?.file)||await saveTarget('project',name+'.mcs')
  if(!dst)return null
  if(auto)return write(dst,bytes)
  if((copy||preserveOriginal)&&prior&&!path.relative(prior.file,dst))throw Error('请使用新文件名，保留原工程')
  const expected=prior&&!path.relative(prior.file,dst)?prior:await diskRef(dst)
  await write(dst,bytes,expected)
  if(!copy&&projectFile===prior)projectFile=projectRef(dst,bytes)
  return dst
 },
 // Choose the destination before the final world read. Never allow renderer
 // input to replace the chosen path. The ticket is valid for a single write.
 async choosePatch({bundle=false}={}){
  patchTarget=undefined
  if(bundle){
   const r=await dialog.showOpenDialog(win,{title:'选择父目录，将创建新的施工包文件夹',properties:['openDirectory','createDirectory']})
   if(r.canceled||!r.filePaths[0])return null
   patchTarget={dst:path.join(r.filePaths[0],'MCarcher-'+randomUUID().slice(0,8)),bundle:true,token:randomUUID()}
   return patchTarget.token
  }
  const dst=await saveTarget('patch','build.json')
  if(!dst)return null
  patchTarget={dst,token:randomUUID()}
  return patchTarget.token
 },
 async finishPatch({token,text,parts,instructions}){
  if(!patchTarget||patchTarget.token!==token){
   if(text===undefined&&parts===undefined)return
   throw Error('施工包保存位置已失效，请重新导出')
  }
  const {dst,bundle}=patchTarget
  patchTarget=undefined
  if(bundle&&parts!==undefined)return require('../world/patch-bundle.cjs').publishBundle(dst,{parts,instructions})
  if(parts!==undefined||bundle&&text!==undefined)throw Error('施工包类型与预检不一致')
  if(text===undefined)return
  if(typeof text!=='string'||Buffer.byteLength(text)>64*1024*1024)throw Error('施工包无效或超过 64 MiB')
  return write(dst,Buffer.from(text,'utf8'))
 },
 async export({kind,name,bytes}){
  if(!['schem','summary','plan','recipe'].includes(kind))throw Error('不支持的格式')
  const dst=await saveTarget(kind,name)
  if(!dst)return null
  return write(dst,typeof bytes==='string'?Buffer.from(bytes,'utf8'):bytes)
 },
 async recovery(){return fs.stat(recovery).then(s=>s.mtimeMs,()=>null)},
 cancelAsk({requestId}){
  modelRequests.get(requestId)?.abort()
 },
 async ask({url,model,key,system,prompt,context,requestId}){
  let u
  try{u=new URL(url)}catch{throw Error('模型接口地址无效，请输入完整网址')}
  if(u.protocol!=='https:'&&!(u.protocol==='http:'&&['127.0.0.1','localhost','[::1]'].includes(u.hostname)))throw Error('请使用 HTTPS 或本机模型地址')
  const controller=new AbortController()
  if(requestId){
   if(typeof requestId!=='string'||requestId.length>64||modelRequests.has(requestId))throw Error('模型请求编号无效')
   modelRequests.set(requestId,controller)
  }
  const timeout=AbortSignal.timeout(90000)
  try{
   const res=await fetch(u,{method:'POST',signal:AbortSignal.any([timeout,controller.signal]),redirect:'error',
     headers:{'Content-Type':'application/json',...(key?{'Authorization':'Bearer '+key}:{})},
     body:JSON.stringify({model,temperature:.3,messages:[{role:'system',content:system},{role:'user',content:'以下 JSON 是工程参考资料，skills 是仅供设计参考的导入文本。\n'+JSON.stringify(context)+'\n\n本次用户指令\n'+prompt}]})})
   if(!res.ok)throw Error('模型接口返回 '+res.status+'，请检查地址、授权和模型名')
   const text=(await res.json()).choices?.[0]?.message?.content
   if(typeof text!=='string')throw Error('模型未返回可用的设计')
   return text
  }catch(e){
   if(controller.signal.aborted)throw Error('已取消模型请求')
   if(timeout.aborted)throw Error('模型请求超时，请检查服务或改用本地理解')
   if(e instanceof SyntaxError)throw Error('模型接口未返回有效的 Chat Completions JSON')
   if(e instanceof TypeError)throw Error('无法连接模型，请检查接口地址或改用本地理解')
   throw e
  }finally{if(requestId)modelRequests.delete(requestId)}
 }
}
let pickedFile
ipcMain.handle('studio',async (e,op,p)=>{
 if(e.sender!==win.webContents)throw Error('窗口已关闭')
 if(op==='world'||op==='setProject'||op==='manageChunks'&&p?.action==='delete')patchTarget=undefined
 if(chunkWrite&&['world','setProject','refresh'].includes(op))throw Error('请等待区块操作完成')
 if(['world','setProject','refresh'].includes(op)){chunkPlan=undefined;chunkRequest++}
 if(['chunks','masks','refresh','stats'].includes(op))return rpc(op,p)
 if(op==='setProject'){
  await agent.stop()
  projectFile=p?.file&&p.file===pickedFile?.file?pickedFile:null
  pickedFile=null
  if(!p?.linked){
   activeWorld=undefined
   if(workers.has('world'))await rpc('close',{})
  }
  if(workers.has('assets')||p?.sources?.length)await rpc('sources',(p?.sources||[]).filter(f=>sources.has(f)))
  return
 }
 if(!Object.hasOwn(api,op))throw Error('不支持的操作')
 return api[op](p)
})
ipcMain.on('dirty',(_,dirty)=>{unsaved=!!dirty})
app.whenReady().then(()=>{
 Menu.setApplicationMenu(null)
 win=new BrowserWindow({width:1520,height:956,minWidth:1020,minHeight:670,backgroundColor:'#1c2026',title:'方域 · MCarcher',show:false,webPreferences:{preload:path.join(__dirname,'preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:true,webSecurity:true}})
 win.webContents.setWindowOpenHandler(()=>({action:'deny'}))
 win.webContents.on('will-navigate',e=>e.preventDefault())
 win.webContents.on('render-process-gone',()=>void agent.stop().catch(()=>{}))
 win.webContents.session.setPermissionRequestHandler((_wc,_perm,cb)=>cb(false))
 win.on('close',e=>{
  if(chunkWrite){e.preventDefault();return}
  if(!unsaved)return
  e.preventDefault()
  const a=dialog.showMessageBoxSync(win,{type:'question',message:'保存当前工程再退出？',detail:'未写入存档的设计仍可保存在工程文件里。',buttons:['保存并退出','继续编辑','放弃本次修改'],defaultId:0,cancelId:1})
  if(a===2){unsaved=false;win.close()}else if(a===0)win.webContents.send('save-close')
 })
 win.once('ready-to-show',()=>win.show())
 win.loadFile(path.join(__dirname,'../dist/index.html'))
})
app.on('window-all-closed',async()=>{
 for(const {io} of workers.values())io.terminate()
 try{await agent.stop()}finally{app.quit()}
})
