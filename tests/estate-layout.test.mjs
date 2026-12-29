import assert from 'node:assert/strict'
import test from 'node:test'
import {bundle} from './bundle.mjs'

const {estateLayout,preferredGap,makeRoad,generate,buildingEntrances,cost,districtSpec,fresh}=bundle(`
 export {estateLayout} from './src/estate/layout'
 export {preferredGap} from './src/estate/grid'
 export {makeRoad,generate,buildingEntrances} from './engine/index.ts'
 export {cost} from './src/design-limits'
 export {districtSpec} from './src/urban/spec'
 export {fresh} from './src/model'
`)

function sample({n=6,sx=96,sz=72,side='south',offset=0,layout='rows',height=2,width=17,depth=17,crowding=45,minGap,greenReservePercent=15}={}){
 const minX=-Math.floor(sx/2),maxX=minX+sx-1,minZ=-Math.floor(sz/2),maxZ=minZ+sz-1
 const horizontal=side==='north'||side==='south'
 const cross=side==='north'?minZ-11:side==='south'?maxZ+11:side==='east'?maxX+11:minX-11
 const points=[-200,200].map(i=>horizontal?{x:i,z:cross,y:64}:{x:cross,y:64,z:i})
 const road=makeRoad('public-'+side,points,{width:7,sidewalk:3,lamps:false})
 const spec={area:{minX:minX-10,maxX:maxX+10,minZ:minZ-10,maxZ:maxZ+10,minY:-64,maxY:319},counts:{residential:n},seed:1997,
  estate:{version:1,key:'qingyin',boundary:{minX,maxX,minZ,maxZ},layout,crowding,minGap,
   building:{width,depth,floors:6,plinthHeight:height},wall:{height:3,postEvery:6},
   gates:[{key:'main',side,offset:offset-(horizontal?minX:minZ),width:7,targetRoadIds:[road.id]}],greenReservePercent}}
 return {road,spec,run:()=>estateLayout(districtSpec({...fresh(),objects:[road]},spec),64,road)}
}

test('B01–02 · all quotas fit the large lot exactly and form balanced groups',()=>{
 for(let n=1;n<=32;n++){
  const {run}=sample({n,sx:224,sz:192}),q=run()
  const ids=q.items.filter(o=>o.kind==='building').map(o=>o.id)
  assert.equal(new Set(ids).size,n)
  assert.deepEqual(q.groups.flat(),ids)
  const sizes=q.groups.map(g=>g.length)
  assert.equal(sizes.length,Math.ceil(n/8))
  assert.ok(Math.max(...sizes)<=8&&Math.min(...sizes)>=(n===1?1:2))
  assert.ok(Math.max(...sizes)-Math.min(...sizes)<=1)
  if(n===9)assert.deepEqual(sizes,[5,4])
  if(n===17)assert.deepEqual(sizes,[6,6,5])
  if(n===32)assert.deepEqual(sizes,[8,8,8,8])
 }
})

test('B03/B06 · relocating the opening only replaces the gate-side wall and connector',()=>{
 const a=sample().run(),b=sample({offset:8}).run()
 assert.deepEqual(a,sample().run())
 assert.deepEqual(a.target,{x:0,y:65,z:40})
 assert.deepEqual(b.target,{x:8,y:65,z:40})
 assert.deepEqual([a.metrics.rows,a.metrics.columns],[2,3])
 assert.deepEqual(a.items.map(o=>o.id),b.items.map(o=>o.id))
 const changed=a.items.filter((o,i)=>JSON.stringify(o)!==JSON.stringify(b.items[i]))
 assert.deepEqual(changed.map(o=>o.id),['wall-south','path-gate'])
 for(const [q,mid] of [[a,0],[b,8]]){
  const wall=new Set()
  generate(q.items,(x,y,z)=>{if(z===35&&y>=65)wall.add([x,y].join())})
  for(let x=-48;x<=47;x++)for(let y=65;y<=67;y++)
   assert.equal(wall.has([x,y].join()),Math.abs(x-mid)>3)
 }
})

test('B04 · fixed bounds report width and depth deficits without dropping homes',()=>{
 const {spec,run}=sample({n:12,sx:75,sz:61,minGap:3})
 const before=structuredClone(spec)
 assert.throws(run,/12 栋.*4 列.*宽 81.*宽差 6、深差 14/)
 assert.deepEqual(spec,before)
 assert.throws(sample({greenReservePercent:70}).run,/绿地/)
})

