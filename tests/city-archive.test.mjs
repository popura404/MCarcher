import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {gunzipSync} from 'node:zlib'
import {bundle} from './bundle.mjs'

const {fresh,initialView,parseProject,serialize,savedCities}=bundle(`
 export {fresh,initialView,parseProject,serialize} from './src/model'
 export {savedCities} from './src/city/revisit'
`)
const archive=name=>gunzipSync(readFileSync(new URL('../docs/examples/v0.9-'+name+'.mcs',import.meta.url))).toString('utf8')
const reopen=p=>parseProject(serialize(p,initialView()))
const snapshot=JSON.parse(archive('city-sparse')).cityPlans[0]

// Keep only the historical record. The project may have lost *all* of the
// original objects since approval. Mutate one value on a fresh copy each time.
function fixture(){
 const plan=structuredClone(snapshot)
 const {links,parcels,spec}=plan
 const lot=parcels.find(l=>l.status==='built')
 const empty=parcels.find(l=>l.status==='available')
 const side=parcels.find(l=>l.front==='east'||l.front==='west')
 const building=links.find(l=>l.id===lot.buildingId)
 const road=links.find(l=>l.id===lot.roadId)
 const child=links.find(l=>l.stage==='buildings'&&!l.lot)
 const profile=plan.local[0].local.residential
 return {plan,spec,lot,empty,side,building,road,child,profile}
}
const history=plan=>({...fresh(),view:initialView(),cityPlans:[plan]})
function reject(...edits){
 for(const edit of edits){
  const f=fixture()
  edit(f)
  const p=history(f.plan)
  assert.throws(()=>parseProject(JSON.stringify(p)),/联合规划参数或依赖记录无效/,String(edit))
  assert.throws(()=>serialize(p,p.view),/联合规划参数或依赖记录无效/,String(edit))
 }
}

test('C1/C7 · 四份已发布的原案和疏居工程保留全部规划参数、地块与依赖',()=>{
 for(const [name,count] of [['city',32],['city-sparse',29],['scale',128],['scale-sparse',120]]){
  const p=parseProject(archive(name)),[plan]=p.cityPlans
  assert.equal(plan.parcels.filter(l=>l.status==='built').length,count)
  assert.equal(savedCities(p).length,1)
  if(name.startsWith('scale')){
   const {source}=plan.spec.city
   assert.equal(source.recipeRevision,2)
   assert.ok(plan.links.some(l=>l.needs.includes(source.id)))
   assert.ok(!plan.links.some(l=>l.id===source.id))
  }
  assert.deepEqual(reopen(history(plan)).cityPlans,p.cityPlans)
 }
})

test('C6 · 历史允许对象删除、外部道路、转向环、已移除临街路和仅含旧元数据的记录',()=>{
 const {plan,spec,road,building,empty}=fixture()
 const next=plan.links.find(l=>l.stage==='network'&&l.id!==road.id)
 building.needs.push(spec.connections[0].roadId,'historic-external')
 road.needs.push(next.id)
 next.needs.push(road.id)
 empty.status='blocked'
 empty.roadId='removed-street'
 const opened=reopen(history(plan))
 assert.deepEqual(opened.objects,[])
 assert.deepEqual(opened.cityPlans,[plan])
 const {parcels,digests,defaults,...legacy}=plan
 for(const old of [legacy,{...legacy,defaults}]){
  const p=reopen(history(old))
  assert.deepEqual(p.cityPlans,[old])
  assert.deepEqual(savedCities(p),[])
 }
})

test('C3 · 楼距、种子和局部风格按输入约束复核，允许边界值和已移除的风格修订',()=>{
 for(const [gap,seed] of [[1,0],[32,2147483647]]){
  const {plan,profile}=fixture()
  Object.assign(profile,{gap,seed,style:{id:'old-style',revision:3}})
  assert.deepEqual(reopen(history(plan)).cityPlans,[plan])
 }
 for(const [field,values] of [['gap',[0,-1,33,3.5,null]],['seed',[-1,2147483648,0.5,'1',null]]]){
  for(const n of values)reject(({profile})=>profile[field]=n,({plan})=>plan.defaults[field]=n)
 }
 reject(({profile})=>profile.style=null,({profile})=>profile.style={id:'old',revision:0},
  ({profile})=>profile.style={id:'bad/style',revision:1},({plan})=>plan.local[0].id='unknown',
  ({plan})=>plan.local.push(plan.local[0]),({plan})=>plan.local[0].local.shop={ticket:'old'})
})

