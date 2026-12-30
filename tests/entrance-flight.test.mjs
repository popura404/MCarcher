import test from 'node:test'
import assert from 'node:assert/strict'
import {bundle} from './bundle.mjs'
import {context} from './fixtures/estate.mjs'

const api=bundle(`
 export {makeBuilding,makeRoad,generate,entranceReach,porchParts} from './engine/index.ts'
 export {fresh,serialize,parseProject,initialView,design} from './src/model'
 export {entryGroups} from './src/district-entry'
 export {auditDistrict} from './src/district-audit'
 export {compileBoxes} from './src/structure'
 export {compile} from './src/compile-worker'
 export {proposal} from './src/planner'
`)

function house(plinthHeight,approach,rotation,opts={}){
 return api.makeBuilding('home',-18,64+plinthHeight,-12,{style:'residential',width:17,depth:17,rotation,
  entranceDesign:{plinthHeight,porch:{approach,canopy:true,rails:true,...opts}}})
}
function scene(b){
 const {door,outside}=api.entryGroups(b)[0].lanes[0]
 const dx=outside.x-door.x,dz=outside.z-door.z,r=api.entranceReach(b)+10
 const road=api.makeRoad('road',[-28,28].map(t=>({x:door.x+r*dx+t*dz,y:64,z:door.z+r*dz-t*dx})),{width:7,sidewalk:3,lamps:false})
 return {...api.fresh(),objects:[road,b]}
}
const audit=p=>api.auditDistrict(context(p),{ids:['home'],includePath:true,radius:48})
const key=(x,y,z)=>[x,y,z].join()
test('扩展入口 · 四向折返与半砖坡道从真实门廊到人行道，平台两侧有栏杆和雨棚',async()=>{
 for(const mode of ['switchback','ramp'])for(const angle of [0,90,180,270])for(const h of [1,2,3,4]){
  if(h===1&&mode==='switchback')continue
  const b=house(h,mode,angle),p=scene(b)
  const q=api.parseProject(api.serialize(p,api.initialView()))
  const report=await audit(q)
  assert.equal(report.summary.pass,1,JSON.stringify({mode,h,angle,issues:report.issues}))
  const {run}=api.entryGroups(b)[0].lanes[0]
  const cells=new Map()
  api.generate([b],(x,y,z,state)=>cells.set(key(x,y,z),state))
  const states=[...cells.values()]
  assert.ok(states.some(s=>s.includes('iron_bars')))
  assert.ok(states.some(s=>s.includes('smooth_stone_slab')))
  assert.ok(run.every(({x,y,z},i)=>!i||Math.abs(x-run[i-1].x)+Math.abs(z-run[i-1].z)===1))
  const steps=run.slice(0,-1).map(({x,y,z})=>cells.get(key(x,y-1,z)))
  if(mode==='ramp')assert.equal(steps.filter(s=>s.includes('slab')).length,h*2)
  else assert.equal(new Set(steps.filter(s=>s.includes('stairs'))).size,2)
  assert.equal(run.at(-1).y,65)
  assert.equal(report.buildings[0].roadId,'road')
  const foot=run.at(-1)
  assert.ok(!cells.has(key(foot.x,64,foot.z)))
 }
})
test('扩展入口 · 未知、遮挡和同材质覆盖不能借用原坡道的半砖通行证据',async()=>{
 for(const mode of ['switchback','ramp']){
  const b=house(4,mode,0),p=scene(b),{run}=api.entryGroups(b)[0].lanes[0]
  for(const i of [2,4,run.length-2]){
   const {x,y,z}=run[i]
   const states=new Map()
   api.generate([b],(x,y,z,state)=>states.set(key(x,y,z),state))
   for(const [dy,state] of [[1,'minecraft:bricks'],[-1,states.get(key(x,y-1,z))],[-1,'mod:unknown']]){
    const blocker=api.compileBoxes('post',{x,y:y+dy,z},'遮挡',[[0,0,0,0,0,0,state]],{cells:0,writes:0,volume:0})
    const check=await audit({...p,objects:[...p.objects,blocker]})
    assert.equal(check.summary.pass,0,JSON.stringify({mode,i,dy,state}))
   }
  }
 }
 assert.throws(()=>house(1,'switchback',0),/折返/)
 assert.throws(()=>house(0,'ramp',0),/坡道/)
 assert.throws(()=>house(3,'spiral',0),/梯段/)
 assert.throws(()=>house(3,'ramp',0,{stairWidth:5}),/两侧/)
})
