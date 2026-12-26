'use strict'
const {app,ipcMain,clipboard}=require('electron')
const path=require('node:path')
const {randomUUID}=require('node:crypto')
const {startBridge}=require('../mcp/pipe.cjs')
const {tools}=require('../mcp/editor-tools.cjs')
const {check}=require('../mcp/protocol.cjs')
const shelf=new Map(tools.map(t=>[t.name,t.inputSchema]))

const {connectionSettings}=require('../mcp/config.cjs')
function settings(){
 return connectionSettings(path.resolve(__dirname,'../mcp/editor.cjs'),app.getPath('userData'))
}
function editorBridge(getWindow){
 const pending=new Map()
 let current,serial=Promise.resolve()
 function stop(){
  const before=current
  current=undefined
  for(const job of [...pending.values()])job.reject(Error('工程已关闭共享'))
  const closing=serial.then(async()=>{if(before?.bridge)await before.bridge.close()})
  serial=closing.catch(()=>{})
  return closing
 }
 ipcMain.on('agent:response',(event,{id,data,error}={})=>{
  if(event.sender!==getWindow()?.webContents)return
  const job=pending.get(id)
  if(!job)return
  if(error)job.reject(Error(String(error).slice(0,500)));else job.resolve(data)
 })
 function request(win,session,name,args,signal){
  return new Promise((resolve,reject)=>{
   const id=randomUUID()
   const cancel=()=>{
    if(!pending.has(id))return
    done(Error('工具调用已取消或超时'))
    if(!win.isDestroyed()&&!win.webContents.isDestroyed())win.webContents.send('agent:cancel',{id})
   }
   const timer=setTimeout(cancel,26000)
   function done(err,data){
    signal.removeEventListener('abort',cancel)
    clearTimeout(timer);pending.delete(id)
    if(err)reject(err);else resolve(data)
   }
   pending.set(id,{resolve:data=>done(null,data),reject:err=>done(err)})
   signal.addEventListener('abort',cancel,{once:true})
   try{win.webContents.send('agent:call',{id,session:session.id,name,args})}catch{cancel()}
  })
 }
 async function call(session,name,args,signal){
  const win=getWindow()
  if(!win||win.isDestroyed()||current!==session||signal.aborted)throw Error('本次工程连接已关闭')
  const schema=shelf.get(name)
  if(!schema)throw Error('未知的地图工具')
  if(pending.size>=5)throw Error('当前请求过多，请稍后重试')
  check(args,schema)
  if(name==='capture_view'&&!session.images)throw Error('尚未授权共享地图画面，可改用 read_surface 或 read_map')
  const response=await request(win,session,name,args,signal)
  if(current!==session||signal.aborted)throw Error('工程连接已切换')
  if(name!=='capture_view')return response
  const {rect,...info}=response||{}
  const [w,h]=win.getContentSize()
  if(!rect||![rect.x,rect.y,rect.width,rect.height].every(Number.isInteger)||rect.x<0||rect.y<0||rect.width<1||rect.height<1||
     rect.x+rect.width>w||rect.y+rect.height>h)throw Error('画布正在调整大小，请稍后再试')
  const image=await win.webContents.capturePage(rect)
  if(current!==session||signal.aborted||image.isEmpty())throw Error('当前地图不可用')
  const size=image.getSize()
  const k=Math.min(1,1280/size.width,960/size.height)
  const png=k<1?image.resize({width:Math.round(k*size.width),height:Math.round(k*size.height),quality:'good'}):image
  // Reconfirm the same visible canvas after asynchronous capture, so opening
  // a file chooser, an AI form or a different project invalidates the frame.
  const after=await request(win,session,name,args,signal)
  if(current!==session||after.revision!==info.revision||JSON.stringify(after.view)!==JSON.stringify(info.view)||JSON.stringify(after.rect)!==JSON.stringify(rect))throw Error('视图已变化，请重试')
  return {...info,...png.getSize(),imageBase64:png.toPNG().toString('base64')}
 }
 async function start({images}={}){
  if(current)throw Error('工程已开启本机连接')
  const session=current={id:randomUUID(),images:images===true}
  const next=serial.then(async()=>{
   if(current!==session)throw Error('已取消连接')
   try{
    session.bridge=await startBridge(app.getPath('userData'),(name,args,signal)=>call(session,name,args,signal))
    if(current!==session)throw Error('已取消连接')
    return {session:session.id,images:session.images}
   }catch(e){
    if(current===session)current=undefined
    throw e
   }
  })
  serial=next.catch(()=>{})
  return next
 }
 return {stop,api:{
  agentInfo:settings,
  agentCopy({type}){
   const options=settings()
   if(!['command','config','json'].includes(type)||!options[type])throw Error('配置已变化，请重新打开连接面板')
   clipboard.writeText(options[type])
  },
  agentStart:start,agentStop:stop
 }}
}
module.exports={editorBridge}
