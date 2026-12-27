import test from 'node:test'
import assert from 'node:assert/strict'
import {bundle} from './bundle.mjs'
import {flatSite,riverSite,planningContext,complexSite} from './fixtures/planning.mjs'

const {stageBatches,planDistrict,replanDistrict,districtSpec,districtProject,makeBuilding,makeRoad,
 newAssembly,validateAssemblies,design,editStyle}=bundle(`
 export {stageBatches,districtProject} from './src/urban/stage'
 export {planDistrict,replanDistrict} from './src/urban/plan'
 export {districtSpec} from './src/urban/spec'
 export {makeBuilding,makeRoad} from './engine/index.ts'
 export {newAssembly,validateAssemblies} from './src/assembly-data'
 export {design} from './src/model'
 export {editStyle} from './src/styles/presets'
`)
const industrial={id:'industrial-90s',revision:1}
const params=({area,connections,seed,counts})=>({area,connections,seed,counts,
 zoning:{warehouse:'west',residential:'east',shop:'main'},
 styles:Object.fromEntries(['road','warehouse','residential','shop'].map(k=>[k,industrial]))})
const batchSite=()=>{
 const s=riverSite()
 const roads=Array.from({length:31},(_,i)=>makeRoad('road-'+i,[{x:-110,y:64,z:-74+6*i},{x:90,y:64,z:-74+6*i}],{
  sidewalk:1,width:3,lamps:false
 }))
 let n=0
 const assembly=newAssembly({recipe:'cn-residence',version:1},()=>('member-'+(++n)))
 const home=makeBuilding('home',112,64,3,{width:25,depth:13,floors:4,style:'residential'})
 home.assembly=assembly
 return {site:s,ctx:planningContext(s),spec:districtSpec(s.project,params(s)),roads,home}
}
const sparse=s=>({area:{...s.area,minX:0},uses:['residential'],counts:{residential:7},gap:8})
const error=issues=>issues.filter(i=>i.level==='error')

test('私有草稿先道路后建筑，31+3 不拆联动组，写入以实际展开结果计数',async()=>{
 const {site,ctx,spec,roads,home}=batchSite()
 const original=structuredClone(site.project)
 const issues=[],r=await stageBatches(ctx,spec,[home,...roads],issues)
 assert.deepEqual(error(issues),[])
 assert.deepEqual(r.batches.map(b=>b.ids.length),[31,3])
 assert.deepEqual(r.batches[1].ids,[r.ids.home,'member-1','member-2'])
 assert.deepEqual(r.items.map(o=>o.id),r.batches.flatMap(b=>b.ids))
 validateAssemblies(r.items,'mc-map-studio-2')
 for(const b of r.batches){
  let actual=0
  design(r.items.filter(o=>b.ids.includes(o.id)),()=>actual++)
  assert.equal(b.writes,actual)
  assert.ok(b.estimated<=1_000_000&&actual<=1_250_000)
 }
 assert.deepEqual(site.project,original)
})

test('第二批材料、保护区、重复编号与超限均无半成品，取消也不发布第一批',async()=>{
 const {site,ctx,spec,roads,home}=batchSite()
 const before=structuredClone(site.project)
 const cases=[
  [{...home,wall:'forge_unavailable:facing'},'MATERIAL'],
  [{...home,z:-92},'BATCH_FAILED'],
  [{...home,width:250,depth:250,floors:4},'BUDGET']
 ]
 for(const [target,code] of cases){
  const issues=[]
  const r=await stageBatches(ctx,spec,[...roads,target],issues)
  assert.deepEqual(r,{items:[],ids:{},batches:[]})
  assert.ok(issues.some(i=>i.level==='error'&&i.code===code&&i.message.includes('第 2 批')),JSON.stringify(issues))
  assert.deepEqual(site.project,before)
 }
 await assert.rejects(stageBatches(ctx,spec,[...roads,home,roads[0]],[]),/重复/)
 const abort=new AbortController(),steps=[]
 await assert.rejects(stageBatches(ctx,spec,[...roads,home],[],{signal:abort.signal,
  onProgress(stage,n,total){
   steps.push([stage,n,total])
   if(n===1)abort.abort()
  }}),{name:'AbortError'})
 assert.deepEqual(steps,[['分批复核',0,2],['分批复核',1,2]])
 assert.deepEqual(site.project,before)
})

