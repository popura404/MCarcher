import test from 'node:test'
import assert from 'node:assert/strict'
import {bundle} from './bundle.mjs'
import {flatSite,riverSite,planningContext} from './fixtures/planning.mjs'

const {districtSpec,districtRevision,planLots,reviseLots,surveySite,planRoads,paintStyle,resolveStyle,
 auditDistrict,bounds,touches,valid,serialize,parseProject,initialView}=bundle(`
 export {districtSpec,districtRevision} from './src/urban/spec'
 export {planLots,reviseLots} from './src/urban/lots'
 export {surveySite} from './src/urban/survey'
 export {planRoads} from './src/urban/roads'
 export {paintStyle} from './src/styles/paint'
 export {resolveStyle} from './src/styles/presets'
 export {auditDistrict} from './src/district-audit'
 export {bounds,touches,valid,serialize,parseProject,initialView} from './src/model'
`)

const zoning={warehouse:'west',residential:'east',shop:'main'}
const industrial={id:'industrial-90s',revision:1},homes={id:'residential-00s',revision:1}
const styles={warehouse:industrial,residential:homes,shop:industrial,road:industrial}
const zero={warehouse:0,residential:0,shop:0}
const horizontal=(b,d)=>({...b,minX:b.minX-d,minZ:b.minZ-d,maxX:b.maxX+d,maxZ:b.maxZ+d})
const byUse=(plan,use)=>plan.lots.filter(l=>l.use===use)

// Exercise the actual preset painter and the two ID spaces without depending
// on publication, disk or a live editor. Review order is deliberately reversed.
async function scene(s=riverSite(),patch={}){
 const {area,connections,counts,seed,project}=s,ctx=planningContext(s)
 const spec=districtSpec(project,{area,connections,counts,seed,zoning,styles,...patch})
 const survey=await surveySite(ctx,spec),network=await planRoads(ctx,spec,survey)
 assert.ok(network.connected,JSON.stringify(network.issues))
 const plan=await planLots(ctx,spec,survey,network)
 const local=[...network.roads.map(r=>r.road),...plan.buildings]
 const ids=Object.fromEntries(local.map((o,i)=>[o.id,'reviewed-'+i]))
 const items=local.map(o=>{
  const ref=styles[o.kind==='road'?'road':o.style]
  return {...paintStyle(o,resolveStyle(project,ref)),id:ids[o.id]}
 }).reverse()
 const previous={spec,network,items,ids,lots:plan.lots,placed:plan.placed,shortfall:plan.shortfall,ready:true}
 const revise=async(raw,options)=>{
  const {spec:next,edit}=districtRevision(project,previous,raw)
  return reviseLots(ctx,next,survey,network,previous,edit,options)
 }
 return {s,ctx,previous,plan,revise,survey}
}

async function access(s,items){
 const draft={...s.project,objects:[...s.project.objects,...items]}
 const restored=parseProject(serialize(draft,initialView()))
 assert.deepEqual(restored.objects,draft.objects)
 const ids=restored.objects.filter(o=>o.kind==='building').map(o=>o.id)
 const ctx=planningContext(s,restored)
 for(let i=0;i<ids.length;i+=8){
  const report=await auditDistrict(ctx,{ids:ids.slice(i,i+8)})
  assert.equal(report.summary.pass,Math.min(8,ids.length-i),JSON.stringify(report.issues))
  for(const b of report.buildings)assert.equal(b.openWidth,b.entryWidth)
 }
}

function verifyRetained(previous,result,keep){
 const retained=new Set(result.retainedLotIds)
 const existing=new Map(previous.items.map(o=>[o.id,o]))
 for(const l of previous.lots.filter(keep)){
  assert.ok(retained.has(l.id),'少了保留地块 '+l.id)
  assert.deepEqual(result.lots.find(q=>q.id===l.id),l)
  if(l.status!=='built')continue
  const before=existing.get(previous.ids[l.buildingId])
  assert.deepEqual(result.buildings.find(o=>o.id===l.buildingId),{...before,id:l.buildingId})
 }
}

