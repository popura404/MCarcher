import fs from 'node:fs/promises'
import path from 'node:path'
import {randomUUID,createHash} from 'node:crypto'
import {gzipSync,gunzipSync} from 'node:zlib'
import {serialize,parseProject,initialView,type Project,type View} from '../src/model'
import {parts,workspaceLink} from './project-path.cjs'

const MAX=256*1024*1024
const digest=(data:Buffer)=>createHash('sha256').update(data).digest('hex')
const exists=async(file:string)=>fs.lstat(file).catch(e=>{if(e.code!=='ENOENT')throw e})
export type SavedFile={relative:string,version:string,view?:View}
export function workspace(root:string){
 async function outsideWorld(dir:string){
  if(await exists(path.join(dir,'level.dat'))||await exists(path.join(dir,'session.lock')))
   throw Error('Cannot write inside a Minecraft world')
 }
 async function resolve(relative:string,mode:'input'|'new'|'update'|'parent'){
  const pieces=parts(relative)
  let file=root
  for(const [i,part] of pieces.entries()){
   if(mode!=='input')await outsideWorld(file)
   file=path.join(file,part)
   const last=i===pieces.length-1
   let stat=await exists(file)
   if(stat?.isSymbolicLink())throw Error('Symlinks and junctions are not allowed')
   if(last&&mode==='new'){
    if(stat)throw Error('Destination exists. Choose a new output path.')
    return file
   }
   if(!stat&&!last&&mode==='new'){
    await fs.mkdir(file)
    stat=await fs.lstat(file)
   }
   if(!stat||((!last||mode==='parent')&&!stat.isDirectory())||(!stat.isDirectory()&&!stat.isFile()))
    throw Error('Missing or unsupported workspace path: '+relative)
   if(mode==='update'&&last&&(!stat.isFile()||stat.nlink!==1))throw Error('Cannot update a linked or nonregular file')
  }
  return file
 }
 const input=(relative:string)=>resolve(relative,'input')
 const output=(relative:string)=>resolve(relative,'new')
 async function outputParent(relative?:string){
  const dir=relative===undefined?root:await resolve(relative,'parent')
  await outsideWorld(dir)
  return dir
 }
 async function bytes(file:string){
  const stat=await fs.stat(file)
  if(!stat.isFile()||stat.size>MAX)throw Error('Expected a regular .mcs file up to 256 MiB')
  return fs.readFile(file)
 }
 async function load(relative:string){
  if(!/\.mcs$/i.test(relative))throw Error('Expected a .mcs project')
  const data=await bytes(await input(relative))
  const json=data[0]===31&&data[1]===139?gunzipSync(data,{maxOutputLength:MAX}):data
  const {view,...project}=parseProject(json.toString('utf8'))
  if(project.world)project.world.path=workspaceLink(root,project.world.path)
  if(project.catalog)delete project.catalog.sources
  return {project,view,file:{relative,version:digest(data),view}}
 }
 async function save(project:Project,relative:string,prior:SavedFile|undefined,signal:AbortSignal){
  if(!relative||!/\.mcs$/i.test(relative))throw Error('Choose a relative .mcs path')
  const update=prior?.relative===relative
  const target=await resolve(relative,update?'update':'new')
  // The desktop needs to locate the workspace from a selected .mcs.
  // Keep machine-specific paths out of saved projects.
  const snapshot=project.world?{...project,world:{...project.world,projectFolder:parts(relative).slice(0,-1).join('/')}}:project
  // An offline edit must not move the desktop camera back to the origin.
  const view=prior?.view??{...initialView(),y:project.ground}
  const text=serialize(snapshot,view)
  if(Buffer.byteLength(text)>MAX)throw Error('Project exceeds 256 MiB')
  const data=gzipSync(text,{level:3})
  if(data.byteLength>MAX)throw Error('Project exceeds 256 MiB')
  const tmp=path.join(path.dirname(target),'.mcarcher-'+randomUUID()+'.tmp')
  signal.throwIfAborted()
  const handle=await fs.open(tmp,'wx',0o600)
  try{
   try{await handle.writeFile(data);await handle.sync()}finally{await handle.close()}
   if(update){
    // Serialize cooperating writers and detect changes made by another session.
    const lock=target+'.mcarcher-lock'
    const claim=await fs.open(lock,'wx',0o600).catch(e=>{
     if(e.code==='EEXIST')throw Error('Project locked. Save to a new path or check the PID in '+relative+'.mcarcher-lock before removing an abandoned lock.')
     throw e
    })
    try{
     await claim.writeFile(JSON.stringify({pid:process.pid,started:new Date().toISOString()}))
     if(digest(await bytes(await resolve(relative,'update')))!==prior.version)
      throw Error('Project changed on disk. Save to a new path or reopen it.')
     signal.throwIfAborted()
     await fs.rename(tmp,target)
    }finally{await claim.close();await fs.unlink(lock)}
   }else{
    signal.throwIfAborted()
    // Publish the complete file without ever replacing an existing name.
    try{await fs.link(tmp,target)}
    catch(error){
     if(!['EPERM','EACCES','ENOSYS','ENOTSUP','EOPNOTSUPP'].includes((error as NodeJS.ErrnoException).code??''))throw error
     // Some workspaces forbid hard links. Copy exclusively in that case.
     await fs.copyFile(tmp,target,fs.constants.COPYFILE_EXCL)
    }
   }
  }finally{await fs.unlink(tmp).catch(e=>{if(e.code!=='ENOENT')throw e})}
  return {file:{relative,version:digest(data),view},bytes:data.length}
 }
 return {input,output,outputParent,load,save}
}
