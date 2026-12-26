const {contextBridge,ipcRenderer}=require('electron')
contextBridge.exposeInMainWorld('studio',{
 call:(name,args)=>ipcRenderer.invoke('studio',name,args),
 listenAgent:(handler,cancel)=>{
  ipcRenderer.on('agent:cancel',(_e,{id})=>cancel(id))
  ipcRenderer.on('agent:call',async(_e,{id,session,name,args})=>{
  try{
   const data=await handler({id,session,name,args})
   ipcRenderer.send('agent:response',{id,data})
  }catch(e){
   const message=String(e?.message||e)
   ipcRenderer.send('agent:response',{id,error:/[a-z]:[\\/]|^Error invoking remote method/i.test(message)?'读取工程数据失败，请在编辑器中检查':message.slice(0,500)})
  }
  })
 },
 dirty:value=>ipcRenderer.send('dirty',value),
 closeAfterSave:fn=>ipcRenderer.on('save-close',()=>fn())
})