test('沿河工业区仓库在西、住宅在东、商铺临主干路，包含旧厂房的所有入口可达',async t=>{
 const {s,previous,plan,survey}=await scene()
 const main=new Set(previous.network.roads.filter(o=>o.role==='main').map(o=>o.id))
 const warehouses=byUse(plan,'warehouse'),residential=byUse(plan,'residential'),shops=byUse(plan,'shop')
 const freight=warehouses.filter(l=>main.has(l.roadId))
 t.diagnostic('主干路临街仓库 '+freight.length+'，临街商铺 '+shops.filter(l=>main.has(l.roadId)).length)
 assert.deepEqual(plan.placed,s.counts)
 assert.deepEqual(plan.shortfall,zero)
 assert.ok(previous.items.length>32)
 assert.ok(warehouses.every(l=>l.bounds.maxX<0)&&residential.every(l=>l.bounds.minX>=0))
 assert.ok(shops.every(l=>main.has(l.roadId)))
 assert.ok(freight.length>0)
 for(const o of plan.buildings){
  valid(o)
  const b=bounds(o)
  assert.ok(!touches(b,s.greenbelt))
  for(let x=b.minX;x<=b.maxX;x++)for(let z=b.minZ;z<=b.maxZ;z++){
   const cell=survey.at(x,z)
   assert.ok(!cell.blocked&&!cell.buffer&&!cell.water)
   assert.equal(cell.y,o.y)
  }
 }
 await access(s,previous.items)
})

test('只把东侧住宅改为 7 栋、楼距 8，仓库与商铺及其实际风格完整保留',async()=>{
 const {s,previous,revise}=await scene(),before=structuredClone(previous)
 const area={...s.area,minX:0}
 const request={area,uses:['residential'],counts:{residential:7},gap:8,seed:483,
  lockLotIds:byUse(previous,'warehouse').map(l=>l.id)}
 const result=await revise(request)
 assert.deepEqual(result.placed,{warehouse:18,residential:7,shop:4})
 assert.deepEqual(result.shortfall,zero)
 assert.ok(!result.issues.some(i=>i.level==='error'),JSON.stringify(result.issues))
 assert.deepEqual(await revise(request),result)
 assert.deepEqual(previous,before)
 verifyRetained(previous,result,l=>l.bounds.minX<0||l.use==='shop')
 for(const l of byUse(result,'residential'))assert.ok(l.bounds.minX>=0)
 for(const a of result.buildings.filter(o=>o.style==='residential')){
  for(const b of result.buildings)if(b!==a)assert.ok(!touches(horizontal(bounds(a),8),bounds(b)))
 }
 assert.equal(new Set(result.buildings.map(o=>o.id)).size,result.buildings.length)
 assert.ok(result.buildings.every(o=>!o.id.startsWith('reviewed-')))
 await access(s,[...previous.items.filter(o=>o.kind==='road'),...result.buildings])
})

test('南北分区约束整块地，明确不限与原无分区试算一致',async()=>{
 const rule={warehouse:'north',residential:'south',shop:'main'}
 const {s,ctx,previous,plan,survey}=await scene(flatSite(),{zoning:rule})
 assert.deepEqual(plan.placed,s.counts)
 assert.ok(byUse(plan,'warehouse').every(l=>l.bounds.maxZ<0))
 assert.ok(byUse(plan,'residential').every(l=>l.bounds.minZ>=0))
 const trial=zoning=>planLots(ctx,{...previous.spec,zoning},survey,previous.network)
 const original=await trial(undefined)
 assert.deepEqual(original,await trial({warehouse:'any',residential:'any',shop:'any'}))
})