test('B06 · openings reserve independent posts and stay clear of thick corners',()=>{
 const {spec,run}=sample()
 const gate=spec.estate.gates[0]
 for(const width of [1,2,4,16,17]){
  gate.width=width
  assert.throws(run,/净宽/)
 }
 gate.width=7
 for(const offset of [4,91,-1,12.5,'48']){
  gate.offset=offset
  assert.throws(run,/位置/)
 }
 gate.offset=5
 const q=run()
 assert.equal(q.target.x,-43)
 for(const thickness of [0,4,1.5]){
  spec.estate.wall.thickness=thickness
  assert.throws(run,/厚度/)
 }
 spec.estate.wall.thickness=3
 gate.offset=6
 assert.throws(run,/转角/)
 gate.offset=7
 const second={...gate,key:'other',offset:15}
 spec.estate.gates.push(second)
 assert.throws(run,/重叠/)
 second.offset++
 assert.equal(run().targets.length,2)
 second.side='north'
 assert.throws(run,/未找到指定人行道/)
 second.side='south'
 second.targetRoadIds=['other']
 assert.throws(run,/指定.*普通道路/)
 second.targetRoadIds=gate.targetRoadIds
 second.key=gate.key
 assert.throws(run,/重复/)
 second.key='other'
 gate.required=second.required=false
 assert.throws(run,/必达/)
 gate.required=true
 spec.estate.gates.push(...[27,40,53].map(offset=>({...gate,key:'g'+offset,offset})))
 assert.throws(run,/1–4/)
})

test('B06 · four independent openings penetrate the complete ring, with no duplicate paving',()=>{
 for(const side of ['south','north','east','west'])for(const t of [1,2,3]){
  const {spec,run,road}=sample({n:1,sx:96,sz:96,side})
  const e=spec.estate
  e.wall.thickness=t
  e.gates=[61,11,84,27].map((offset,i)=>({...e.gates[0],key:'g'+i,width:[7,15,5,3][i],offset,required:i!==1}))
  const a=run()
  assert.equal(a.wallIds.length,4)
  assert.equal(a.pathIds.length,2)
  assert.deepEqual(a.target,a.targets[0])
  const wall=new Map(),surface=new Map()
  for(const o of [...a.items,road])generate([o],(x,y,z,state)=>{
   if(a.wallIds.includes(o.id)){
    const key=[x,y,z].join()
    assert.ok(!wall.has(key),key)
    wall.set(key,state)
   }
   if(y===64){
    const key=[x,z].join()
    assert.ok(!surface.has(key),key)
    surface.set(key,o.id)
   }
  })
  const horizontal=side==='north'||side==='south',sign=side==='north'||side==='west'?-1:1
  const edge=sign<0?-48:47
  function point(offset,d){
   const u=offset-48,v=edge+sign*d
   return {x:horizontal?u:v,z:horizontal?v:u}
  }
  assert.deepEqual(a.targets,e.gates.map(g=>({...point(g.offset,5),y:65})))
  for(const {offset,width} of e.gates){
   const r=width>>1
   for(let u=-r-1;u<=r+1;u++)for(let d=1-t;d<=0;d++){
    const {x,z}=point(offset+u,d)
    for(let y=65;y<=67;y++)assert.equal(wall.get([x,y,z].join()),Math.abs(u)>r?'minecraft:stone_bricks':undefined)
   }
   for(let u=-1;u<=1;u++)for(let d=-t;d<=5;d++){
    const {x,z}=point(offset+u,d)
    const owner=surface.get([x,z].join())
    assert.ok(d===5?owner===road.id:a.pathIds.includes(owner))
   }
  }
  const inside=96-2*t
  assert.equal(wall.size,(96*96-inside*inside-t*(7+15+5+3))*3)
  let free=0
  for(let x=-48+t;x<48-t;x++)for(let z=-48+t;z<48-t;z++)if(!surface.has([x,z].join()))free++
  assert.equal(a.metrics.greenPercent,100*free/(96*96))
  e.gates[2].offset-=8
  const b=run()
  assert.deepEqual(a.items.filter((o,i)=>JSON.stringify(o)!==JSON.stringify(b.items[i])).map(o=>o.id),
   ['wall-'+side,'path-gate'])
  const closed=new Set()
  generate(b.items.filter(o=>b.wallIds.includes(o.id)),(x,y,z)=>closed.add([x,y,z].join()))
  for(let d=1-t;d<=0;d++)for(let i=-2;i<=2;i++){
   const {x,z}=point(84+i,d)
   assert.ok(closed.has([x,65,z].join()))
  }
 }
})

