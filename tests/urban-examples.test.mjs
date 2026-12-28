import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import {open,readFile,writeFile,mkdir} from 'node:fs/promises'
import {gunzipSync} from 'node:zlib'
import {centralDir,readRaw} from '../world/jar.cjs'
import {openWorld} from '../world/index.cjs'
import {temporary} from '../world/test/fixtures.cjs'
import {verifyUrbanWorld} from '../tools/urban-example.mjs'
import {exportExampleWorld} from '../tools/example-world.mjs'
import {bundle} from './bundle.mjs'
import {planningContext} from './fixtures/planning.mjs'

const {parseProject,serialize,projectFormat,auditDistrict,design,bounds,checkRange}=bundle(`
 export {parseProject,serialize,projectFormat,design,bounds} from './src/model'
 export {checkRange} from './src/design-limits'
 export {auditDistrict} from './src/district-audit'
`)
const file=name=>new URL('../docs/examples/'+name,import.meta.url)
async function project(name){
 const text=gunzipSync(await readFile(file(name+'.mcs'))).toString()
 const p=parseProject(text)
 assert.deepEqual(JSON.parse(serialize(p,p.view)),JSON.parse(text))
 assert.equal(projectFormat(p.objects),p.format)
 return p
}
async function world(name,prefix,project,spawn){
 const tmp=await temporary(),zip=path.join(tmp.dir,name+'.zip')
 let f
 try{
  await exportExampleWorld(name,zip)
  f=await open(zip)
  await mkdir(path.join(tmp.dir,'region'))
  const {selected,at}=await centralDir(f,(await f.stat()).size,()=>true)
  for(const entry of selected){
   assert.ok(entry.name.startsWith(prefix+'/'))
   const relative=entry.name.slice(prefix.length+1)
   assert.match(relative,/^(level\.dat|region\/r\.-?\d+\.-?\d+\.mca)$/)
   assert.ok(entry.len<16*1024*1024)
   await writeFile(path.join(tmp.dir,relative),await readRaw(f,entry,at),{flag:'wx'})
  }
  const save=await openWorld(tmp.dir)
  try{assert.deepEqual(save.info.spawn,spawn)}finally{await save.close()}
  return await verifyUrbanWorld(project,tmp.dir)
 }finally{await f?.close();await tmp.cleanup()}
}

test('v0.4 发布样例可重开，保留公园及旧楼，全部 13 处入口与 ZIP 中 129,165 格一致',async()=>{
 const before=await project('v0.4-site'),p=await project('v0.4-neighborhood')
 assert.deepEqual(p.objects.slice(0,before.objects.length),before.objects)
 assert.deepEqual(p.zones,before.zones)
 assert.equal(p.objects.length,24)
 assert.equal(p.marks.length,1)
 const ids=p.objects.filter(o=>o.kind==='building').map(o=>o.id)
 const report=await auditDistrict(planningContext({project:p}),{ids,includePath:true})
 assert.equal(report.summary.pass,13)
 assert.equal(report.complete,true)
 const verified=await world('v0.4-neighborhood','MCarcher-Neighborhood',p,{x:-134,y:65,z:-5})
 assert.deepEqual(verified,{chunks:134,cells:129165,solid:50308,dataVersion:3465})
})

