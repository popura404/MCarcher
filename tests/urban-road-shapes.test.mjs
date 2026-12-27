import test from 'node:test'
import assert from 'node:assert/strict'
import {bundle} from './bundle.mjs'
import {flatSite,planningContext} from './fixtures/planning.mjs'

const {planDistrict,fresh,makeRoad,design}=bundle(`
 export {planDistrict} from './src/urban/plan'
 export {fresh,design} from './src/model'
 export {makeRoad} from './engine/index.ts'
`)
const area=flatSite().area
const pt=(x,z)=>({x:x||0,y:64,z:z||0})
const key=p=>[p.x,p.z].join()
const plan=(project,connections,params={})=>planDistrict(planningContext({project}),{area,connections,counts:{},spacing:0,...params})

// Confirm the rendered carriageway as well as the planner's topology.
function reachable(objects,from,to,obstacles=[]){
 const cells=new Set(),emit=(x,y,z)=>{
  for(const b of obstacles)assert.ok(x<b.minX||x>b.maxX||z<b.minZ||z>b.maxZ)
 }
 emit.roadSurface=p=>{if(p.y===64&&p.kind==='lane')cells.add(key(p))}
 design(objects,emit,area)
 const q=[from]
 assert.ok(cells.delete(key(from)))
 for(let n=0;n<q.length;n++){
  const {x,z}=q[n]
  if(key(q[n])===key(to))return
  for(const p of [pt(x-1,z),pt(x+1,z),pt(x,z-1),pt(x,z+1)])
   if(cells.delete(key(p)))q.push(p)
 }
 assert.fail('接点间车道不连续')
}

test('两处正交拐角受阻时，11 种斜向的实际车道连续且路缘不进入禁建带',async()=>{
 const project=fresh()
 for(const deg of [5,15,22.5,30,45,60,75,85,117,135,162]){
  const x=Math.round(75*Math.cos(deg*Math.PI/180)),z=Math.round(75*Math.sin(deg*Math.PI/180))
  const a=pt(-x,-z),b=pt(x,z)
  const noBuild=[[x,-z],[-x,z]].map(([x,z])=>({...area,minX:x-2,maxX:x+2,minZ:z-2,maxZ:z+2}))
  const c=await plan(project,[a,b],{noBuild})
  assert.ok(c.ready,deg+'° '+JSON.stringify(c.issues))
  assert.deepEqual(c.network.roads[0].road.points,[a,b])
  assert.deepEqual(c.network.deadEnds,[a,b])
  reachable(c.items,a,b,noBuild)
 }
})

test('既有 48 段闭合环路从 12 个方向接入，不改环路，不把接点当断头路',async()=>{
 const project=fresh()
 const circle=Array.from({length:49},(_,i)=>pt(Math.round(44*Math.cos(Math.PI*i/24)),Math.round(44*Math.sin(Math.PI*i/24))))
 project.objects=[makeRoad('circle',circle,{name:'既有环路'})]
 const old=structuredClone(project.objects)
 for(const i of [0,2,4,6,10,12,15,21,27,31,38,43]){
  const a=circle[i],b=pt(2*a.x,2*a.z)
  const c=await plan(project,[{...a,roadId:'circle'},b])
  assert.ok(c.ready)
  assert.deepEqual(c.network.roads[0].dependsOn,['circle'])
  assert.deepEqual(c.network.joins.map(key),[key(a)])
  assert.deepEqual(c.network.deadEnds,[b])
  reachable([...project.objects,...c.items],circle[(i+24)%48],b)
  assert.deepEqual(project.objects,old)
 }
 const over=await plan(project,[{...circle[6],y:77,roadId:'circle'},pt(66,66)])
 assert.ok(!over.ready&&over.issues.some(i=>i.code==='ROAD_JOIN'))
})

test('接续既有断头路保留外端，支路遇到边界后独立标记尽端',async()=>{
 const project=fresh(),tip=pt(-16,0),end=pt(66,0),origin=pt(-96,0)
 project.objects=[makeRoad('stub',[origin,tip])]
 const c=await plan(project,[{...tip,roadId:'stub'},end],{spacing:54})
 assert.ok(c.ready)
 assert.ok(c.network.joins.some(p=>key(p)===key(tip)))
 assert.ok(c.network.deadEnds.some(p=>key(p)===key(end)))
 assert.ok(c.network.deadEnds.length>1)
 const tips=c.network.deadEnds.map(key)
 assert.equal(tips.length,new Set(tips).size)
 assert.ok(!c.network.joins.some(p=>tips.includes(key(p))))
 for(const p of c.network.deadEnds)reachable([...project.objects,...c.items],origin,p)
})