test('单独的体积预算可以触发分批且保留原有限制',async()=>{
 const {ctx,spec}=batchSite(),issues=[]
 const roads=Array.from({length:16},(_,i)=>makeRoad('wide-'+i,[{x:-168,y:64,z:-56+11*i},{x:188,y:64,z:-56+11*i}],{
  width:21,sidewalk:5,lamps:false,clearance:4,foundation:2
 }))
 const r=await stageBatches(ctx,spec,roads,issues)
 assert.deepEqual(error(issues),[])
 assert.ok(r.batches.length>=2)
 assert.equal(r.items.length,roads.length)
 assert.ok(r.batches.every(b=>b.estimated<=1_000_000&&b.writes<=1_250_000))
 const one=[]
 const failed=await stageBatches(ctx,spec,roads,one,{singleBatch:true})
 assert.equal(one[0].code,'BUDGET')
 assert.equal(failed.items.length,0)
})

test('整片组合复核超过 32 项及 32 栋，保留地、绿带、旧厂房和整批预算逐项验证',async()=>{
 const s=riverSite(),ctx=planningContext(s),before=structuredClone(s.project)
 const c=await planDistrict(ctx,params(s))
 assert.ok(c.ready,JSON.stringify(c.issues))
 assert.deepEqual(c.batches.map(b=>b.ids.length),[32,12])
 assert.equal(c.access.checked,33)
 assert.equal(c.access.passed,33)
 assert.equal(c.access.incomplete+c.access.unknown+c.access.failed,0)
 assert.ok(c.access.buildings.every(b=>b.path?.length>0&&b.target))
 assert.ok(c.items.filter(o=>o.kind==='building').every(b=>b.wall==='minecraft:bricks'&&b.finish==='industrial'))
 assert.ok(c.network.roads.every(({road})=>road.material==='minecraft:gray_concrete'))
 assert.ok(c.issues.every(i=>i.level==='info'),JSON.stringify(c.issues))
 let visited=0
 design(c.items,(x,y,z)=>{
  visited++
  assert.ok(z>s.greenbelt.maxZ)
  assert.ok(x>=s.area.minX&&x<=s.area.maxX&&z<=s.area.maxZ&&y>=s.area.minY&&y<=s.area.maxY)
 })
 assert.ok(visited>0&&visited<=c.construction.writes)
 assert.ok(c.construction.roadColumns>0&&c.construction.footprintColumns>0)
 const accepted=districtProject(s.project,structuredClone(c))
 assert.deepEqual(accepted.objects.slice(0,s.project.objects.length),before.objects)
 assert.deepEqual(accepted.zones,before.zones)
 assert.deepEqual(s.project,before)
 const ctrl=new AbortController()
 await assert.rejects(planDistrict(ctx,params(s),{signal:ctrl.signal,onProgress(label,n){
  if(label==='分批复核'&&n===1)ctrl.abort()
 }}),{name:'AbortError'})
 assert.deepEqual(s.project,before)
})

test('跨批预览绑定风格修订、目标、路网、已审对象和批次，拒绝失效和篡改结果',async()=>{
 const s=riverSite(),spec=params(s)
 s.project=editStyle(s.project,{action:'copy',ref:industrial,name:'定制工业风'})
 const {id,revision}=s.project.stylePresets[0]
 spec.styles.road={id,revision}
 const ctx=planningContext(s),c=await planDistrict(ctx,spec)
 assert.ok(c.ready)
 for(const mutate of [q=>q.spec.seed++,q=>q.items.pop(),q=>q.items[1].points[0].y++,q=>q.batches.pop(),
  q=>q.batches.at(-1).writes++,q=>q.network.roads[0].road.width++,q=>q.lots[0].front='invalid']){
  const q=structuredClone(c)
  mutate(q)
  assert.throws(()=>districtProject(s.project,q),/变化|不一致/)
  await assert.rejects(replanDistrict(ctx,q,sparse(s)),/变化/)
 }
 for(const action of ['rename','delete']){
  const newer=editStyle(s.project,{action,name:'新风格',ref:{id,revision}})
  assert.throws(()=>districtProject(newer,c),/修订号|已删除/)
  await assert.rejects(replanDistrict(planningContext(s,newer),c,sparse(s)),/变化/)
 }
 const blocked=editStyle(s.project,{action:'create',draft:{name:'缺失',appliesTo:['shop'],building:{wall:'other:brick'}}})
 spec.styles.shop={id:blocked.stylePresets[1].id,revision:1}
 const invalid=await planDistrict(planningContext(s,blocked),spec)
 assert.ok(!invalid.ready&&invalid.issues.some(i=>i.code==='STYLE'&&i.message.includes('other:brick')))
 assert.equal(invalid.items.length,0)
})

