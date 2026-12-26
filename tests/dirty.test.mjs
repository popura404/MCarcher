import {bundle} from './bundle.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
const {changedTiles,makeBuilding,makeRoad,generate,shift,pt}=bundle("export * from './src/dirty';export * from './src/model';export {makeRoad,makeBuilding,generate} from './engine/index.ts'")
test('long diagonal and distant linked road edits leave remote buildings untouched',()=>{
 const road=makeRoad('r',[pt(-999999,0,-999999),pt(999999,0,999999)])
 const end=makeRoad('s',[pt(0,0,30),pt(20,0,35)])
 const items=Array.from({length:20000},(_,i)=>makeBuilding(String(i),i*20,64,800))
 const hit=changedTiles([road,...items,end],[{...road,width:15},...items,shift(end,0,0,40)])
 assert(hit(-1100,-1100))
 assert(hit(0,2)&&hit(0,4))
 assert(!hit(-80,100))
 assert(!hit(0,50))
})
test('all touched chunks and neighbors are dirty for old and new geometry and visibility',()=>{
 const road=makeRoad('road',[pt(-172,4,-76),pt(187,22,352),pt(180,32,400)],{width:8,lamps:true,sidewalk:3})
 const asset=makeBuilding('store',-16,65,-16)
 const prev=[road,asset],next=[shift(road,30,0,-50),{...asset,hidden:true}]
 const hit=changedTiles(prev,next)
 const chunks=new Set()
 generate([...prev,next[0]],(x,y,z)=>{for(const dx of [-1,0,1])for(const dz of [-1,0,1])chunks.add([(x+dx)>>4,(z+dz)>>4].join())})
 for(const key of chunks)assert(hit(...key.split(',').map(Number)),key)
})
test('moving a node preserves cold upstream tiles and invalidates downstream stripe or lamp phases only when needed',()=>{
 const road=makeRoad('route',Array.from({length:2001},(_,i)=>pt((i-1000)*8,64,0)),{markings:true,lamps:false,sidewalk:2})
 const moved={...road,points:road.points.slice()}
 moved.points[1000]=pt(0,64,7)
 const hit=changedTiles([road],[moved])
 assert.ok(hit(0,0)&&hit(400,0))
 assert.ok(!hit(-400,0))
 for(const [lamps,markings] of [[false,false],[true,false],[false,true]]){
  const hit=changedTiles([{...road,lamps,markings}],[{...moved,lamps,markings}])
  assert.equal(hit(400,0),lamps||markings)
 }
 const raised={...road,points:road.points.slice()}
 raised.points[1000]=pt(0,68,0)
 const local=changedTiles([road],[raised])
 assert(local(0,0)&&!local(400,0)&&!local(-400,0))
 const renamed=changedTiles([road],[{...road,name:'新名称'}])
 assert(!renamed(0,0))
 const wide=changedTiles([road],[{...raised,width:25}])
 assert(wide(400,0)&&wide(-400,0))
})
test('local invalidation covers all changed blocks and their immediate neighbours',()=>{
 const points=[pt(-168,64,0),pt(-95,64,2),pt(-20,64,2),pt(9,65,-8),pt(20,65,2),pt(92,64,27),pt(152,64,42)]
 for(const [lamps,markings] of [[false,false],[true,false],[false,true]]){
  const road=makeRoad('r',points,{width:8,lamps,markings,sidewalk:0,foundation:2,clearance:4})
  for(const index of [0,3,6]){
   const next={...road,points:points.slice()}
   next.points[index]={...points[index],z:points[index].z+13,y:69}
   const hit=changedTiles([road],[next])
   const blocks=r=>{const map=new Map();generate([r],(x,y,z,s)=>map.set([x,y,z].join(),s));return map}
   const a=blocks(road),b=blocks(next),chunks=new Set()
   for(const key of new Set([...a.keys(),...b.keys()]))if(a.get(key)!==b.get(key)){
    const [x,,z]=key.split(',').map(Number)
    for(const dx of [-1,0,1])for(const dz of [-1,0,1])chunks.add([(x+dx)>>4,(z+dz)>>4].join())
   }
   for(const q of chunks)assert(hit(...q.split(',').map(Number)),q)
  }
 }
})
