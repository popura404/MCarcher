'use strict'
const {createHash}=require('node:crypto')
const {createReadStream}=require('node:fs')
const fs=require('node:fs/promises')

// Hash the actual on-disk bytes, including the gzip header, just like mcp/workspace.ts.
function projectRef(file,data){
 return {file,size:data.byteLength,version:createHash('sha256').update(data).digest('hex')}
}
async function diskRef(file){
 const stat=await fs.lstat(file).catch(e=>{if(e.code!=='ENOENT')throw e})
 if(!stat)return null
 if(!stat.isFile()||stat.nlink!==1||stat.size>256*1024*1024)throw Error('无法覆盖链接、特殊文件或超大工程，请另存为')
 const hash=createHash('sha256')
 for await(const chunk of createReadStream(file))hash.update(chunk)
 return {file,size:stat.size,version:hash.digest('hex'),ino:stat.ino,mtimeMs:stat.mtimeMs,ctimeMs:stat.ctimeMs}
}
const changed=()=>Error('工程已被其他程序修改或移走。请另存为，或重新打开磁盘上的工程。')

// The caller owns the fully written temporary file and cleans it up on failure.
async function publishProject(file,temp,expected){
 const lock=file+'.mcarcher-lock'
 const claim=await fs.open(lock,'wx',0o600).catch(e=>{
  if(e.code==='EEXIST')throw Error('工程已被锁定，请稍后重试或另存为。锁文件 '+lock)
  throw e
 })
 try{
  await claim.writeFile(JSON.stringify({pid:process.pid,started:new Date().toISOString()}))
  if(!expected){
   // A concurrent first save from MCP publishes without a lock. Never replace it.
   try{await fs.link(temp,file)}
   catch(e){
    if(e.code==='EEXIST')throw changed()
    if(!['EPERM','EACCES','ENOSYS','ENOTSUP','EOPNOTSUPP'].includes(e.code))throw e
    await fs.copyFile(temp,file,fs.constants.COPYFILE_EXCL)
   }
   await fs.unlink(temp)
   return
  }
  const current=await diskRef(file)
  if(!current||current.version!==expected.version)throw changed()
  const backup=temp+'.bak'
  await fs.copyFile(file,backup,fs.constants.COPYFILE_EXCL)
  try{
   const after=await fs.lstat(file)
   if(['ino','ctimeMs','mtimeMs','size'].some(key=>after[key]!==current[key]))throw changed()
   await fs.rename(backup,file+'.bak')
  }catch(e){await fs.unlink(backup).catch(()=>{});throw e}
  await fs.rename(temp,file)
 }finally{await claim.close();await fs.unlink(lock)}
}

module.exports={projectRef,diskRef,publishProject}