test('保持对象编号却替换几何、锁定、地形或材料也须重新复核，异步回调不能偷换原地数据',async()=>{
 const s=riverSite(),ctx=planningContext(s),spec=params(s),c=await planDistrict(ctx,spec)
 assert.ok(c.ready)
 assert.equal(districtProject(structuredClone(s.project),structuredClone(c)).objects.length,49)
 for(const mutate of [p=>p.objects[1].points[0].x++,p=>p.objects.at(-1).locked=false,p=>p.objects.at(-1).x--,
  p=>p.objects.at(-1).roof='minecraft:bricks',p=>p.objects[0].heights[5]++,p=>p.catalog={blocks:[],names:{}}]){
  const changed=structuredClone(s.project)
  mutate(changed)
  assert.throws(()=>districtProject(changed,c),/变化/)
  await assert.rejects(replanDistrict(planningContext(s,changed),c,sparse(s)),/变化/)
 }
 await assert.rejects(planDistrict(ctx,spec,{onProgress(stage,n){
  if(stage==='分批复核'&&n===1)s.project.objects.at(-1).name='验收期间已修改'
 }}),/工程已变化/)
})

test('删路显示所有依赖，必要道路和锁定地块禁止移除，再验证只重排依赖建筑',async()=>{
 const site=riverSite(),ctx=planningContext(site),c=await planDistrict(ctx,params(site))
 const main=c.network.roads[0]
 const branch=c.network.roads.filter(s=>s.role==='branch').sort((a,b)=>[
  ...c.lots.filter(l=>l.buildingId&&l.roadId===b.id)
 ].length-c.lots.filter(l=>l.buildingId&&l.roadId===a.id).length)[0]
 const affected=c.lots.filter(l=>l.buildingId&&l.roadId===branch.id)
 assert.ok(affected.length>0)
 const change={removeRoadIds:[branch.id]}
 const review=await replanDistrict(ctx,c,change)
 assert.ok(!review.ready)
 assert.ok(affected.every(l=>review.diff.affected.includes(c.ids[l.buildingId])))
 assert.ok(review.issues.some(i=>i.code==='ROAD_DEPENDENCY'&&i.point))
 assert.throws(()=>districtProject(site.project,review),/未通过/)
 await assert.rejects(replanDistrict(ctx,review,{...change,rebuildAffected:true}),/未通过/)
 const trunk=await replanDistrict(ctx,c,{removeRoadIds:[main.id],rebuildAffected:true})
 assert.ok(!trunk.ready&&trunk.issues.some(i=>i.code==='ROAD_REQUIRED'))
 for(const lot of [affected[0],c.lots.find(l=>!l.buildingId&&l.roadId===branch.id)]){
  assert.ok(lot)
  const locked=await replanDistrict(ctx,c,{...change,rebuildAffected:true,lockLotIds:[lot.id]})
  assert.ok(!locked.ready)
 }
 const next=await replanDistrict(ctx,c,{...change,rebuildAffected:true})
 assert.ok(next.ready,JSON.stringify(next.issues))
 assert.equal(next.network.roads.length,c.network.roads.length-1)
 assert.deepEqual(next.diff.changed,[])
 assert.equal(next.diff.removed.length,next.diff.affected.length+1)
 assert.ok(next.diff.removed.includes(c.ids[branch.id]))
 assert.ok(next.network.connected)
 assert.equal(next.access.passed,33)
 assert.deepEqual(next.placed,site.counts)
})

test('局部重算拒绝越界、过期地块、越权用途和矛盾锁定，保留并可清空上次锁',async()=>{
 const site=flatSite(),ctx=planningContext(site),c=await planDistrict(ctx,params(site))
 const id=c.lots.find(l=>l.use==='warehouse').id
 for(const edit of [{},{area:{...site.area,maxX:site.area.maxX+1}},{lockLotIds:['gone']},{removeRoadIds:['unknown']},
  {lockLotIds:[id],excludedLotIds:[id]},{uses:[]},{uses:['shop','shop']},{uses:['residential'],counts:{warehouse:0}},
  {styles:{road:industrial}},{items:[]},{counts:{shop:-1}},{rebuildAffected:'yes'}])
  await assert.rejects(replanDistrict(ctx,c,edit))
 const first=await replanDistrict(ctx,c,{lockLotIds:[id]})
 const second=await replanDistrict(ctx,first,{gap:4})
 assert.deepEqual(second.lockLotIds,[id])
 const cleared=await replanDistrict(ctx,second,{lockLotIds:[]})
 assert.deepEqual(cleared.lockLotIds,[])
 assert.deepEqual(first.lockLotIds,[id])
})

test('再规划前复查旧底图，已知区块改变即中止且不发布旧版或局部对象',async()=>{
 const site=complexSite(),ctx=planningContext(site),before=structuredClone(site.project)
 const c=await planDistrict(ctx,params(site))
 assert.ok(c.ready)
 assert.ok(c.construction.cut+c.construction.fill>0)
 const old=ctx.readChunks
 ctx.readChunks=async(...args)=>{
  const group=await old(...args)
  if(group[0])group[0].sections[0].blocks[0]=0
  return group
 }
 await assert.rejects(replanDistrict(ctx,c,{gap:5}),/底图区块/)
 assert.deepEqual(site.project,before)
})
