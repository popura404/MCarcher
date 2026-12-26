import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import {gzipSync,gunzipSync} from 'node:zlib'
import {temporary,metadata} from '../world/test/fixtures.cjs'
import {desktopLink} from '../mcp/project-path.cjs'
import {bundle} from './bundle.mjs'

const {createSession,workspace,archiveDelta,archiveSnapshot,parseProject,serialize,initialView,fresh}=bundle(
 "export * from './mcp/session'; export * from './mcp/workspace'; export * from './src/archive'; export * from './src/model'")
const signal=new AbortController().signal
async function sample(t){
 const tmp=await temporary()
 t.after(()=>tmp.cleanup())
 const root=path.join(tmp.dir,'work'),world=path.join(root,'saves','小镇')
 await fs.mkdir(world,{recursive:true})
 await fs.writeFile(path.join(world,'level.dat'),metadata('小镇'))
 return {root,world,disk:workspace(root)}
}

test('a nested MCP project finds its world from the chosen file and survives desktop editing',async t=>{
 const {root,world,disk}=await sample(t)
 const project='设计/第一期/总图.mcs'
 const writer=await createSession({root,world:'saves/小镇'})
 try{
  const {revision}=await writer.call('studio_status',{},signal)
  await writer.call('save_project',{revision,path:project},signal)
 }finally{await writer.close()}
 const file=await disk.input(project)
 const {view,...data}=parseProject(gunzipSync(await fs.readFile(file)).toString())
 assert.equal(data.world.path,'saves/小镇')
 assert.equal(data.world.projectFolder,'设计/第一期')
 assert.equal(desktopLink(file,data.world.path,data.world.projectFolder),world)
 Object.assign(view,{x:120252,z:-83200,zoom:4.25,mode:'map',cut:81})
 data.name='第二期'
 const edited=archiveSnapshot(undefined,structuredClone(archiveDelta(undefined,data)))
 await fs.writeFile(file,gzipSync(serialize(edited,view)))
 const reader=await createSession({root,project})
 try{
  const state=await reader.call('studio_status',{},signal)
  assert.equal(state.project,'第二期')
  assert.equal(state.world.name,'小镇')
  await reader.call('save_project',{revision:state.revision,path:'另存.mcs'},signal)
  const copy=await disk.load('另存.mcs')
  assert.equal(copy.project.world.projectFolder,'')
  assert.deepEqual(copy.view,view)
 }finally{await reader.close()}
})

test('desktop absolute paths inside this workspace can reopen, while MCP inputs remain relative',async t=>{
 const {root,world,disk}=await sample(t)
 const draft={...fresh(),world:{path:world,name:'小镇',dimension:'minecraft:overworld',dataVersion:3465}}
 const project='旧工程.mcs',file=path.join(root,project)
 await fs.writeFile(file,serialize(draft,initialView()))
 assert.equal(desktopLink(null,world),world)
 const session=await createSession({root,project})
 try{
  const {revision}=await session.call('studio_status',{},signal)
  await session.call('save_project',{revision},signal)
  const saved=parseProject(gunzipSync(await fs.readFile(file)).toString())
  assert.equal(path.isAbsolute(saved.world.path),false)
  assert.equal(desktopLink(file,saved.world.path,saved.world.projectFolder),world)
 }finally{await session.close()}
 await assert.rejects(disk.input(world),/relative workspace path/)
 for(const dir of [root+'-other/saves',root+'/saves/../saves/小镇',root+'/.hidden',root+'/aux','../saves','//server/share']){
  draft.world.path=dir
  await fs.writeFile(file,serialize(draft,initialView()))
  await assert.rejects(createSession({root,project}),/relative workspace path/)
 }
 // Simulate a linked parent even on Windows hosts without link privileges.
 const lstat=fs.lstat
 t.mock.method(fs,'lstat',async (dir,...args)=>{
  const info=await lstat(dir,...args)
  if(dir===path.dirname(world))info.isSymbolicLink=()=>true
  return info
 })
 draft.world.path=world
 await fs.writeFile(file,serialize(draft,initialView()))
 await assert.rejects(createSession({root,project}),/Symlinks and junctions/)
})

test('relative links cannot use cwd, arbitrary ancestors, malformed metadata or path traversal',()=>{
 const file=path.resolve('plans','a.mcs')
 assert.equal(desktopLink(file,'Town'),path.join(path.dirname(file),'Town'))
 assert.throws(()=>desktopLink(null,'Town'))
 for(const dir of ['../Town','x/../Town','//host/save','.hidden/Town','x:drive'])assert.throws(()=>desktopLink(file,dir,'plans'))
 for(const folder of ['../plans','other','.',1,null])assert.throws(()=>desktopLink(file,'Town',folder))
})
