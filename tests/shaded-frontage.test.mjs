import test from 'node:test'
import assert from 'node:assert/strict'
import {bundle} from './bundle.mjs'

const {planShadedFrontage,generate,makeRoad,makeBuilding,fresh,valid,auditDistrict,SceneIndex}=bundle(`
 export {planShadedFrontage} from './src/shaded-frontage'
 export {generate,makeRoad,makeBuilding} from './engine/index'
 export {fresh,valid} from './src/model'
 export {auditDistrict} from './src/district-audit'
 export {SceneIndex} from './src/spatial'
`)
const pt=(x,z,y=64)=>({x,y,z})
const scene=(...objects)=>({...fresh(),objects})

test('street rows follow either curb without covering lamps or sidewalks, in every compass direction',async()=>{
 for(const [dx,dz] of [[1,0],[0,-1],[-1,0],[0,1]]){
  const start=pt(3000,-5045,73),point=d=>pt(start.x+dx*d,start.z+dz*d,start.y)
  const r=makeRoad('road',[start,point(42),point(110)],{width:dx?6:7,sidewalk:2,lamps:true,lampSpacing:9})
  const p=scene(r),before=structuredClone(p)
  const row=planShadedFrontage(r,{count:4,gap:0},p)
  assert.deepEqual(p,before)
  assert.equal(row.buildings.length,4)
  assert.ok(row.trees.length>=8)
  const occupied=new Set(),lampBases=[]
  generate([r],(x,y,z)=>{
   occupied.add([x,y,z].join())
   if(y===start.y+1)lampBases.push({x,z})
  })
  for(const t of row.trees)
   assert.ok(lampBases.every(p=>Math.hypot(t.x-p.x,t.z-p.z)>2))
  for(const o of row.items){
   valid(o)
   generate([o],(x,y,z)=>assert.ok(!occupied.has([x,y,z].join()),o.name+' covers road at '+[x,y,z]))
  }
  p.objects.push(...row.items)
  const audit=await auditDistrict({project:p,index:new SceneIndex(p.objects)},{ids:row.buildings.map(b=>b.id)})
  assert.equal(audit.summary.pass,4)
  assert.deepEqual(audit.issues,[])
 }
})

test('aprons, awnings, crossings and existing buildings reserve a full plot, a protected crown skips only the tree',()=>{
 const r=makeRoad('axis',[pt(0,0),pt(250,0)])
 const crossing=makeRoad('cross',[pt(37,-40),pt(37,30)])
 const existing=makeBuilding('old',55,64,-22,{style:'residential'})
 const p=scene(r,crossing,existing)
 const protectedCell={id:'sign',name:'招牌',minX:12,maxX:12,minY:68,maxY:68,minZ:-9,maxZ:-9}
 p.zones.push(protectedCell)
 const row=planShadedFrontage(r,{count:2,side:'left'},p)
 assert.equal(row.skipped,3)
 assert.equal(row.buildings[0].x,78)
 assert.match(row.warnings.join(''),/保护区/)
 assert.match(row.warnings.join(''),/其他道路/)
 assert.match(row.warnings.join(''),/已有建筑/)

 const canopy={...protectedCell,minX:4,maxX:4,minZ:-3,maxZ:-3,minY:73,maxY:73}
 p.zones=[canopy]
 const next=planShadedFrontage(r,{count:1,side:'left'},p)
 assert.equal(next.buildings[0].x,0)
 assert.ok(next.trees.length>0&&next.trees.length<3)
 generate(next.items,()=>assert.fail('protected crown'),canopy)
 const short=planShadedFrontage(r,{count:1,side:'left',trees:false,setback:2},p)
 assert.equal(short.trees.length,0)
 assert.equal(short.buildings.length,1)
 assert.equal(short.buildings[0].z,next.buildings[0].z+5)
 const previous=planShadedFrontage(r,{count:1,side:'left',setback:6},p)
 assert.equal(previous.buildings[0].z,next.buildings[0].z+1)
 assert.deepEqual(previous.trees,next.trees)
})

test('unsupported streets and cramped layouts give a specific message',()=>{
 const preview=(r,o={})=>planShadedFrontage(r,o,scene(r))
 const line=[pt(0,0),pt(90,0)]
 for(const end of [pt(99,1),pt(100,0,65),pt(0,0)])assert.throws(()=>preview(makeRoad('r',[...line,end])),/普通直路/)
 assert.throws(()=>preview(makeRoad('r',line,{sidewalk:1})),/人行道/)
 const r=makeRoad('r',line)
 assert.throws(()=>preview(r,{floors:8}),/5–7/)
 assert.throws(()=>preview(r,{setback:4}),/5–12/)
 assert.throws(()=>preview(r,{setback:1,trees:false}),/2–12/)
})
