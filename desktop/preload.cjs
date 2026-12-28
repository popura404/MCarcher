const {contextBridge,ipcRenderer,webUtils}=require('electron')
let onPack
document.addEventListener('dragover',event=>{
 if(document.getElementById('skillShelf')&&event.dataTransfer.types.includes('Files'))event.preventDefault()
})
document.addEventListener('drop',async event=>{
 if(!event.isTrusted||!document.getElementById('skillShelf'))return
 event.preventDefault()
 const files=event.dataTransfer.files
 if(files.length!==1)return onPack?.(null,'请一次拖入一个扩展包')
 const source=webUtils.getPathForFile(files[0])
 if(source)try{onPack?.(await ipcRenderer.invoke('dropped-pack',source))}
 catch(e){onPack?.(null,e.message)}
})
contextBridge.exposeInMainWorld('studio',{
 listenPack:handler=>{onPack=handler},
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