test('西侧禁建时解释缺口，保持东侧空地，不会越区凑数',async()=>{
 const s=flatSite()
 s.project.zones=[]
 const noBuild=[{...s.area,maxX:-1,maxZ:-6},{...s.area,maxX:-1,minZ:6}]
 const {ctx,previous,plan,survey}=await scene(s,{spacing:0,noBuild,counts:{warehouse:3,residential:1,shop:1}})
 assert.deepEqual(plan.shortfall,{...zero,warehouse:3})
 assert.ok(plan.issues.some(i=>i.code==='LOT_SHORTFALL'&&/西侧仓库.*少建 3/.test(i.message)&&i.point.x<0))
 assert.ok(plan.lots.some(l=>l.status==='available'&&/分区/.test(l.reason)))
 const flexible=await planLots(ctx,{...previous.spec,zoning:undefined},survey,previous.network)
 assert.deepEqual(flexible.placed,previous.spec.counts)
})

test('锁定地块与局部范围相交均保护整块，保留数大于目标仅提示，不删楼',async()=>{
 const {previous,revise}=await scene()
 const [one,two]=byUse(previous,'residential')
 const vacant=previous.lots.find(l=>l.status==='available'&&l.bounds.minX>=0)
 assert.ok(vacant)
 const b=two.bounds
 const corner={...b,maxX:b.minX,maxZ:b.minZ,minY:previous.spec.area.minY,maxY:previous.spec.area.maxY}
 const result=await revise({lockLotIds:[one.id,vacant.id],lockAreas:[corner],uses:['residential'],
  counts:{residential:1},gap:32})
 verifyRetained(previous,result,l=>[one,two,vacant].includes(l)||l.use==='warehouse'||l.use==='shop')
 assert.deepEqual(result.placed,{warehouse:18,residential:2,shop:4})
 assert.deepEqual(result.shortfall,zero)
 assert.ok(result.issues.some(i=>i.code==='LOT_RETAINED'&&/已保留 2 栋/.test(i.message)))
 assert.ok(!result.issues.some(i=>i.level==='error'),JSON.stringify(result.issues))
})

test('局部范围必须包含整个地块，排除地块以后再放开可重新分配',async()=>{
 const {previous,revise,ctx,survey}=await scene()
 const shop=byUse(previous,'shop')[0]
 const request={uses:['shop'],counts:{shop:3}}
 const area={...shop.bounds,minY:previous.spec.area.minY,maxY:previous.spec.area.maxY}
 const partial=await revise({...request,area:{...area,maxX:area.maxX-1}})
 verifyRetained(previous,partial,()=>true)
 assert.deepEqual(partial.placed,previous.placed)
 assert.ok(partial.issues.some(i=>i.code==='LOT_RETAINED'))
 const {edit,spec}=districtRevision(ctx.project,previous,{...request,area,excludedLotIds:[shop.id]})
 const result=await reviseLots(ctx,spec,survey,previous.network,previous,edit)
 verifyRetained(previous,result,l=>l!==shop)
 const empty=result.lots.find(l=>l.id===shop.id)
 assert.equal(empty.status,'excluded')
 assert.ok(!empty.use&&!empty.buildingId)
 assert.ok(result.buildings.every(b=>!touches(bounds(b),empty.bounds)))
 assert.equal(result.placed.shop,3)
 const next={...previous,lots:result.lots,placed:result.placed,spec}
 const again=districtRevision(ctx.project,next,{uses:['shop'],counts:{shop:4},area,excludedLotIds:[]})
 const restored=await reviseLots(ctx,again.spec,survey,next.network,next,again.edit)
 assert.equal(restored.lots.find(l=>l.id===shop.id).status,'built')
 assert.deepEqual(restored.placed,previous.placed)
})

