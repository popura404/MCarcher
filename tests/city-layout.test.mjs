import assert from 'node:assert/strict'
import test from 'node:test'
import {bundle} from './bundle.mjs'
import {citySite,planningContext} from './fixtures/city.mjs'
import {riverSite} from './fixtures/planning.mjs'

const {cityLand,cityLayout,districtSpec,checkRoutes,createGrid,gradedCells,gradedRoad,validateAssemblies,
 projectFormat,parseProject,serialize,initialView,districtEntries,bounds,touches,expand}=bundle(`
 export {cityLand} from './src/city/land'
 export {cityLayout} from './src/city/layout'
 export {districtSpec} from './src/urban/spec'
 export {expand} from './src/urban/lots-fronts'
 export {checkRoutes} from './src/transport/graph'
 export {createGrid} from './src/terrain/grid'
 export {gradedCells,gradedRoad} from './engine/graded.ts'
 export {validateAssemblies,projectFormat} from './src/assembly-data'
 export {parseProject,serialize,initialView,bounds,touches} from './src/model'
 export {districtEntries} from './src/district-audit'
`)
const errors=result=>result.issues.filter(q=>q.level==='error')
const add=(project,...items)=>({...project,objects:project.objects.concat(items)})
const context=project=>planningContext({project})
async function terrain({project,spec:params}){
 const spec=districtSpec(project,params)
 const result=await cityLand(context(project),spec)
 assert.deepEqual(errors(result),[])
 return {spec,project:add(project,...result.layers.map(l=>l.item))}
}
async function layout({spec,project},variant=0,revision){
 const out=await cityLayout(context(project),spec,variant,{},revision)
 assert.deepEqual(errors(out),[])
 assert.deepEqual(out.placed,spec.counts)
 const next=add(project,...out.roads,...out.buildings)
 validateAssemblies(next.objects,projectFormat(next.objects))
 return {...out,spec,project,next}
}
function connected({next,spec,routes}){
 const paths=checkRoutes(next,createGrid(next,spec.area),routes)
 for(const p of paths){
  assert.equal(p.reachable,true,JSON.stringify([p.id,p.issues]))
  assert.equal(p.length,p.path.length-1)
  for(let i=1;i<p.path.length;i++){
   const {x,y,z}=p.path[i],a=p.path[i-1]
   assert.equal(Math.abs(a.x-x)+Math.abs(a.z-z),1)
   assert.ok(Math.abs(a.y-y)<=1)
  }
 }
 return paths
}
let baseline
const district=()=>baseline??=terrain(citySite()).then(site=>layout(site))

test('C1 · 设计河岸、实铺六级路网、厂门货运与住宅过街均在实际方块上贯通',async()=>{
 const sample=await district()
 const {project,next,spec,roads,buildings,routes,lots}=sample
 assert.deepEqual(new Set(roads.map(r=>r.network.grade)),new Set(['L2','L3','L4','L5','L6','L7']))
 assert.equal(buildings.length,32)
 assert.equal(routes.filter(r=>r.building&&r.mode==='freight').length,18)
 assert.equal(routes.filter(r=>r.building&&r.mode==='walk').length,14)
 assert.ok(routes.some(r=>r.mode==='freight'&&r.toRoad==='west'))
 const passes=connected(sample)
 const byId=new Map(routes.map((r,i)=>[r.building,passes[i]]))
 const promenade=roads.find(r=>r.network.grade==='L7')
 const avenue=roads.find(r=>r.network.grade==='L2')
 for(const r of [promenade,avenue]){
  assert.ok(new Set(r.points.map(p=>p.z)).size>=5)
  assert.deepEqual(r.network.style,spec.styles.road)
 }
 for(const b of buildings){
  const l=lots.find(l=>l.buildingId===b.id)
  assert.ok(byId.get(b.id).roads.includes(l.roadId))
  assert.equal(l.status,'built')
  assert.equal(l.y,b.y)
  if(b.style==='warehouse')assert.ok(bounds(b).maxX<0)
  else{
   assert.equal(byId.get(b.id).roads.at(-1),promenade.id)
   if(b.style==='residential')assert.ok(bounds(b).minX>=0)
  }
 }
 const old=project.objects.find(o=>o.id==='old-building')
 const [prior]=connected({...sample,routes:[{id:'prior',building:old.id,mode:'freight',from:districtEntries(old)[0].door,
  to:spec.connections[1],toRoad:'west'}]})
 assert.deepEqual(prior.roads,['old-street','west'])
 const survey=createGrid(project,spec.area)
 let wet=0
 for(const c of gradedCells(roads,spec.area)){
  const col=survey.column(c.x,c.z)
  if(col.water!==null){
   assert.equal(c.structure,'bridge')
   assert.ok(c.y-col.water>=4)
   wet++
  }
  assert.ok(!project.zones.some(q=>c.x>=q.minX&&c.x<=q.maxX&&c.z>=q.minZ&&c.z<=q.maxZ))
 }
 assert.ok(wet>0&&sample.piers>0&&sample.fill>0)
 const reopened=parseProject(serialize(next,initialView()))
 assert.deepEqual(reopened.objects.filter(o=>o.kind==='road'&&o.network),roads)
})

