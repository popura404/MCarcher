import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import {createRequire} from 'node:module'
import {gzipSync} from 'node:zlib'
import vm from 'node:vm'
import {temporary} from '../world/test/fixtures.cjs'
import {bundle} from '../tests/bundle.mjs'

const {workspace,fresh,serialize,initialView}=bundle("export * from './mcp/workspace'; export * from './src/model'")
const require=createRequire(import.meta.url)
const source=await fs.readFile(new URL('main.cjs',import.meta.url),'utf8')
const signal=new AbortController().signal
const encode=name=>gzipSync(serialize(fresh(name),initialView()))

// Exercise the real IPC handlers without opening a graphical session.
async function setup(t){
 const tmp=await temporary()
 t.after(()=>tmp.cleanup())
 const root=tmp.dir,file=path.join(root,'draft.mcs'),sender={}
 let call,saveTo
 const electron={
  app:{commandLine:{appendSwitch(){}},getPath:()=>root,on(){},whenReady:()=>({then(){}})},
  ipcMain:{handle(_name,fn){call=(op,args)=>fn({sender},op,args)},on(){}},
  dialog:{
   showOpenDialog:async()=>({filePaths:[file]}),
   showSaveDialog:async()=>({canceled:!saveTo,filePath:saveTo})
  }
 }
 const load=id=>id==='electron'?electron:id==='./agent.cjs'?{editorBridge:()=>({api:{},stop:async()=>{}})}:require(id)
 vm.compileFunction(source+'\nwin={webContents:sender}', ['require','__dirname','sender','process'])(
  load,import.meta.dirname,sender,{env:{},cwd:()=>root,pid:process.pid,argv:['node','desktop',file]})
 async function open(kind){
  const picked=await call('load',{kind})
  await call('setProject',{file:picked.file})
  return picked
 }
 return {root,file,disk:workspace(root),call,open,choose:dst=>{saveTo=dst}}
}

test('desktop and MCP detect stale saves in both directions; recovery and save as remain available',async t=>{
 const {root,file,disk,open,call,choose}=await setup(t)
 const first=await disk.save(fresh('original'),'draft.mcs',undefined,signal)
 const original=await fs.readFile(file)
 await open('startup')
 const edit=encode('desktop')
 const rename=fs.rename
 let observed=false
 const watcher=t.mock.method(fs,'rename',async (src,dst)=>{
  if(dst===file){
   const lock=JSON.parse(await fs.readFile(file+'.mcarcher-lock','utf8'))
   assert.equal(lock.pid,process.pid)
   assert.ok(Number.isFinite(Date.parse(lock.started)))
   await assert.rejects(disk.save(fresh('competing'),'draft.mcs',first.file,signal),/locked/)
   observed=true
  }
  return rename(src,dst)
 })
 await call('project',{bytes:edit})
 watcher.mock.restore()
 assert.ok(observed)
 assert.deepEqual(await fs.readFile(file+'.bak'),original)
 await assert.rejects(disk.save(fresh('old'),'draft.mcs',first.file,signal),/changed on disk/)
 const current=await disk.load('draft.mcs')
 await disk.save(fresh('MCP'),'draft.mcs',current.file,signal)
 const bytes=encode('unsaved')
 await assert.rejects(call('project',{bytes}),/另存为/)
 choose(file)
 await assert.rejects(call('project',{bytes,as:true}),/另存为/)
 assert.equal((await disk.load('draft.mcs')).project.name,'MCP')
 assert.deepEqual(await fs.readFile(file+'.bak'),original)
 await call('project',{bytes,auto:true})
 assert.deepEqual(await fs.readFile(path.join(root,'recovery.mcs')),bytes)
 await assert.rejects(call('project',{bytes}),/另存为/)
 const copy=path.join(root,'copy.mcs')
 choose(copy)
 assert.equal(await call('project',{bytes,as:true}),copy)
 await call('project',{bytes:edit})
 assert.deepEqual(await fs.readFile(copy+'.bak'),bytes)
 assert.deepEqual(await fs.readFile(copy),edit)
 assert.equal((await disk.load('draft.mcs')).project.name,'MCP')
})

test('a held lock or missing project prevents overwrite, leaving no temporary files',async t=>{
 const {file,root,open,call}=await setup(t)
 const original=serialize(fresh(),initialView()),bytes=encode('edited')
 await fs.writeFile(file,original)
 await open('project')
 const lock=file+'.mcarcher-lock'
 await fs.writeFile(lock,'other session')
 await assert.rejects(call('project',{bytes}),/锁定/)
 assert.equal(await fs.readFile(lock,'utf8'),'other session')
 assert.equal(await fs.readFile(file,'utf8'),original)
 await fs.unlink(lock)
 await fs.unlink(file)
 await assert.rejects(call('project',{bytes}),/移走/)
 assert.deepEqual(await fs.readdir(root),[])
 await fs.writeFile(file,original)
 await call('project',{bytes})
 assert.equal(await fs.readFile(file+'.bak','utf8'),original)
 assert.deepEqual((await fs.readdir(root)).sort(),['draft.mcs','draft.mcs.bak'])
})

test('neither a renderer-supplied path nor recovery grants a save destination',async t=>{
 const {file,root,call,open}=await setup(t)
 const bytes=encode('sample')
 await fs.writeFile(file,bytes)
 await call('load',{kind:'project'})
 await call('setProject',{file:path.join(root,'unpicked.mcs')})
 assert.equal(await call('project',{bytes}),null)
 await call('project',{bytes,auto:true})
 assert.equal((await open('recover')).file,null)
 assert.equal(await call('project',{bytes}),null)
 assert.deepEqual((await fs.readdir(root)).sort(),['draft.mcs','recovery.mcs'])
})
