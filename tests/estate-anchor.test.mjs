import test from 'node:test'
import assert from 'node:assert/strict'
import {bundle} from './bundle.mjs'
import {estateSite,context} from './fixtures/estate.mjs'
const {districtSpec,planDistrict,districtProject,feature,makeRoad}=bundle(`
 export {districtSpec} from './src/urban/spec'
 export {planDistrict} from './src/urban/plan'
 export {districtProject} from './src/urban/stage'
 export {feature} from './src/estate/perimeter'
 export {makeRoad} from './engine/index.ts'
`)
function yard(n=6){
 const {project,spec,road}=estateSite(n)
 const {boundary,...base}=spec.estate
 const estate=spec.estate={...base,anchor:{x:0,z:0}}
 const [gate]=estate.gates
 delete gate.offset
 return {project,spec,road,gate,estate,boundary}
}

const size=b=>[b.maxX-b.minX+1,b.maxZ-b.minZ+1]
const cell=(x,z)=>({minX:x,maxX:x,minZ:z,maxZ:z,minY:62,maxY:67})

test('B04 · 各档起试院界均可规范化为固定院界，32 栋可通过最终逐楼复核',async()=>{
 for(const [n,w,d] of [[1,56,48],[2,56,48],[3,72,64],[4,72,64],[6,96,72],[8,112,80],[12,128,112],[16,160,128],[24,192,160],[32,224,192]]){
  const {project,spec}=yard(n),before=structuredClone(spec)
  const actual=districtSpec(project,spec)
  assert.deepEqual(size(actual.estate.boundary),[w,d])
  assert.ok(!('anchor' in actual.estate))
  assert.deepEqual(actual,districtSpec(project,actual))
  assert.deepEqual(spec,before)
  if(n===32){
   const c=await planDistrict(context(project),spec)
   assert.ok(c.ready,JSON.stringify(c.issues))
   assert.equal(c.access.passed,n)
   assert.deepEqual(c.spec,actual)
  }
 }
})

test('B04 · 真实尺寸放不下时扩大锚点院界，原固定院界不自动扩写，重勘沿用确认的院界',async()=>{
 const {project,spec,estate,boundary}=yard()
 Object.assign(spec.area,{minX:-90,maxX:89,minZ:-82})
 estate.building={width:31,depth:31}
 const {anchor,...params}=estate
 const fixed=await planDistrict(context(project),{...spec,estate:{...params,boundary}})
 assert.equal(fixed.ready,false)
 assert.match(fixed.issues[0].message,/固定院界/)
 assert.deepEqual(fixed.spec.estate.boundary,boundary)
 const c=await planDistrict(context(project),spec)
 assert.ok(c.ready,JSON.stringify(c.issues))
 assert.deepEqual(size(c.spec.estate.boundary),[120,90])
 assert.equal(c.access.passed,6)
 const p=districtProject(project,c),[record]=p.estates
 assert.ok(!('anchor' in record.spec.estate))
 const req={revisit:record.groups[0][0],area:spec.area}
 const r=await planDistrict(context(p),req)
 assert.ok(r.ready,JSON.stringify(r.issues))
 assert.deepEqual(r.spec.estate,c.spec.estate)
 assert.throws(()=>districtSpec(p,{...spec,...req}),/重新勘测.*锚点/)
 assert.throws(()=>districtSpec(p,{...record.spec,...req,estate:{...record.spec.estate,anchor}}),/重新勘测.*锚点/)
})

test('B04 · 旋转起试尺寸、自动择边和贴界锚点均以实际人行道与选区为准',async()=>{
 const {project,spec,gate,road,estate}=yard()
 Object.assign(spec.area,{minX:-42,maxX:39,minZ:-56,maxZ:55})
 project.objects=[makeRoad(road.id,[-45,45].map(z=>({x:46,y:64,z})),{width:7,sidewalk:3,lamps:false})]
 gate.side='auto'
 estate.anchor.z=55
 const c=await planDistrict(context(project),spec)
 assert.ok(c.ready,JSON.stringify(c.issues))
 const {boundary:b,gates}=c.spec.estate
 assert.deepEqual(size(b),[72,96])
 assert.equal(b.maxZ,55)
 assert.equal(gates[0].side,'east')
 assert.equal(c.estate.record.target.x,spec.area.maxX+1)
 assert.ok(c.access.buildings.every(b=>b.roadId===road.id))
 gate.side='west'
 assert.throws(()=>districtSpec(project,spec),/本次未找到.*人行道/)
})

test('B04 · 选址避开既有道路、保留对象、保护区、禁建区，不移动锁定门位',async()=>{
 for(const kind of ['road','prefab','zone','forbidden','connector','target']){
  const {project,spec,gate,road}=yard()
  const box=cell(-46,-18)
  if(kind==='road')project.objects.push(makeRoad('cross',[-18,-14].map(z=>({x:-46,y:64,z})),{width:3,sidewalk:1,lamps:false}))
  if(kind==='prefab')project.objects.push({...feature('stone','原有构件',65,[[-46,0,-18,-46,0,-18,'minecraft:stone']]),locked:true})
  if(kind==='zone')project.zones.push({...box,id:'park',name:'保留'})
  if(kind==='forbidden')spec.noBuild=[box]
  if(kind==='connector')spec.noBuild=[cell(1,38)]
  if(kind==='target'){
   spec.area.maxZ=39
   project.objects.push(feature('cover','同材质覆盖',64,[[1,0,40,1,0,40,road.sidewalkMaterial]]))
  }
  gate.offset=48
  const before=structuredClone(project)
  const c=await planDistrict(context(project),spec)
  assert.ok(c.ready,JSON.stringify(c.issues))
  const {boundary:b,gates}=c.spec.estate
  assert.equal(gates[0].offset,48)
  if(kind==='connector'||kind==='target')assert.notEqual(b.minX+48,0)
  else assert.ok(b.minX>-46)
  assert.deepEqual(project,before)
 }
})

test('B04 · 越界、混用、超量和耗尽可用空间均拒绝，不改动原工程',()=>{
 const {project,spec,estate,boundary}=yard()
 const before=structuredClone(project)
 for(const anchor of [null,{x:0},{x:1.5,z:0},{x:0,z:0,y:64},{x:-57,z:0},{x:0,z:55}]){
  assert.throws(()=>districtSpec(project,{...spec,estate:{...estate,anchor}}),/锚点/)
 }
 assert.throws(()=>districtSpec(project,{...spec,estate:{...estate,boundary}}),/院界与锚点/)
 assert.throws(()=>districtSpec(project,{...spec,counts:{residential:33}}),/17 \+ 16/)
 assert.throws(()=>districtSpec(project,{...spec,area:{...spec.area,minZ:-1024}}),/1024/)
 assert.throws(()=>districtSpec(project,{...spec,noBuild:[cell(0,0)]}),/锚点.*禁建区.*本次未找到/)
 assert.throws(()=>districtSpec(project,{...spec,estate:{...estate,greenReservePercent:100}}),/本次未找到.*绿地/)
 const limited={...spec,area:{...spec.area,minX:-15,maxX:15}}
 assert.throws(()=>districtSpec(project,limited),/本次未找到.*6 栋.*已试/)
 assert.deepEqual(project,before)
})