test('C6 · 重合接点、越界坐标、无效范围和非整数均被拒绝，工程外的合法禁建区可读',()=>{
 const {plan,spec}=fixture()
 const remote={minX:29999983,maxX:29999983,minY:-2048,maxY:2047,minZ:-29999983,maxZ:-29999983}
 spec.noBuild.push(remote)
 assert.deepEqual(reopen(history(plan)).cityPlans,[plan])
 reject(({spec})=>spec.noBuild.push({...remote,maxX:29999984}),
  ({spec})=>spec.noBuild.push({...remote,minY:-2049}),
  ({spec})=>spec.connections.push({...spec.connections[0],roadId:'different'}),
  ({spec})=>spec.connections[0].x=spec.area.maxX+1,
  ({spec})=>spec.connections[1].y+=.5,({spec})=>spec.city.river[1].z=spec.area.minZ-1,
  ({spec})=>spec.spacing=null,({spec})=>spec.zoning=null,({spec})=>spec.styles=false,
  ({road,spec})=>road.area.maxY=spec.area.maxY+1,({road})=>road.area.minX=road.area.maxX+1,
  ({road})=>road.area.maxZ+=.25,({empty,spec})=>empty.bounds.maxY=spec.area.maxY+1)
})

test('C3 · 地块宽深与临街方向一致，入口、路缘和地基标高必须相符',()=>{
 // A newly narrowed street expands a south-facing lot but leaves its shop intact.
 const {plan,lot}=fixture()
 assert.equal(lot.front,'south')
 lot.bounds.maxZ++;lot.depth++;lot.sidewalk.z++
 assert.deepEqual(reopen(history(plan)).cityPlans,[plan])
 reject(({lot})=>lot.width=0,({lot})=>lot.depth=-1,({lot})=>lot.width++,({lot})=>lot.depth++,
  ({side})=>side.depth=side.width+side.depth,({side})=>side.sidewalk.z++,
  ({side})=>side.sidewalk.x++,({empty})=>empty.y++,({empty})=>empty.bounds.minY--,
  ({empty})=>empty.entry.y++,({empty})=>empty.entry.z=empty.bounds.maxZ+1,
  ({empty})=>empty.sidewalk.y--,({empty})=>empty.sidewalk.x++,({empty})=>empty.sidewalk.z++,
  ({empty})=>empty.sidewalk={...empty.entry},({lot})=>lot.entry=null,({lot})=>lot.sidewalk=null)
})

test('C6 · 地块、建筑和附属构件必须双向一致，错挂入口或失去临街道路不能续编',()=>{
 reject(({lot})=>delete lot.use,({empty})=>empty.use='shop',
  ({lot,road})=>lot.buildingId=road.id,({lot,building})=>lot.roadId=building.id,
  ({lot,building})=>building.needs=building.needs.filter(id=>id!==lot.roadId),
  ({building})=>building.stage='network',({building})=>delete building.entry,
  ({building})=>building.entry.x++,({building})=>building.entry.y++,
  ({building,lot})=>{building.entry.z--;lot.entry.z--},
  ({lot,building,plan})=>{
   lot.roadId=plan.links.find(l=>l.stage==='network'&&l.area.maxZ<lot.sidewalk.z&&building.needs.includes(l.id)).id
  },
  ({building})=>building.area.maxY=building.entry.y-1,
  ({building,empty})=>building.lot=empty.id,({building})=>delete building.lot,
  ({plan,lot})=>plan.parcels=plan.parcels.filter(l=>l.id!==lot.id),
  ({lot})=>{lot.status='available';delete lot.use;delete lot.buildingId},
  ({road,building})=>road.entry={...building.entry},
  ({child})=>child.needs=[],({child,building})=>child.needs.push(building.id),
  ({child,building})=>child.needs=[building.id],
  ({child,building})=>Object.assign(child,{lot:building.lot,entry:building.entry}),
  ({empty})=>empty.roadId='removed',({empty})=>empty.reason=false)
})

test('C6 · 拒绝残缺指纹、重复依赖、缺失对象编号、非法地层引用和会话私有字段',()=>{
 reject(({plan})=>delete plan.digests,({plan})=>delete plan.parcels,({plan})=>plan.digests.pop(),
  ({plan})=>plan.digests[0]='1-zz',({plan})=>plan.links[1]=null,
  ({plan})=>plan.parcels[0]=null,({plan})=>plan.parcels.push({...plan.parcels[0]}),
  ({plan})=>plan.links[1].id=plan.links[0].id,({road})=>road.id=' ',
  ({road})=>road.needs.push('bad/road'),({road})=>road.needs.push(road.id),
  ({building})=>building.needs.push(building.needs[0]),
  ({spec})=>spec.city.source={id:'layer',revision:1,recipeId:'mix'},
  ({spec})=>spec.city.source={id:'layer',revision:1,recipeRevision:2},
  ({spec})=>spec.city.bankBiome='not a biome',({spec})=>spec.revisit='stale',
  ({plan})=>plan.locks=['id'],({lot})=>lot.local={})
})
