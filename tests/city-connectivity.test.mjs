import test from 'node:test'
import assert from 'node:assert/strict'
import {bundle} from './bundle.mjs'
import {citySite,planningContext} from './fixtures/city.mjs'

const {planDistrict,replanDistrict,districtProject,forecast,gradedRoad,auditTraffic,networkOf}=bundle(`
 export {planDistrict,replanDistrict} from './src/urban/plan'
 export {districtProject} from './src/urban/stage'
 export {forecast} from './src/planning/impact'
 export {gradedRoad} from './engine/graded'
 export {auditTraffic,networkOf} from './src/city/traffic'
`)

async function setup(connections=[]){
 const {project}=citySite()
 project.objects=[{...project.objects[0],id:'city-yard'}]
 project.zones=[]
 const ctx=planningContext({project})
 const area={minX:-116,minZ:-100,maxX:115,maxZ:99,minY:36,maxY:155}
 const city={water:'new',trees:0,hills:0,biomes:false,beach:false}
 const first=await planDistrict(ctx,{area,connections,counts:{},city})
 assert.ok(first.ready&&first.network.connected)
 return {ctx,first}
}

test('无接点、无建筑时也要检查实际路网连通，不能让删除集散路留下孤立步道和街道',async()=>{
 const {ctx,first}=await setup()
 assert.equal(first.city.routes.length,0)
 const cut=await replanDistrict(ctx,first,{removeRoadIds:['city-collector']})
 assert.equal(cut.ready,false)
 assert.equal(cut.network.connected,false)
 const islands=cut.issues.filter(q=>q.code==='CITY_DISCONNECTED')
 assert.ok(islands.some(q=>q.id==='city-promenade'))
 assert.ok(islands.some(q=>q.id==='city-main'))
 assert.ok(islands.every(q=>q.suggestion&&q.point&&q.stage==='network'))
 assert.throws(()=>districtProject(ctx.project,cut),/未通过/)
 assert.ok(first.ready&&first.network.connected)
})

test('删改联络道前列出相邻合并路面与锁定街道，避免沿路口递归到整张网',async()=>{
 const {first}=await setup([{x:-104,y:64,z:36}])
 const id='city-yard-1'
 for(const action of [{removeRoadIds:[id]},{city:{grades:[{id,grade:'L4'}]}}]){
  const c=forecast(first,{...action,city:{...action.city,lockIds:['city-main']}})
  assert.deepEqual(c.all.sort(),[id,'city-main','city-south-1'].sort())
  assert.deepEqual(c.locked,['city-main'])
 }
})

test('两端支路只有 L7 步道相接，不能判为车路连通',async()=>{
 const ctx=planningContext({project:citySite().project})
 const area={minX:-64,minZ:-64,maxX:63,maxZ:63,minY:36,maxY:155}
 const point=(x,z)=>({x,z,y:64})
 const roads=[
  gradedRoad('west',[point(-32,-48),point(-32,48)],'L4'),
  gradedRoad('east',[point(32,-48),point(32,48)],'L4'),
  gradedRoad('walk',[point(-32,0),point(32,0)],'L7')
 ]
 ctx.project.objects=roads
 ctx.project.zones=[]
 const layout={roads,buildings:[],routes:[]}
 const network=networkOf(layout),issues=[]
 await auditTraffic(ctx,{area,keepIds:[],noBuild:[]},network,layout,issues,{})
 assert.equal(network.connected,false)
 const errors=issues.filter(q=>q.level==='error')
 assert.deepEqual(errors.map(q=>[q.id,q.code]),[['east','CITY_DISCONNECTED']])
 assert.match(errors[0].message,/车行/)
})

test('空地没有建筑依赖，改河和改临街道路时仍应提示跨界锁定',async()=>{
 const {first}=await setup([{x:-104,y:64,z:36}])
 const vacant=first.lots.find(l=>l.roadId==='city-south-1'&&l.status==='available')
 assert.ok(vacant)
 const area={...first.spec.area,maxX:vacant.bounds.minX-1}
 const keep={...first,lockLotIds:[vacant.id]}
 for(const city of [{params:{waterY:65}},{grades:[{id:vacant.roadId,grade:'L5'}]}]){
  const impact=forecast(keep,{area,city})
  assert.ok(impact.all.includes(vacant.id))
  assert.ok(impact.locked.includes(vacant.id))
  assert.ok(impact.outside.includes(vacant.id))
  assert.ok(!forecast(keep,{area,city,lockLotIds:[]}).locked.includes(vacant.id))
 }
})
