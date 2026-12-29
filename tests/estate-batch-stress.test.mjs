import assert from 'node:assert/strict'
import test from 'node:test'
import {bundle} from './bundle.mjs'
import {estateSite} from './fixtures/estate.mjs'

const {planDistrict,stageBatches,newAssembly,validateAssemblies,auditEstate,design,initialView,parseProject,serialize,uid}=bundle(`
 export {planDistrict} from './src/urban/plan'
 export {stageBatches} from './src/urban/stage'
 export {newAssembly,validateAssemblies} from './src/assembly-data'
 export {auditEstate} from './src/estate/audit'
 export {design,initialView,parseProject,serialize,uid} from './src/model'
`)

async function site(){
 const {project,ctx,spec}=estateSite(32)
 const candidate=await planDistrict(ctx,spec)
 assert.ok(candidate.ready,JSON.stringify(candidate.issues))
 const raw=candidate.items.map(o=>o.kind==='building'?
  {...o,assembly:newAssembly({recipe:'courtyard-residence',version:1},uid)}:o)
 const reuse=Object.fromEntries(raw.map(o=>[o.id,o.id]))
 return {project,ctx,raw,spec:candidate.spec,record:candidate.estate.record,reuse}
}

test('B12 · 224×192 四组共 32 栋，每栋两个联动附件，展开后分批并重放全程通行证据',async t=>{
 const start=performance.now()
 const {project,ctx,raw,spec,record,reuse}=await site()
 const before=structuredClone(project),issues=[]
 const staged=await stageBatches(ctx,spec,raw,issues,{},reuse)
 assert.deepEqual(issues.filter(i=>i.level==='error'),[])
 const {items,batches}=staged
 assert.deepEqual(spec.estate.boundary,{minX:-112,maxX:111,minZ:-96,maxZ:95})
 assert.deepEqual(record.groups.map(g=>g.length),[8,8,8,8])
 assert.deepEqual(batches.map(b=>b.ids.length),[30,30,30,12])
 assert.deepEqual(items.map(o=>o.id),batches.flatMap(b=>b.ids))
 const homes=items.filter(o=>o.kind==='building')
 assert.deepEqual(homes.map(h=>h.id),record.groups.flat())
 assert.equal(items.filter(o=>o.binding).length,64)
 assert.equal(items.length,102)
 for(const h of homes){
  assert.deepEqual([h.width,h.depth,h.floors],[17,17,6])
  const group=batches.find(b=>b.ids.includes(h.id))
  assert.ok(group.ids.includes(h.assembly.slots.front)&&group.ids.includes(h.assembly.slots.east))
 }
 for(const b of batches){
  let writes=0
  design(items.filter(o=>b.ids.includes(o.id)),()=>writes++)
  assert.equal(writes,b.writes)
  assert.ok(b.estimated<=1_000_000&&writes<=1_250_000)
 }
 const next={...project,objects:[...project.objects,...items]}
 const scene=parseProject(serialize(next,initialView()))
 validateAssemblies(scene.objects,scene.format)
 const report=await auditEstate(scene,record)
 assert.ok(report.complete,JSON.stringify(report.issues))
 assert.deepEqual(report.issues,[])
 assert.deepEqual(report.gates[0].buildingIds,record.groups.flat())
 assert.equal(report.access.passed,32)
 for(const home of report.access.buildings){
  assert.equal(home.gateKey,'south-main')
  assert.equal(home.roadId,'public-south')
  assert.ok(home.distance>0)
  assert.deepEqual(home.path.at(-1),record.target)
 }
 assert.deepEqual(project,before)
 t.diagnostic(JSON.stringify({seed:spec.seed,items:batches.map(b=>b.ids.length),
  writes:batches.map(b=>b.writes),samples:report.stats.samples,auditWrites:report.stats.writes,
  visited:report.stats.visited,longest:Math.max(...report.access.buildings.map(h=>h.distance)),
  elapsedMs:Math.round(performance.now()-start),peakRSSKiB:process.resourceUsage().maxRSS}))
})

test('B12 · 联动展开后末批失败或临近完成时取消，前三批均不发布',async()=>{
 const {project,ctx,raw,spec,reuse}=await site(),before=structuredClone(project)
 const abort=new AbortController()
 await assert.rejects(stageBatches(ctx,spec,raw,[],{signal:abort.signal,
  onProgress:(_,n)=>{if(n===3)abort.abort()}},reuse),{name:'AbortError'})
 assert.deepEqual(project,before)
 const issues=[]
 const broken=raw.map((o,i)=>i===31?{...o,width:19}:o)
 assert.deepEqual(await stageBatches(ctx,spec,broken,issues,{},reuse),{items:[],ids:{},batches:[]})
 assert.match(issues.find(i=>i.level==='error').message,/第 4 批.*ASSEMBLY_UNSUPPORTED_EDIT/)
 assert.deepEqual(project,before)
})
