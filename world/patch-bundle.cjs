'use strict'
const fs=require('node:fs/promises')
const path=require('node:path')
const MiB=1024*1024
const exists=file=>fs.lstat(file).catch(e=>{if(e.code!=='ENOENT')throw e})
async function same(file,stat){
 const now=await fs.lstat(file,{bigint:true}).catch(()=>null)
 return !!now&&now.ino===stat.ino&&now.dev===stat.dev&&!now.isSymbolicLink()
}

/** Only a new folder is published. Never overwrite an existing packet or
 * clean up someone else's files, even after cancellation or a failed sync. */
async function publishBundle(target,{parts,instructions},signal){
 signal?.throwIfAborted()
 if(!path.isAbsolute(target)||!path.basename(target)||/[\\/:*?"<>|\x00-\x1f]|[. ]$/.test(path.basename(target)))throw Error('请指定一个新的分包文件夹')
 const root=await fs.realpath(path.dirname(target)),dst=path.join(root,path.basename(target))
 for(let current=root;;current=path.dirname(current)){
  for(const marker of ['level.dat','level.dat_old','session.lock'])
   if(await exists(path.join(current,marker)))throw Error('不能在现有 Minecraft 存档内写入施工包')
  if(path.dirname(current)===current)break
 }
 if(await exists(dst))throw Error('施工包目录已存在，请选择新位置')
 if(!Array.isArray(parts)||!parts.length||typeof instructions!=='string'||!instructions||Buffer.byteLength(instructions)>8*MiB)
  throw Error('施工分包缺少清单或顺序说明')
 const entries=parts.map(({name,text},i)=>{
  if(name!=='mcarcher-'+String(i+1).padStart(3,'0')+'.json'||typeof text!=='string'||!text||Buffer.byteLength(text)>64*MiB)
   throw Error('施工包编号、内容或文件大小无效')
  return {name,text}
 })
 entries.push({name:'施工与回退顺序.txt',text:'\ufeff'+instructions})
 const space=await fs.statfs(root)
 if(space.bavail*space.bsize<entries.reduce((n,p)=>n+Buffer.byteLength(p.text),0)+64*MiB)throw Error('目标磁盘空间不足')
 signal?.throwIfAborted()
 const dir=await fs.mkdtemp(path.join(root,'.mcarcher-')),created=[]
 const owner=await fs.lstat(dir,{bigint:true})
 if(!owner.isDirectory()||owner.isSymbolicLink())throw Error('分包临时目录已改变')
 try{
  for(const {name,text} of entries){
   signal?.throwIfAborted()
   if(!await same(dir,owner))throw Error('分包临时目录已改变')
   const file=path.join(dir,name)
   const f=await fs.open(file,'wx',0o600)
   try{
    created.push([file,await f.stat({bigint:true})])
    await f.writeFile(text,{signal});await f.sync()
   }finally{await f.close()}
  }
  if(!await same(dir,owner)||await exists(dst))throw Error('输出位置已变化，请重新预检')
  signal?.throwIfAborted()
  await fs.rename(dir,dst)
  return dst
 }catch(e){
  if(await same(dir,owner)){
   for(const [file,stat] of created.reverse())if(await same(file,stat))await fs.unlink(file).catch(()=>{})
   if(await same(dir,owner))await fs.rmdir(dir).catch(()=>{})
  }
  throw e
 }
}
module.exports={publishBundle}