test('重算复核缺失地形，允许重排时避开，锁定建筑无法复核时明确阻断',async()=>{
 const {previous,ctx,survey}=await scene()
 const house=byUse(previous,'residential')[0]
 const b=bounds(previous.items.find(o=>o.id===previous.ids[house.buildingId]))
 const spot={x:b.minX,y:b.minY,z:b.minZ}
 const damaged={...survey,at:(x,z)=>x===spot.x&&z===spot.z?
  {y:null,water:false,buffer:false,blocked:'区块缺失'}:survey.at(x,z)}
 const tryAgain=lockLotIds=>reviseLots(ctx,previous.spec,damaged,previous.network,previous,{uses:['residential'],lockLotIds})
 const moved=await tryAgain([])
 assert.equal(moved.lots.find(l=>l.id===house.id).status,'blocked')
 assert.ok(moved.issues.some(i=>i.code==='LOT_UNAVAILABLE'&&i.id===house.id&&/区块缺失/.test(i.message)))
 assert.ok(moved.buildings.every(o=>!touches(bounds(o),house.bounds)))
 const kept=await tryAgain([house.id])
 verifyRetained(previous,kept,l=>l.id===house.id)
 const error=kept.issues.find(i=>i.code==='RETAINED_UNSAFE'&&i.level==='error')
 assert.deepEqual(error.point,spot)
})

test('旧楼编号缺失、取消复核与移除依赖道路均不得部分修改原草稿',async()=>{
 const {previous,ctx,revise,survey}=await scene(flatSite())
 const before=structuredClone(previous),project=structuredClone(ctx.project)
 const lot=previous.lots.find(l=>l.status==='built'&&previous.network.roads.some(s=>s.id===l.roadId&&s.role==='branch'))
 assert.ok(lot)
 const broken=structuredClone(previous)
 delete broken.ids[lot.buildingId]
 await assert.rejects(reviseLots(ctx,previous.spec,survey,previous.network,broken,{lockLotIds:[lot.id]}),/建筑记录/)
 const signal=new AbortController()
 await assert.rejects(revise({gap:8},{signal:signal.signal,onProgress:(s,i)=>{
  if(s==='核对原有地块'&&i===1)signal.abort()
 }}),{name:'AbortError'})
 await assert.rejects(revise({removeRoadIds:[lot.roadId]}),/建筑入口/)
 assert.deepEqual(previous,before)
 assert.deepEqual(ctx.project,project)
})

test('删去不涉及建筑的支路后，原临街地块不能继续作为候选',async()=>{
 const {previous,ctx,survey}=await scene(flatSite(),{counts:zero})
 const branch=previous.network.roads.find(s=>s.role==='branch'&&previous.lots.some(l=>l.roadId===s.id&&l.status==='available'))
 assert.ok(branch)
 const network={...previous.network,roads:previous.network.roads.filter(s=>s!==branch)}
 const {spec,edit}=districtRevision(ctx.project,previous,{removeRoadIds:[branch.id],counts:flatSite().counts})
 const result=await reviseLots(ctx,spec,survey,network,previous,edit)
 const former=result.lots.filter(l=>l.roadId===branch.id)
 assert.ok(former.length)
 assert.ok(former.every(l=>l.status==='blocked'&&/移除/.test(l.reason)&&!l.buildingId))
 assert.ok(result.buildings.length>0)
})

test('保留建筑超出单类目标时仍计入整片 128 栋上限',async()=>{
 const s=flatSite()
 s.project.objects=[]
 s.project.zones=[]
 s.connections=[]
 s.area={...s.area,minX:-275,maxX:274,minZ:-220,maxZ:219}
 const {previous,revise}=await scene(s,{zoning:undefined,counts:{warehouse:30}})
 assert.equal(previous.placed.warehouse,30)
 const result=await revise({counts:{warehouse:0,residential:128},lockLotIds:byUse(previous,'warehouse').map(l=>l.id)})
 verifyRetained(previous,result,l=>l.use==='warehouse')
 assert.equal(result.buildings.length,128)
 assert.deepEqual(result.placed,{warehouse:30,residential:98,shop:0})
 assert.deepEqual(result.shortfall,{...zero,residential:30})
 assert.ok(result.issues.some(i=>i.code==='LOT_SHORTFALL'&&/128 栋上限/.test(i.message)))
 assert.ok(result.lots.some(l=>l.status==='available'&&/上限/.test(l.reason)))
})
