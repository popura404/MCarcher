import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdir,readFile,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {bundle} from './bundle.mjs'
import {temporary,region,metadata,chunk,section} from '../world/test/fixtures.cjs'

const {createSession}=bundle("export {createSession} from './mcp/session'")
const stone='minecraft:stone',diamond='minecraft:diamond_block',bricks='minecraft:bricks'
const area=(minX,maxX=minX)=>({minX,minY:64,minZ:0,maxX,maxY:64,maxZ:0})

async function fixture(t){
 const tmp=await temporary()
 const town=join(tmp.dir,'Town')
 let session
 t.after(async()=>{await session?.close();await tmp.cleanup()})
 await mkdir(town)
 await writeFile(join(town,'level.dat'),metadata('Town'))
 const replace=async(cells={})=>region(join(town,'region'),0,0,[{
  cx:0,cz:0,raw:chunk(0,0,[section(4,[stone,diamond,bricks,'minecraft:air'],i=>cells[i]??0)])
 }])
 await replace()
 session=await createSession({root:tmp.dir,world:'Town',enabled:[]})
 const signal=new AbortController().signal
 let {revision}=await session.call('studio_status',{},signal)
 async function call(name,args={}){
  const out=await session.call(name,{revision,...args},signal)
  revision=out.revision
  return out
 }
 const patch=args=>call('export_design',{format:'patch',...args})
 const read=async()=>JSON.parse(await readFile(join(tmp.dir,'build.json'),'utf8'))
 return {call,replace,read,patch}
}

test('a changed source cannot be silently cleared after a successful move preview',async t=>{
 const {call,replace,read,patch}=await fixture(t)
 const move={action:'move',area:area(0,1),target:{x:0,y:80,z:0},dryRun:false}
 const {revision}=await call('edit_selection',move)
 const preview=await patch({dryRun:true})
 assert.equal(preview.valid,true)
 assert.equal(preview.count,4)
 await replace({0:1})
 for(let i=0;i<2;i++){
  const refused=await patch({path:'build.json'})
  assert.equal(refused.valid,false)
  assert.equal(refused.revision,revision)
  assert.equal(refused.previewStale,true)
  assert.equal(refused.conflicts,1)
  assert.deepEqual(refused.examples,[{x:0,y:64,z:0,kind:'changed',previous:stone,actual:diamond,next:'minecraft:air'}])
  assert.match(refused.warnings.join(' '),/重新预检/)
  assert.equal((await call('studio_status')).pendingPatches,0)
  await assert.rejects(read(),{code:'ENOENT'})
 }
 assert.equal((await patch({dryRun:true})).valid,true)
 const written=await patch({path:'build.json'})
 assert.equal(written.valid,true)
 assert.equal(written.saveRequired,true)
 const {changes,palette}=await read()
 assert.equal(palette[changes.find(([x,y])=>x===0&&y===64)[4]],diamond)
})

test('protecting or reclaiming the destination after a move cannot produce a source-only patch',async t=>{
 const {call,read,patch}=await fixture(t)
 const destination={...area(0,1),minY:80,maxY:80}
 const {ids:[id]}=await call('edit_selection',{action:'move',area:area(0,1),target:{x:0,y:80,z:0},dryRun:false})
 const zone=await call('manage_design',{action:'protect',area:destination})
 for(const opts of [{},{id},{area:{...area(0,1),maxY:80}}]){
  await assert.rejects(patch({...opts,dryRun:true}),/移动选区.*保护区/)
  await assert.rejects(patch({...opts,path:'build.json'}),/移动选区.*保护区/)
 }
 await call('manage_design',{action:'unprotect',id:zone.id})
 assert.equal((await patch({id,dryRun:true})).count,4)
 await call('edit_selection',{action:'clear',area:destination,dryRun:false})
 await assert.rejects(patch({dryRun:true}),/移动选区.*覆盖/)
 await assert.rejects(patch({id,path:'build.json'}),/移动选区.*接管/)
 assert.equal((await call('studio_status')).pendingPatches,0)
 await assert.rejects(read(),{code:'ENOENT'})
 await call('manage_design',{action:'undo'})
 assert.equal((await patch({id,path:'build.json'})).count,4)
})

test('a finished move does not block unrelated work, even when its destination is now protected',async t=>{
 const {call,replace,patch}=await fixture(t)
 await replace({0:1})
 await call('edit_selection',{action:'move',area:area(0),target:{x:2,y:64,z:0},dryRun:false})
 // Simulate the completed move without changing any real game save.
 await replace({0:3,2:1})
 const destination=area(2)
 await call('manage_design',{action:'protect',area:destination})
 await call('edit_selection',{action:'fill',area:area(3),state:bricks,dryRun:false})
 assert.equal((await patch({area:area(3),dryRun:true})).count,1)
 assert.equal((await patch({dryRun:true})).count,1)
})

test('scope matching ignores property order, unrelated cells and the destination path',async t=>{
 const {call,replace,read,patch}=await fixture(t)
 await call('edit_selection',{action:'fill',area:area(0,1),state:bricks,dryRun:false})
 await patch({area:area(0),dryRun:true})
 await patch({area:area(1),dryRun:true})
 await replace({0:1})
 const first=Object.fromEntries(Object.entries(area(0)).reverse())
 const refused=await patch({area:first,path:'build.json'})
 assert.equal(refused.previewStale,true)
 const out=await patch({area:area(1),path:'build.json'})
 assert.equal(out.valid,true)
 const {changes}=await read()
 assert.equal(changes.length,1)
 assert.equal(changes[0][0],1)
})

test('a different unpreviewed area still supports direct export; old snapshots cannot bypass checks',async t=>{
 const {call,replace,patch}=await fixture(t)
 await call('edit_selection',{action:'fill',area:area(0,10),state:bricks,dryRun:false})
 for(let x=0;x<10;x++)await patch({area:area(x),dryRun:true})
 await replace({0:1})
 const stale=await patch({area:area(0),path:'build.json'})
 assert.equal(stale.previewStale,true)
 assert.equal(stale.valid,false)
 const out=await patch({area:area(10),path:'build.json'})
 assert.equal(out.valid,true)
})

test('a change to the set of exported positions also invalidates the preview',async t=>{
 const {call,replace,read,patch}=await fixture(t)
 await call('edit_selection',{action:'fill',area:area(0,2),state:bricks,dryRun:false})
 await replace({0:2})
 assert.equal((await patch({dryRun:true})).count,2)
 await replace({1:2})
 const refused=await patch({path:'build.json'})
 assert.equal(refused.previewStale,true)
 assert.equal(refused.conflicts,2)
 assert.deepEqual(refused.examples.map(p=>p.x).sort(),[0,1])
 await assert.rejects(read(),{code:'ENOENT'})
})