test('B06 · road bends give each gate its own stop, in declaration order',()=>{
 const {run,spec,road}=sample({offset:24})
 road.points=[[-200,46],[-8,46],[8,49],[200,49]].map(([x,z])=>({x,z,y:64}))
 spec.estate.gates.push({...spec.estate.gates[0],key:'west',offset:24})
 const a=run()
 assert.deepEqual(a.targets,[{x:24,y:65,z:43},{x:-24,y:65,z:40}])
 spec.estate.gates.reverse()
 assert.deepEqual(run().targets,a.targets.slice().reverse())
 spec.area.maxZ=41
 assert.throws(run,/main.*人行道/)
})

test('B06/B12 · longest edge, corner ownership, wall volume and solid porch cost',()=>{
 const {spec,run}=sample({n:32,sx:1024,sz:46,height:4})
 Object.assign(spec.area,{minX:-512,maxX:511})
 spec.estate.gates[0].width=15
 spec.estate.wall.height=12
 const q=run()
 const walls=q.items.filter(o=>q.wallIds.includes(o.id))
 const cells=new Set()
 generate(walls,(x,y,z)=>{
  assert.ok(x===-512||x===511||z===-23||z===22)
  assert.ok(y>=65&&y<=76)
  assert.ok(z!==22||Math.abs(x)>7)
  cells.add([x,y,z].join())
 })
 assert.equal(cells.size,(2*1024+2*44-15)*12)
 assert.equal(walls.reduce((sum,o)=>sum+cost(o),0),cells.size)
 const house=q.items[0]
 // Floor and roof volume, four full foundation layers, then the exterior
 // platform and four descending stair runs including all solid backing.
 assert.equal(cost(house),17*17*(6*5+3+4)+5*2*5+3*(5+4+3+2))
 spec.area.minX--
 assert.throws(run,/1024/)
})

test('B05 · crowding is monotone, respects minimum clearance and preserves coverage',()=>{
 assert.equal(preferredGap(0),30)
 assert.equal(preferredGap(100),1)
 for(let c=1;c<=100;c++)assert.ok(preferredGap(c)<=preferredGap(c-1))
 let previous=Infinity
 for(const crowding of [0,15,16,35,36,55,56,75,76,90,91,100]){
  const {metrics,items}=sample({crowding,minGap:5}).run()
  assert.ok(metrics.minGap>=5&&metrics.minGap<=previous)
  previous=metrics.minGap
  assert.equal(metrics.coverage.toFixed(2),'25.09')
  assert.equal(metrics.floorRatio.toFixed(2),'1.51')
  assert.equal(items.filter(o=>o.kind==='building'&&o.floors===6&&o.y===66).length,6)
 }
})

test('B03/B09 · the connector ends at the first actual sidewalk, including the selection edge',()=>{
 const {spec,road,run}=sample()
 spec.area.maxZ=39
 assert.equal(run().target.z,40)
 spec.area.maxZ=38
 assert.throws(run,/人行道/)
 spec.area.maxZ=54
 road.points.forEach(p=>p.y++)
 assert.throws(run,/同高/)
 road.points.forEach(p=>p.y--)
 road.points[1].x=-4
 assert.throws(run,/人行道/)
 road.points[1].x=200
 road.lamps=true
 road.points[0].x=-6
 assert.throws(run,/路灯/)
 road.lamps=false
 road.sidewalk=0
 assert.throws(run,/人行道/)
})

test('B03 · all four rotations, even footprints and staggered rows have disjoint actual ownership',()=>{
 for(const side of ['north','south','west','east'])for(const height of [0,4]){
  const sx=124,sz=106
  const {run,road,spec}=sample({sx,sz,side,n:9,height,layout:'staggered',width:16,depth:13,crowding:100})
  const q=run(),owners=new Map()
  for(const o of [road,...q.items]){
   generate([o],(x,y,z)=>{
    const key=[x,z].join()
    if(owners.has(key))assert.equal(owners.get(key),o.id,key)
    owners.set(key,o.id)
   },{minY:64,maxY:65})
  }
  const homes=q.items.filter(o=>o.kind==='building')
  for(const b of homes){
   const [{x,z,dx,dz}]=buildingEntrances(b)
   for(let lane=-1;lane<=1;lane++){
    const key=[x+dx*(height+3)+lane*dz,z+dz*(height+3)-lane*dx].join()
    assert.ok(q.pathIds.includes(owners.get(key)),key)
   }
  }
  let free=0
  const {minX,maxX,minZ,maxZ}=spec.estate.boundary
  for(let x=minX+1;x<maxX;x++)for(let z=minZ+1;z<maxZ;z++)if(!owners.has([x,z].join()))free++
  assert.equal(q.metrics.greenPercent,free*100/(sx*sz))
 }
})
