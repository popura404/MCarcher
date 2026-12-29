import test from 'node:test'
import assert from 'node:assert/strict'
import {bundle} from './bundle.mjs'
import {estateSite,context} from './fixtures/estate.mjs'
import {fourGates} from './fixtures/neighborhood.mjs'

const {planDistrict,districtSpec,districtProject,savedEstates,serialize,parseProject,initialView}=bundle(`
 export {planDistrict} from './src/urban/plan'
 export {districtSpec} from './src/urban/spec'
 export {districtProject} from './src/urban/stage'
 export {savedEstates} from './src/estate/spec'
 export {serialize,parseProject,initialView} from './src/model'
`)

const save=p=>serialize(p,initialView())
const sides=c=>c.spec.estate.gates.map(g=>[g.side,g.offset])
async function preview({project,spec}){
 const before=structuredClone(spec)
 const c=await planDistrict(context(project),spec)
 assert.deepEqual(spec,before)
 assert.ok(c.ready,JSON.stringify(c.issues))
 assert.equal(c.access.passed,6)
 return c
}

// One ordinary road provides both south and east sidewalks. The east
// approach has four non-public cells and the south approach has eleven.
function bent(x=58,z=53){
 const f=estateSite()
 Object.assign(f.spec.area,{maxX:88,maxZ:74})
 f.road.points=[{x:-45,y:64,z},{x,y:64,z},{x,y:64,z:-29}]
 f.spec.estate.gates=[{key:'entry',side:'auto',width:7,targetRoadIds:[f.road.id]}]
 return f
}

test('B06 · 跨边选门优先接驳距离，等距时优先居中，省略门向仍选南面',async()=>{
 const f=bent(),c=await preview(f)
 assert.deepEqual(sides(c),[['east',36]])
 assert.deepEqual(c.estate.record.target,{x:52,y:65,z:0})
 const [g]=f.spec.estate.gates
 delete g.side
 assert.deepEqual(sides(await preview(f)),[['south',48]])
 const tie=bent(58,46)
 assert.deepEqual(sides(await preview(tie)),[['south',48]])
 tie.road.points.reverse()
 assert.deepEqual(sides(await preview(tie)),[['south',48]])
 // The east sidewalk is now equally near, but its only clear landing
 // points are off centre. With no south obstruction it loses the tie.
 tie.road.points[0].z=20
 assert.deepEqual(sides(await preview(tie)),[['south',48]])
 tie.road.points[1].z=53
 tie.road.points[2].z=53
 const nearer=await preview(tie)
 assert.equal(nearer.spec.estate.gates[0].side,'east')
 assert.ok(nearer.estate.record.target.z>0)
})

test('B06 · 自动方向保留手填偏移，避开外部禁建区并为同边固定门保留门柱',async()=>{
 const f=bent(),[g]=f.spec.estate.gates
 g.offset=78 // valid only on the long wall
 assert.deepEqual(sides(await preview(f)),[['south',78]])
 g.offset=36
 f.spec.estate.gates.push({...g,key:'fixed',side:'east'})
 assert.deepEqual(sides(await preview(f)),[['south',36],['east',36]])
 f.spec.estate.gates.pop()
 delete g.offset
 f.spec.noBuild=[{minX:49,maxX:51,minY:64,maxY:66,minZ:-36,maxZ:35}]
 assert.deepEqual(sides(await preview(f)),[['south',48]])
 delete f.spec.noBuild
 f.spec.estate.gates.push({...g,key:'other'})
 assert.deepEqual(sides(await preview(f)),[['east',36],['east',27]])
})

test('B06/T03 · 四门各自认路，重开只读实际方位，原接驳受阻也不能重新选边',async()=>{
 const f=fourGates()
 for(const g of f.spec.estate.gates){
  g.side='auto'
  delete g.offset
 }
 const c=await preview(f)
 assert.deepEqual(sides(c),[['south',48],['east',36],['west',36],['north',48]])
 assert.deepEqual(c.estate.record.targets,[[0,40],[52,0],[-52,0],[0,-40]].map(([x,z])=>({x,y:65,z})))
 assert.ok(c.estate.evidence.gates.every(g=>g.status==='pass'))
 const data=save(districtProject(f.project,c)),p=parseProject(data)
 const [{area,revisit}]=savedEstates(p)
 const again=await preview({project:p,spec:{area,revisit}})
 assert.deepEqual(sides(again),sides(c))
 assert.equal(again.batches.length,0)
 const invalid=JSON.parse(data)
 invalid.estates[0].spec.estate.gates[0].side='auto'
 assert.throws(()=>parseProject(JSON.stringify(invalid)),/新建/)
 assert.throws(()=>districtSpec(p,{...c.spec,revisit,estate:f.spec.estate}),/新建/)
 const k=bent(),built=await preview(k)
 const q=parseProject(save(districtProject(k.project,built)))
 q.objects.find(o=>o.id===k.road.id).points.pop()
 const [saved]=savedEstates(q)
 const blocked=await planDistrict(context(q),{area:saved.area,revisit:saved.revisit})
 assert.equal(blocked.ready,false)
 assert.deepEqual(sides(blocked),[['east',36]])
 assert.throws(()=>districtProject(q,blocked))
})

test('B06/B11 · 不借用其他道路、不越选区，门距无解或穷尽组合预算时不写工程',()=>{
 const f=fourGates(),{spec,project}=f
 const g={key:'main',side:'auto',targetRoadIds:['east'],offset:78,width:7}
 spec.estate.gates=[g]
 const before=save(project)
 assert.throws(()=>districtSpec(project,spec),/自动院门/)
 g.offset=36
 spec.area.maxX=50
 assert.throws(()=>districtSpec(project,spec),/自动院门/)
 spec.area.maxX=51
 assert.deepEqual(districtSpec(project,spec).estate.gates.map(g=>g.side),['east'])
 spec.estate.gates.push({...g,key:'second',offset:39})
 assert.throws(()=>districtSpec(project,spec),/自动院门/)
 assert.equal(save(project),before)
 const tight=estateSite()
 tight.road.points=[-20,20].map(x=>({x,y:64,z:46}))
 tight.spec.estate.gates=Array.from({length:4},(_,i)=>({
  side:'auto',key:'gate-'+i,width:15,targetRoadIds:[tight.road.id]
 }))
 const scene=save(tight.project),input=structuredClone(tight.spec)
 assert.throws(()=>districtSpec(tight.project,tight.spec),/组合超过搜索预算/)
 assert.deepEqual(tight.spec,input)
 assert.equal(save(tight.project),scene)
})
