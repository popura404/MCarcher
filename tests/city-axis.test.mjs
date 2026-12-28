import assert from 'node:assert/strict'
import test from 'node:test'
import {bundle} from './bundle.mjs'
import {riverSite,planningContext} from './fixtures/planning.mjs'

const {fresh,makeRoad,bounds,design,parseProject,serialize,initialView,createGrid,gradedCells,
 planDistrict,replanDistrict,districtProject,objectDigest}=bundle(`
 export {fresh,bounds,design,parseProject,serialize,initialView} from './src/model'
 export {makeRoad} from './engine/index.ts'
 export {gradedCells} from './engine/graded.ts'
 export {createGrid} from './src/terrain/grid'
 export {planDistrict,replanDistrict} from './src/urban/plan'
 export {districtProject} from './src/urban/stage'
 export {objectDigest} from './src/city/revisit'
`)
const context=project=>planningContext({project})
const errors=c=>c.issues.filter(i=>i.level==='error')
const street=(c,id)=>c.network.roads.find(r=>r.id==='city-'+id)?.road
function accepted(ctx,c){
 assert.deepEqual(errors(c).slice(0,3),[])
 assert.ok(c.ready&&c.network.connected)
 assert.deepEqual(c.placed,c.spec.counts)
 assert.equal(c.access.passed,c.access.checked)
 assert.ok(c.city.routes.every(q=>q.reachable))
 return districtProject(ctx.project,c)
}

// Rotate the released C2 fixture independently, including the actual
// heightmap raster, the factory door, old streets and protected bank.
function formerSite(side){
 const s=riverSite()
 const map=p=>({x:500+side*p.z,y:p.y,z:-470-side*p.x})
 function box(b){
  const a=map({x:b.minX,z:b.minZ}),c=map({x:b.maxX,z:b.maxZ})
  return {...b,minX:Math.min(a.x,c.x),maxX:Math.max(a.x,c.x),minZ:Math.min(a.z,c.z),maxZ:Math.max(a.z,c.z)}
 }
 const {project,counts}=s
 project.zones=project.zones.map(box)
 project.objects=project.objects.map(o=>{
  if(o.kind==='road')return {...o,points:o.points.map(map)}
  const {minX:x,minZ:z}=box(bounds(o))
  if(o.kind==='building')return {...o,x,z,rotation:(360+o.rotation-side*90)%360}
  const width=o.depth,depth=o.width,heights=new Uint16Array(width*depth)
  for(let i=0;i<o.heights.length;i++){
   const p=map({x:o.x+i%o.width,z:o.z+Math.floor(i/o.width)})
   heights[(p.z-z)*width+p.x-x]=o.heights[i]
  }
  return {...o,x,z,width,depth,sourceWidth:width,sourceDepth:depth,heights}
 })
 const area=box(s.area)
 const connections=s.connections.map((p,i)=>({...map(p),roadId:i?'east':'west'}))
 const zoning={warehouse:side===1?'south':'north',residential:side===1?'north':'south'}
 const spec={area,connections,counts,zoning,city:{water:'existing'},keepIds:['old-building']}
 return {ctx:context(project),project,spec}
}

test('C2 · 南北向旧河两种朝向均保留河岸保护带、原入口和世界坐标分区，无多余桥',async()=>{
 for(const side of [1,-1]){
  const {ctx,spec,project}=formerSite(side)
  const c=await planDistrict(ctx,spec)
  const final=accepted(ctx,c)
  assert.equal(c.access.passed,33)
  assert.deepEqual(final.objects.slice(0,project.objects.length),project.objects)
  assert.equal(street(c,'bridge'),undefined)
  assert.ok(street(c,side===1?'east-1':'west-1'))
  for(const key of ['boulevard','promenade','main']){
   const r=street(c,key)
   assert.ok(Math.abs(r.points[0].z-r.points.at(-1).z)>300)
  }
  const green=project.zones[0]
  design(c.items,(x,y,z)=>{
   if(!(side===1?x>green.maxX:x<green.minX))assert.fail('越过受保护河岸 '+[x,y,z])
  })
  for(const l of c.lots)if(l.use&&spec.zoning[l.use]){
   assert.ok(spec.zoning[l.use]==='north'?l.bounds.maxZ< -470:l.bounds.minZ> -470)
  }
  assert.ok(c.city.routes.filter(q=>q.mode==='vehicle').every(q=>q.length>0))
 }
})

