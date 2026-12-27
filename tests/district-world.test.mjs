import test from 'node:test'
import assert from 'node:assert/strict'
import {open,writeFile,readFile} from 'node:fs/promises'
import path from 'node:path'
import {gzipSync,gunzipSync,inflateSync} from 'node:zlib'
import {openWorld} from '../world/index.cjs'
import {centralDir,readRaw} from '../world/jar.cjs'
import nbt from '../world/nbt.cjs'
import {maskFromHeader} from '../world/region.cjs'
import {decodeChunk,blockAt} from '../world/chunk.cjs'
import {temporary} from '../world/test/fixtures.cjs'
import {buildDistrictWorld} from '../tools/district-world.mjs'
import {bundle} from './bundle.mjs'

const {districtProject,design,stateResolver,serialize,parseProject,createSession}=bundle(`
 export {districtProject} from './src/districts/projects'
 export {design,serialize,parseProject} from './src/model'
 export {createSession} from './mcp/session'
 export {stateResolver} from './src/registry'
`)

// Compare the distributed save with one unsliced rendering. Chunk boundaries
// split several roads and junctions, so checking the eight lots in isolation
// would miss disappearing stripes or two batches claiming the same chunk.
async function verify(file){
 const {selected,at}=await centralDir(file,(await file.stat()).size,()=>true)
 assert.equal(selected.length,7)
 const expected=new Map(),resolve=stateResolver()
 design(districtProject('all').project.objects,(x,y,z,state)=>{
  const key=[x>>4,z>>4].join()
  if(!expected.has(key))expected.set(key,new Map())
  expected.get(key).set(y*256+(z&15)*16+(x&15),resolve(state))
 })
 assert.equal(expected.size,1376)
 let checked=0,level
 for(const entry of selected){
  assert.ok(entry.len<=8*1024*1024)
  const bytes=await readRaw(file,entry,at)
  if(entry.name==='MCarcher-Districts/level.dat'){
   level=nbt.parseLevel(gunzipSync(bytes,{maxOutputLength:1048576}))
   continue
  }
  const match=/^MCarcher-Districts\/region\/r\.(-?\d+)\.(-?\d+)\.mca$/.exec(entry.name)
  assert.ok(match,entry.name)
  for(const [slot,status] of maskFromHeader(bytes,bytes.length).entries()){
   if(!status)continue
   assert.equal(status,1)
   const cx=Number(match[1])*32+slot%32,cz=Number(match[2])*32+(slot>>5)
   const start=bytes.readUIntBE(slot*4,3)*4096,size=bytes.readUInt32BE(start)
   assert.equal(bytes[start+4],2)
   const raw=inflateSync(bytes.subarray(start+5,start+4+size),{maxOutputLength:32*1024*1024})
   const chunk=decodeChunk(raw,cx,cz,0,-64,true)
   assert.ok(!chunk.partial)
   assert.deepEqual(chunk.blockEntities,[])
   assert.ok(chunk.palette.every(s=>s.startsWith('minecraft:')))
   const id=[cx,cz].join(),cells=expected.get(id)
   assert.ok(cells,id)
   for(const [pos,want] of cells){
    const x=cx*16+(pos&15),z=cz*16+((pos>>4)&15),y=pos>>8
    const actual=blockAt(chunk,x,y,z)
    if(actual!==want)assert.equal(actual,want,[x,y,z].join())
    checked++
   }
   if(cx===(215>>4)&&cz===(-185>>4)){
    assert.deepEqual([64,65,66].map(y=>blockAt(chunk,215,y,-185)),
     ['minecraft:smooth_stone','minecraft:air','minecraft:air'])
   }
   expected.delete(id)
  }
 }
 assert.equal(level.DataVersion,3465)
 assert.deepEqual([level.SpawnX,level.SpawnY,level.SpawnZ],[215,65,-185])
 assert.equal(expected.size,0)
 assert.equal(checked,2284338)
}

test('the downloadable v0.3 city reopens with all editable objects, marks and no local paths',async()=>{
 const file=await readFile(new URL('../docs/examples/v0.3-city.mcs',import.meta.url))
 const p=parseProject(gunzipSync(file).toString())
 const {project,view}=districtProject('all')
 assert.equal(p.world,undefined)
 assert.equal(p.catalog?.sources,undefined)
 assert.equal(p.objects.length,228)
 assert.equal(p.marks.length,8)
 assert.deepEqual(JSON.parse(serialize(p,p.view)),JSON.parse(serialize(project,view)))
})

test('the downloadable vanilla world matches every designed cell in the joined city',async t=>{
 const file=await open(new URL('../docs/examples/MCarcher-Districts-1.20.1.zip',import.meta.url))
 t.after(()=>file.close())
 await verify(file)
})

test('automatic chunk batches rebuild the entire sample with no missing road seams',async()=>{
 const tmp=await temporary()
 try{
  const file=path.join(tmp.dir,'rebuilt.zip')
  await writeFile(file,await buildDistrictWorld(),{flag:'wx'})
  const handle=await open(file)
  try{await verify(handle)}finally{await handle.close()}
 }finally{await tmp.cleanup()}
})

test('MCP exports an edited full-city .mcs with hidden objects and protected pavement',async t=>{
 const tmp=await temporary()
 let session
 t.after(async()=>{await session?.close();await tmp.cleanup()})
 const {project,view}=districtProject('all')
 project.objects.find(o=>o.id==='mill-1').hidden=true
 project.zones.push({id:'keep',name:'keep',minX:215,maxX:215,minZ:-185,maxZ:-185,minY:64,maxY:64})
 await writeFile(path.join(tmp.dir,'edited.mcs'),gzipSync(serialize(project,view)))
 session=await createSession({root:tmp.dir,project:'edited.mcs',enabled:[]})
 const signal=new AbortController().signal
 const {revision}=await session.call('studio_status',{},signal)
 const out=await session.call('export_design',{revision,format:'world',path:'city'},signal)
 assert.equal(out.valid,true)
 assert.ok(out.batches>1&&out.count>2_000_000&&out.count<2_284_338)
 assert.ok(out.skipped>0)
 assert.equal(out.changes,out.count)
 assert.equal(out.revision,revision)
 assert.equal(out.records,undefined)
 const world=await openWorld(path.join(tmp.dir,'city'))
 try{
  const at=async(x,y,z)=>{
   const c=await world.getChunk(x>>4,z>>4,true)
   return c?blockAt(c,x,y,z):undefined
  }
  assert.ok([undefined,'minecraft:air'].includes(await at(-71,81,-233)))
  assert.equal(await at(215,64,-185),'minecraft:grass_block[snowy=false]')
  assert.equal(await at(216,64,-185),'minecraft:smooth_stone')
 }finally{await world.close()}
})