test('v0.6 发布样例保留原厂房与河岸，疏化仅移除 3 栋东侧住宅，存档的 346,131 个设计格全部吻合',async()=>{
 const before=await project('v0.6-site'),full=await project('v0.6-river'),sparse=await project('v0.6-sparse')
 assert.equal(before.objects.length,5)
 assert.equal(full.objects.length,49)
 assert.equal(sparse.objects.length,46)
 const retained=new Map(sparse.objects.map(o=>[o.id,o]))
 for(const o of full.objects)if(retained.has(o.id))assert.deepEqual(retained.get(o.id),o)
 const removed=full.objects.filter(o=>!retained.has(o.id))
 assert.equal(removed.length,3)
 assert.ok(removed.every(o=>o.kind==='building'&&o.style==='residential'&&o.x>=0))
 for(const [p,homes] of [[full,10],[sparse,7]]){
  assert.deepEqual(p.objects.slice(0,before.objects.length),before.objects)
  assert.deepEqual(p.zones,before.zones)
  assert.equal(p.marks.length,1)
  assert.deepEqual(p.marks,full.marks)
  const additions=p.objects.slice(before.objects.length)
  assert.equal(additions.filter(o=>o.kind==='road').length,12)
  for(const [use,n] of [['warehouse',18],['residential',homes],['shop',4]]){
   const buildings=additions.filter(o=>o.kind==='building'&&o.style===use)
   assert.equal(buildings.length,n)
   assert.ok(buildings.every(o=>o.wall==='minecraft:bricks'&&o.finish==='industrial'))
   if(use==='residential')assert.ok(buildings.every(o=>o.x>=0))
   if(use==='warehouse')assert.ok(buildings.every(o=>o.x<0))
  }
  const ids=p.objects.filter(o=>o.kind==='building').map(o=>o.id)
  assert.equal(ids.length,23+homes)
  const ctx=planningContext({project:p})
  for(let offset=0;offset<ids.length;offset+=8){
   const group=ids.slice(offset,offset+8)
   const report=await auditDistrict(ctx,{ids:group,includePath:true})
   assert.equal(report.summary.pass,group.length)
   assert.equal(report.complete,true)
   assert.ok(report.buildings.every(b=>b.target&&b.path?.length&&b.openWidth===b.entryWidth))
  }
 }
 const verified=await world('v0.6-river','MCarcher-River',full,{x:0,y:65,z:4})
 assert.deepEqual(verified,{chunks:375,cells:346131,solid:167926,dataVersion:3465})
})

test('640 × 512 满额工程可继续编辑，128 栋全部可达，4 批合并世界内 1,148,246 格逐一比对',async()=>{
 const p=await project('v0.6-scale')
 const ids=p.objects.filter(o=>o.kind==='building').map(o=>o.id)
 assert.equal(ids.length,128)
 assert.equal(p.objects.filter(o=>o.kind==='road').length,20)
 assert.ok(p.objects.every(o=>!o.locked&&!o.hidden))
 const ctx=planningContext({project:p})
 for(let i=0;i<128;i+=8){
  const result=await auditDistrict(ctx,{ids:ids.slice(i,i+8),includePath:true})
  assert.equal(result.summary.pass,8)
  assert.equal(result.complete,true)
 }
 const verified=await world('v0.6-scale','MCarcher-Eastport',p,{x:0,y:65,z:4})
 assert.deepEqual(verified,{chunks:974,cells:1148246,solid:464124,dataVersion:3465})
})

test('东港展示工程保留自动布局与保护区，12 组景观独立可选，33 处入口与完整世界回读通过',async()=>{
 const p=await project('v0.6-eastbank'),original=await project('v0.6-river')
 assert.equal(p.stylePresets.length,3)
 assert.equal(p.objects.length,61)
 assert.deepEqual(p.zones,original.zones)
 assert.deepEqual(p.objects.slice(0,5),original.objects.slice(0,5))
 for(const [i,o] of original.objects.entries()){
  const after=p.objects[i]
  assert.equal(o.id,after.id)
  assert.deepEqual(bounds(after),bounds(o))
  if(o.kind!=='building'){assert.deepEqual(after,o);continue}
  for(const name of ['rotation','floors','style','use','doorOffset','floorPlans'])assert.deepEqual(after[name],o[name])
 }
 const from=p.objects.slice(original.objects.length)
 assert.ok(from.every(o=>o.kind==='prefab'&&o.manual&&!o.locked))
 const taken=new Set()
 design(original.objects.filter(o=>o.kind!=='terrain'),(x,_,z)=>taken.add(z*1024+x))
 for(const o of from){
  checkRange(o,p)
  design([o],(x,_,z)=>assert.ok(!taken.has(z*1024+x)))
 }
 const ctx=planningContext({project:p})
 const ids=p.objects.filter(o=>o.kind==='building').map(o=>o.id)
 assert.equal(ids.length,33)
 for(let i=0;i<ids.length;i+=8){
  const group=ids.slice(i,i+8)
  const report=await auditDistrict(ctx,{ids:group,includePath:true})
  assert.equal(report.summary.pass,group.length)
  assert.ok(report.complete&&report.buildings.every(b=>b.openWidth===b.entryWidth))
 }
 const verified=await world('v0.6-eastbank','MCarcher-Eastbank',p,{x:0,y:65,z:4})
 assert.deepEqual(verified,{chunks:509,cells:409830,solid:231517,dataVersion:3465})
})
