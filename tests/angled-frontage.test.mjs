import test from 'node:test'
import assert from 'node:assert/strict'
import {bundle} from './bundle.mjs'

const {planFrontage,makeRoad,makeBuilding,fresh,initialView,serialize,parseProject,proposal,
 buildingGeometry,buildingEntrances,generate,bounds,inspectBuilding,auditDistrict,SceneIndex,checkRange}=bundle(`
 export * from './engine/index.ts'
 export * from './src/frontage'
 export * from './src/model'
 export * from './src/inspect-building'
 export * from './src/district-audit'
 export * from './src/spatial'
 export * from './src/design-limits'
 export {proposal} from './src/planner'
`)
const pt=(x,z)=>({x,y:64,z})
const tile=(x,z)=>({minX:x,maxX:x,minZ:z,maxZ:z,minY:64,maxY:64})
const scene=objects=>({...fresh(),objects})

test('沿斜路双侧正交放样，背面与侧面同时旋转，实地门口可走到人行道',async()=>{
 for(const [x,z] of [[140,140],[190,-110],[-184,76],[-193,-58],[300,2],[-130,-130]]){
  const road=makeRoad('r',[pt(-75,-40),pt(x-75,z-40)],{width:8,sidewalk:3,lamps:true})
  const {items,skipped}=planFrontage(road,{alignToRoad:true,count:10},scene([road]))
  assert.equal(items.length,10);assert.equal(skipped,0)
  const occupied=new Set()
  for(const o of [road,...items]){
   generate([o],(x,y,z)=>{
    const key=x+','+z
    if(o!==road)assert(!occupied.has(key),'房屋占到了道路或邻栋 '+key)
    occupied.add(key)
   },{minY:64,maxY:64})
   if(o===road)continue
   const {forward:[fx,fz]}=buildingGeometry(o)
   assert(Math.abs(fx*x+fz*z)<1e-9)
   assert(Math.abs(Math.hypot(fx,fz)-1)<1e-10)
   const door=buildingEntrances(o)[0]
   assert((door.x+75)*fx+(door.z+40)*fz<0)
  }
  const objects=[road,...items],ctx={project:scene(objects),index:new SceneIndex(objects)}
  const report=await auditDistrict(ctx,{ids:items.map(o=>o.id)})
  assert.equal(report.summary.pass,10,JSON.stringify(report.issues))
 }
})

test('斜楼的空间索引覆盖尖角，保护区只阻挡实际占用的列',()=>{
 const b=makeBuilding('store',-41,64,-57,{rotation:-38.8,style:'shop',width:12,depth:15,floors:3})
 const project=scene([b]),index=new SceneIndex(project.objects),box=bounds(b)
 const g=buildingGeometry(b),cells=[]
 generate([b],(x,y,z)=>cells.push([x,z]),{minY:64,maxY:64})
 for(const [x,z] of cells)assert.deepEqual(index.query(tile(x,z)),[b])
 assert.equal(Math.max(...cells.map(c=>c[0])),box.maxX)
 assert.equal(Math.max(...cells.map(c=>c[1])),box.maxZ)
 assert(!g.contains(0,0))
 const zone=(x,z)=>({...tile(x,z),id:'zone',name:'树池'})
 project.zones=[zone(b.x,b.z)]
 checkRange(b,project)
 project.zones=[zone(...cells[0])]
 assert.throws(()=>checkRange(b,project),/树池/)
 const plan=inspectBuilding(b,0).plan
 assert.equal(plan.ascii.length,15)
 assert(plan.ascii.every(s=>s.length===12))
 assert.deepEqual(plan.worldEntrances,buildingEntrances(b))
 assert(Math.abs(plan.xStep.x*plan.zStep.x+plan.xStep.z*plan.zStep.z)<1e-10)
})

test('同一栋联动住宅反复转向和重开均从原始局部配方生成，阳台、雨棚不覆盖主体',()=>{
 for(const [recipe,width,depth] of [['cn-residence',25,13],['courtyard-residence',17,17]]){
  const add={type:'building.add',style:'residential',width,depth,floors:4,...pt(-37,18),assembly:{recipe,version:1}}
  const apply=(p,op)=>scene(proposal(JSON.stringify({operations:[op]}),p).objects)
  let p=apply(fresh(),add)
  const original=structuredClone(p.objects),id=original[0].id
  for(const rotation of [12,35,38.8,45,133.2,-32.5,360]){
   p=apply(p,{type:'edit',id,set:{rotation}})
   const [root,...attachments]=p.objects
   assert.equal(root.rotation,rotation===360?0:rotation<0?rotation+360:rotation)
   const g=buildingGeometry(root)
   for(const a of attachments){
    assert.equal(a.binding.parentId,id)
    assert(a.template.blocks.length>0)
    let pipe=0
    generate([a],(x,y,z,s)=>{
     assert(!g.contains(x-root.x,z-root.z))
     if(s.startsWith('minecraft:andesite_wall['))pipe++
    })
    if(a.binding.slot==='east')assert(pipe>=19)
   }
   const inspect=inspectBuilding(root)
   assert.equal(inspect.reachableFloors,4)
   p=parseProject(serialize(p,initialView()))
  }
  assert.deepEqual(JSON.parse(JSON.stringify(p.objects)),JSON.parse(JSON.stringify(original)))
 }
})
