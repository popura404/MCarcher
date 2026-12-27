import assert from 'node:assert/strict'
import {copyFile,open,readFile,readdir} from 'node:fs/promises'
import {join} from 'node:path'
import {createFlatWorld} from '../../world/new-world.cjs'
import {temporary} from '../../world/test/fixtures.cjs'
import {tools} from '../../mcp/tools.cjs'
import {createProtocol} from '../../mcp/protocol.cjs'
import {bundle} from '../bundle.mjs'

const {createSession}=bundle("export {createSession} from './mcp/session'")

// Compare file contents and the directory tree, including any unexpected
// side files. Cache invalidation and Anvil timestamps are not evidence of
// the actual map bytes remaining unchanged.
async function snapshot(root){
 const files=new Map()
 async function visit(relative){
  for(const item of await readdir(join(root,relative),{withFileTypes:true})){
   const path=join(relative,item.name)
   if(item.isDirectory()){
    files.set(path,null)
    await visit(path)
   }else{
    assert.ok(item.isFile())
    files.set(path,await readFile(join(root,path)))
   }
  }
 }
 await visit('')
 return files
}

// No argument can select a world path. Both the source and the simulated
// background save are created exclusively inside a disposable test root.
export async function urbanPatch(t,large=false){
 const tmp=await temporary()
 let session,protocol,verify
 t.after(async()=>{
  protocol?.close()
  try{
   await session?.close()
   await verify?.()
  }finally{await tmp.cleanup()}
 })
 const r=large?8:3,x=r*16,z=x-16
 const area={minX:-x,maxX:x-1,minY:50,maxY:106,minZ:-z,maxZ:z-1}
 const connections=[{x:12-x,y:64,z:0},{x:x-13,y:64,z:0}]
 const greenbelt={...area,minZ:8-z,maxZ:13-z}
 const river=[]
 for(let i=-x;i<x;i++)for(let j=-z;j<8-z;j++)river.push([i,64,j,1,-1])
 const make=(folder,marker)=>createFlatWorld({
  parent:tmp.dir,folder,name:'关联施工验收',ground:64,spawn:{x:0,z:0},spawnRadius:r,
  patch:{format:'mc-map-patch-1',dimension:'minecraft:overworld',dataVersion:3465,
   palette:[marker,'minecraft:water[level=0]'],changes:[[0,64,0,0,-1],...river]}
 })
 const world=await make('source','minecraft:stone')
 const region=join(world.path,'region','r.0.0.mca')
 const capture=async()=>{
  const before=await snapshot(world.path)
  assert.ok(before.has('level.dat')&&before.has(join('region','r.0.0.mca')))
  verify=async()=>{
   const after=await snapshot(world.path)
   assert.deepEqual([...after.keys()].sort(),[...before.keys()].sort())
   for(const [path,data] of before)assert.ok(data?data.equals(after.get(path)):after.get(path)===null,path+' 字节发生变化')
  }
  return verify
 }
 const unchanged=await capture()
 session=await createSession({root:tmp.dir,world:'source',enabled:[],cacheMiB:16})
 protocol=createProtocol({tools,call:session.call})
 let id=0
 const request=(method,params)=>protocol.handle({jsonrpc:'2.0',id:++id,method,params})
 const init=await request('initialize',{protocolVersion:'2025-06-18'})
 assert.equal(init.result.protocolVersion,'2025-06-18')
 await protocol.handle({jsonrpc:'2.0',method:'notifications/initialized'})
 async function call(name,args={}){
  const {error,result}=await request('tools/call',{name,arguments:args})
  if(error)throw Error(error.message)
  if(result.isError)throw Error(result.content[0].text)
  return JSON.parse(result.content[0].text)
 }
 async function changeSource(){
  const altered=await make('altered','minecraft:diamond_block')
  await copyFile(join(altered.path,'region','r.0.0.mca'),region)
  return capture()
 }
 async function omitChunk(){
  // Mark only (0,0) absent in our disposable region's location and timestamp
  // tables. Keep every adjacent chunk and all its sector offsets intact.
  const file=await open(region,'r+')
  try{
   for(const offset of [0,4096])await file.write(Buffer.alloc(4),0,4,offset)
   await file.sync()
  }finally{await file.close()}
  return capture()
 }
 return {root:tmp.dir,world,call,large,area,connections,greenbelt,water:river.length,unchanged,changeSource,omitChunk}
}