function crossing(side=1){
 const ox=391,oz=-173,project=fresh('南北向既有曲流')
 const area={minX:ox-144,minZ:oz-116,maxX:ox+143,maxZ:oz+115,minY:36,maxY:155}
 const width=48,depth=232,center=ox-side*20
 const x=center-24,z=area.minZ,heights=new Uint16Array(width*depth)
 for(let j=0;j<depth;j++)for(let i=0;i<width;i++){
  const d=Math.abs(x+i-center-Math.round(4*Math.sin((z+j-oz)/28)))
  heights[j*width+i]=Math.min(5,Math.max(0,d-6))*65535/5
 }
 project.objects.push({kind:'terrain',id:'river',name:'旧河床',x,y:64,z,width,depth,sourceWidth:width,sourceDepth:depth,
  heights,min:59,max:64,sea:63,water:true,invert:false,sampling:'nearest',material:'minecraft:moss_block'})
 const connections=[]
 function pin(id,dx,dz,w,h){
  const p={x:ox+dx,y:64,z:oz+dz}
  connections.push({...p,roadId:id})
  project.objects.push(makeRoad(id,[{...p,x:p.x+w,z:p.z+h},p],{width:7,sidewalk:2,lamps:false}))
 }
 pin('outer',72*side,103*side,0,32*side)
 pin('opposite',-131*side,12*side,-32*side,0)
 const spec={area,connections,counts:{warehouse:2,residential:2,shop:1},zoning:{warehouse:'north',residential:'south'},
  city:{water:'existing',biomes:true,beach:true,trees:8}}
 return {ctx:context(project),project,spec,ox,oz}
}
test('C2、C3、C4 · 双岸真实接点、跨河桥、疏化重开及删桥断路，逐格核验原河床',async()=>{
 const {ctx,project,spec}=crossing()
 const c=await planDistrict(ctx,spec),p=accepted(ctx,c)
 const bridge=street(c,'bridge'),pin=spec.connections[1]
 assert.equal(c.access.passed,5)
 assert.deepEqual(bridge.points[0],{x:pin.x,y:pin.y,z:pin.z})
 assert.ok(bridge.points.every(q=>q.z===pin.z))
 assert.ok(bridge.network.ports.some(q=>q.end==='external'&&q.x===pin.x&&q.z===pin.z))
 assert.ok(c.city.routes.some(q=>q.mode==='vehicle'&&q.roads.includes(bridge.id)))
 assert.ok(c.city.layers.some(l=>l.id==='city-bank')&&c.city.layers.some(l=>l.id==='city-trees'))
 const old=createGrid(project,spec.area),next=createGrid(p,spec.area)
 const wet=new Map()
 for(let x=spec.area.minX;x<=spec.area.maxX;x++)for(let z=spec.area.minZ;z<=spec.area.maxZ;z++){
  const col=old.column(x,z)
  if(col.water===null)continue
  wet.set([x,z].join(),col)
  assert.equal(next.biome(x,col.water,z),old.biome(x,col.water,z))
  for(let y=col.ground;y<=col.water;y++)assert.equal(next.block(x,y,z),old.block(x,y,z))
 }
 assert.ok(wet.size>3000)
 design(c.items,(x,y,z)=>{
  const water=wet.get([x,z].join())
  if(water&&y>=water.ground&&y<=water.water)assert.fail('覆盖既有河床或水源 '+[x,y,z])
 })
 const over=gradedCells([bridge]).filter(q=>wet.has([q.x,q.z].join()))
 assert.ok(over.length&&over.every(q=>q.structure==='bridge'&&q.y>=67))
 const sparse=await replanDistrict(ctx,c,{uses:['residential'],counts:{residential:1}})
 accepted(ctx,sparse)
 assert.deepEqual(sparse.network,c.network)
 const saved=parseProject(serialize(p,initialView()))
 const resumed=await planDistrict(context(saved),{area:spec.area,revisit:saved.cityPlans[0].links[0].id})
 accepted(context(saved),resumed)
 assert.deepEqual(resumed.items.map(objectDigest),c.items.map(objectDigest))
 const refused=await replanDistrict(ctx,c,{removeRoadIds:[bridge.id],rebuildAffected:true})
 assert.ok(errors(refused).some(i=>i.code==='ROAD_DEPENDENCY'&&i.id===bridge.id&&i.point.z===pin.z))
 assert.throws(()=>districtProject(project,refused),/未通过/)
})

test('C4 · 引桥不足时两岸均报告原世界的坐标、方向和道路编号',async()=>{
 for(const side of [1,-1]){
  const {ctx,spec,ox}=crossing(side)
  const pin=spec.connections[1]
  pin.x=ox-side*43
  ctx.project.objects[2].points[1].x=pin.x
  const result=await planDistrict(context(ctx.project),spec)
  const issue=errors(result).find(q=>q.code==='CITY_BRIDGE_APPROACH')
  assert.ok(!result.ready&&issue?.suggestion&&issue.id===pin.roadId)
  assert.equal(issue.message[0],side===1?'西':'东')
  assert.deepEqual(issue.point,{x:pin.x,y:pin.y,z:pin.z})
 }
})

test('C2 · 同岸共线接点直接复用集散路，无平行重叠道路',async()=>{
 const {project,spec,ox,oz}=crossing()
 project.objects.splice(1)
 const ctx=context(project)
 spec.connections=[72,130].map(dx=>({x:ox+dx,y:64,z:oz}))
 const result=await planDistrict(ctx,spec)
 accepted(ctx,result)
 assert.ok(!street(result,'bridge')&&!street(result,'link-1'))
 for(const id of ['connection-1','outbound']){
  const path=result.city.routes.find(q=>q.id===id)
  assert.ok(path.length>=58&&path.roads.includes('city-collector'))
 }
})
