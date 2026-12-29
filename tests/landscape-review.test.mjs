import test from 'node:test'
import assert from 'node:assert/strict'
import {bundle} from './bundle.mjs'
import {context,estateSite} from './fixtures/estate.mjs'
import {medianSite} from './fixtures/median.mjs'
import {parkSite} from './fixtures/park.mjs'
import {waterfrontSite} from './fixtures/waterfront.mjs'

const {bounds,touches,planDistrict,replanDistrict,districtProject,initialView,serialize,parseProject,
 archiveDelta,archiveSnapshot,interpretDistrict,districtModelRequest}=bundle(`
 export {bounds,touches,initialView,serialize,parseProject} from './src/model'
 export {archiveDelta,archiveSnapshot} from './src/archive'
 export {planDistrict,replanDistrict} from './src/urban/plan'
 export {districtProject} from './src/urban/stage'
 export {interpretDistrict,districtModelRequest} from './src/urban/intent'
`)
const ready=c=>assert.ok(c.ready,JSON.stringify(c.issues))
const apply=(p,c)=>{ready(c);return parseProject(serialize(districtProject(p,c),initialView()))}
const run=(p,area,landscape)=>planDistrict(context(p),{area,landscape})
const examples=[
 [medianSite,'中央隔离带种香樟，株距 9 格','camphor'],
 [parkSite,'独立公园种凤凰木，密度 70%','flame'],
 [waterfrontSite,'滨水绿化用榕树，岸线退让 6 格','banyan']
]
for(const [site,prompt,palette] of examples){
 test(site.name+' · 本地理解、审批指纹、原位重种与跨界保护',async()=>{
  const {project:p,area,landscape:s}=await site()
  const base={area,landscape:s},answer=interpretDistrict(p,prompt,base)
  assert.equal(answer.spec.landscape.palette,palette)
  assert.throws(()=>districtModelRequest(p,prompt,base),/本地理解/)
  const proposal=await run(p,area,s)
  ready(proposal)
  const fake=structuredClone(proposal)
  fake.landscape.record.links.pop()
  assert.throws(()=>districtProject(p,fake),/变化/)
  const q=apply(p,proposal),record=q.landscapes[0]
  assert.deepEqual(archiveSnapshot(p,archiveDelta(p,q)).landscapes,q.landscapes)
  assert.equal(archiveSnapshot(q,archiveDelta(q,p)).landscapes,undefined)
  const edit={...area,minX:0}
  const part=await replanDistrict(context(p),proposal,{area:edit,landscape:{density:30}})
  const updated=apply(p,part)
  assert.deepEqual(updated.landscapes[0].area,area)
  for(const o of q.objects)if(o.kind!=='prefab'||bounds(o).minX<0)
   assert.deepEqual(updated.objects.find(v=>v.id===o.id),o)
  await assert.rejects(run(q,{...area,minX:area.minX-1},s),/超出原绿化分区/)
  await assert.rejects(run(q,area,{...s,targetId:'other'}),/编号/)
  const bad=structuredClone(q)
  bad.landscapes[0].links[0].id=p.objects[0].id
  assert.throws(()=>serialize(bad,initialView()),/归属|引用/)
  const moved=new Set(record.links.filter(l=>l.key.startsWith('tree-')).map(l=>l.id))
  for(const o of q.objects)if(moved.has(o.id)){o.x+=2000;o.locked=true}
  const rejected=await run(q,area,{...s,density:0,minimumTrees:1})
  assert.equal(rejected.landscape.trees,0)
  assert.ok(rejected.issues.some(i=>i.code==='TREE_MINIMUM'))
  assert.throws(()=>districtProject(q,rejected))
 })
 test(site.name+' · 逐件原范围重种不丢失偏移灌丛、树木和树荫下的座椅',async()=>{
  const {project:p,area,landscape:s}=await site()
  const q=apply(p,await run(p,area,s))
  const objects=new Map(q.objects.map(o=>[o.id,o]))
  for(const l of q.landscapes[0].links){
   if(l.key.startsWith('path-'))continue
   const box=bounds(objects.get(l.id))
   const c=await run(q,box,s)
   ready(c)
   assert.deepEqual(c.landscape.removed,[],l.key)
   assert.deepEqual(c.landscape.record.links.find(a=>a.id===l.id),l,l.key)
   assert.deepEqual(c.batches,[],l.key)
  }
 })
}

test('沿街绿化不会进入独立公园，重铺后缩小范围重种也不改变远端树数',async()=>{
 const {project,area,landscape}=parkSite()
 const garden=apply(project,await run(project,area,landscape))
 const all={...area,minX:-72,maxX:72,maxZ:60}
 const street={roadId:landscape.targetId,density:100,paving:'bricks'}
 const c=await planDistrict(context(garden),{area:all,street})
 const p=apply(garden,c)
 for(const {id} of p.streets[0].links)assert.ok(!touches(bounds(p.objects.find(o=>o.id===id)),area))
 const part=await replanDistrict(context(garden),c,{area:{...all,maxX:0},street:{density:65}})
 ready(part)
 assert.deepEqual(apply(garden,part).landscapes,garden.landscapes)
 const {project:empty,road}=estateSite()
 const settings={roadId:road.id,density:100}
 let site=apply(empty,await planDistrict(context(empty),{area:all,street:settings}))
 const trees=site.streets[0].links.filter(l=>l.key.startsWith('tree-')).length
 for(let i=0;i<2;i++){
  const half=await planDistrict(context(site),{area:{...all,minX:0},street:settings})
  assert.equal(half.street.trees,trees)
  site=apply(site,half)
 }
})