test('C4 · 只删除桥对象，两岸公路和南岸路口仍在，跨河车路实测中断',async()=>{
 const {next,spec,routes,roads}=await district()
 const bridge=roads.find(r=>r.network.spans.some(s=>s.kind==='bridge'))
 assert.ok(bridge.network.works.some(w=>w.role==='pier'))
 const after={...next,objects:next.objects.filter(r=>r.id!==bridge.id)}
 const requests=routes.filter(q=>q.mode==='vehicle')
 assert.equal(requests.length,2)
 // Include the whole exterior approach so reaching a clip edge cannot be
 // mistaken for absence of a physical connection.
 const area=expand(spec.area,48)
 const [north,west]=checkRoutes(after,createGrid(after,area),requests)
 assert.equal(north.reachable,false)
 assert.equal(north.issues[0].code,'ROAD_DISCONNECTED')
 assert.ok(west.reachable)
})

test('C3 · 东侧住宅疏化后，工业区、商铺、地貌和道路精确复用',async()=>{
 const sample=await district()
 const {roads,lots,buildings,spec,project}=sample
 const items=[...roads,...buildings]
 const previous={spec,lots,items,ids:Object.fromEntries(items.map(o=>[o.id,o.id]))}
 const edit={uses:['residential'],area:{...spec.area,minX:0},lockAreas:[{...spec.area,maxX:-1}],
  gap:8,counts:{residential:7}}
 const changed={...spec,gap:8,counts:{...spec.counts,residential:7}}
 const result=await layout({spec:changed,project},0,{previous,edit})
 assert.deepEqual(result.roads,roads)
 const fixed=items=>items.filter(b=>b.style!=='residential')
 assert.deepEqual(fixed(result.buildings),fixed(buildings))
 for(const b of result.buildings.filter(b=>b.style==='residential')){
  const box=expand(bounds(b),8)
  assert.ok(!result.buildings.some(q=>q!==b&&touches(box,bounds(q))))
 }
 connected(result)
})

test('C2 · 沿用有整条保护带的旧河，从南岸起接且不虚构桥梁',async()=>{
 const {project,area,counts,connections,seed,greenbelt}=riverSite()
 const spec={area,counts,connections,seed,city:{water:'existing'},zoning:{warehouse:'west',residential:'east'}}
 const result=await layout(await terrain({project,spec}))
 assert.equal(result.piers,0)
 assert.equal(result.roads.some(r=>r.network.spans.length),false)
 for(const c of gradedCells(result.roads,area))assert.ok(c.z>greenbelt.maxZ)
 connected(result)
})

test('C5 · 同输入重算编号稳定，另一变体只改街坊布置，各路段与接点均避开工程原编号',async()=>{
 const initial=await district()
 const old=gradedRoad('city-main',[{x:360,y:64,z:0},{x:410,y:64,z:0}],'L4',
  {crossings:[{x:380,y:64,z:0,id:'city-bridge-cross-0'}]})
 old.network.ports[0].id='city-collector-a'
 const input={...initial,project:add(initial.project,old)}
 const [first,second]=[await layout(input,1),await layout(input,1)]
 assert.deepEqual(first.roads,second.roads)
 assert.deepEqual(first.buildings,second.buildings)
 const road=(r,id)=>r.roads.find(q=>q.id===id).network.controls
 assert.deepEqual(road(first,'city-bridge'),road(initial,'city-bridge'))
 assert.notDeepEqual(road(first,'city-lane'),road(initial,'city-lane'))
 assert.equal(first.roads.some(r=>r.id===old.id),false)
 const reopened=parseProject(serialize(first.next,initialView()))
 assert.deepEqual(reopened.objects.find(o=>o.id===old.id),old)
})

test('C4 · 水道缺失、桥位禁建、坡长不足分别定位阻塞，不以少建替代',async()=>{
 const {project,spec}=await district()
 const p=spec.connections[0]
 const noBuild=[{...spec.area,minX:p.x,maxX:p.x,minZ:p.z+5,maxZ:p.z+6}]
 for(const [site,input,code] of [
  [citySite().project,spec,'CITY_NO_CHANNEL'],[project,{...spec,noBuild},'ROAD_PROTECTED'],
  [project,{...spec,maxSlope:32},'CITY_BRIDGE_APPROACH']
 ]){
  const result=await cityLayout(context(site),input,0)
  const failure=errors(result).find(q=>q.code===code)
  assert.ok(failure?.point&&failure?.suggestion,JSON.stringify(errors(result)))
  assert.equal(result.buildings.length,0)
 }
})
