import assert from 'node:assert/strict'
import test from 'node:test'
import {readFileSync} from 'node:fs'
import {gunzipSync} from 'node:zlib'
import {bundle} from './bundle.mjs'
import {complexSite,flatSite,planningContext,riverSite} from './fixtures/planning.mjs'

const {parseProject,serialize,fresh,initialView,bounds,proposal,makeRoad,listStyles,editStyle,previewStyle,styleProject,verifySite}=bundle(`
 export {parseProject,serialize,fresh,initialView,bounds} from './src/model'
 export {proposal} from './src/planner'
 export {makeRoad} from './engine/index.ts'
 export {listStyles,editStyle} from './src/styles/presets'
 export {previewStyle,styleProject} from './src/styles/preview'
 export {verifySite} from './src/urban/evidence'
`)
const street=()=>parseProject(gunzipSync(readFileSync(new URL('../docs/examples/v0.4-neighborhood.mcs',import.meta.url))).toString())
const ref=({id,revision})=>({id,revision})
const [industry,homes]=listStyles(fresh()).map(ref)
const save=p=>serialize(p,p.view??initialView())
const review=(p,target,style=industry,excludeIds,options)=>previewStyle(planningContext({},p),{target,ref:style,excludeIds},options)

test('旧版街区两次换色后重开，入口和临街关系保持可达，锁定及跨界对象原样保留',async()=>{
 const original=street(),copy=save(original),target={area:flatSite().area}
 let p=original
 for(const style of [industry,homes]){
  const stages=[]
  const preview=await review(p,target,style,[],{onProgress:stage=>stages.push(stage)})
  assert.ok(preview.ready,JSON.stringify(preview.issues))
  assert.ok(stages.includes('记录原有入口')&&stages.includes('检查人行道通路'))
  assert.equal(preview.changes.length,21)
  assert.deepEqual(preview.skipped.map(s=>s.id),['west','east','old-building'])
  assert.deepEqual(preview.issues,[])
  assert.deepEqual(preview.materials,[])
  const next=styleProject(p,structuredClone(preview))
  assert.equal(save(original),copy)
  assert.equal(next.objects.length,p.objects.length)
  for(const [i,obj] of next.objects.entries()){
   const old=p.objects[i]
   assert.equal(obj.id,old.id)
   assert.deepEqual(bounds(obj),bounds(old))
   if(!preview.affected.includes(old.id)){assert.equal(obj,old);continue}
   const palette=listStyles(p).find(s=>s.id===style.id)[obj.kind]
   for(const key of Object.keys(old))if(!(key in palette))assert.deepEqual(obj[key],old[key])
   for(const [k,v] of Object.entries(palette))assert.equal(obj[k],v)
  }
  p=parseProject(save(next))
  assert.deepEqual(p.objects,next.objects)
  assert.equal(p.format,'mc-map-studio-1')
 }
 const none=await review(p,target,homes)
 assert.ok(!none.ready)
 assert.equal(none.skipped.length,24)
 assert.throws(()=>styleProject(p,none),/尚未通过/)
})

test('联动主体及手工装修在 v2 重开后不变，单独选取或排除构件不会暗中解绑',async()=>{
 const p=fresh()
 p.objects=proposal(JSON.stringify({operations:[{type:'building.add',style:'residential',x:0,y:64,z:0,
  width:25,depth:13,floors:4,assembly:{recipe:'cn-residence',version:1}}]}),p).objects
 const [b,first,...parts]=p.objects
 b.floorPlans={0:{use:'lobby',furnished:false,details:[[2,1,1,3,2,1,'minecraft:gold_block']]},2:{finish:'cool',doorOffset:1}}
 assert.throws(()=>parseProject(save(p)),/内门通道/)
 b.floorPlans[0].details=[[6,1,1,7,2,1,'minecraft:gold_block']]
 first.name='手工命名的雨篷'
 const before=parseProject(save(p)),target={id:b.id}
 assert.equal(before.format,'mc-map-studio-2')
 assert.match((await review(p,{id:first.id})).skipped[0].reason,/联动附件/)
 assert.match((await review(p,target,industry,[parts[0].id])).skipped[0].reason,/联动组/)
 first.hidden=true
 assert.match((await review(p,target)).skipped[0].reason,/联动组/)
 delete first.hidden
 const r=await review(before,target)
 assert.ok(r.ready,JSON.stringify(r.issues))
 assert.deepEqual(r.affected,[b.id])
 const next=styleProject(before,r),again=parseProject(save(next))
 assert.equal(again.format,'mc-map-studio-2')
 assert.deepEqual(again.objects[0].floorPlans,b.floorPlans)
 assert.deepEqual(again.objects[0].assembly,b.assembly)
 assert.deepEqual(again.objects.slice(1),before.objects.slice(1))
 assert.equal(again.objects[0].wall,'minecraft:bricks')
})

test('保护、隐藏、地形、排除及错误范围均有原因，预览不修改原工程',async()=>{
 const {area,project:p}=riverSite()
 const [,west,east,street]=p.objects
 p.zones.push({...bounds(street),id:'protected',name:'历史风貌区'})
 west.hidden=true
 const copy=save(p)
 const result=await review(p,{area},industry,[east.id])
 assert.ok(!result.ready)
 const skipped=new Map(result.skipped.map(s=>[s.id,s.reason]))
 for(const [id,reason] of [['river',/地形/],[west.id,/隐藏/],[east.id,/排除/],[street.id,/保护区/],['old-building',/锁定/]])
  assert.match(skipped.get(id),reason)
 await assert.rejects(review(p,{id:'lost'}),/不存在/)
 await assert.rejects(review(p,{id:west.id,area}),/对象或一个选区/)
 await assert.rejects(review(p,{area:{...area,minX:area.maxX+1}}))
 await assert.rejects(review(p,{area},industry,['<bad>']),/排除对象/)
 await assert.rejects(review(p,{area},industry,[],{signal:AbortSignal.abort()}),{name:'AbortError'})
 assert.equal(save(p),copy)
})

test('缺失模组或危险材质整批阻止，排除对应对象后只检查剩余适用项',async()=>{
 const p=street(),target={area:flatSite().area}
 for(const [wall,code] of [['demo:missing','missing'],['sand','unsafe'],['oak_log[axis=bad]','invalid']]){
  const q=editStyle(p,{action:'create',draft:{name:'展厅',appliesTo:['shop','road'],building:{wall},road:{material:'stone'}}})
  const style=ref(q.stylePresets[0])
  const bad=await review(q,target,style)
  assert.ok(!bad.ready)
  assert.equal(bad.changes.length,0)
  assert.equal(bad.materials[0].code,code)
  assert.throws(()=>styleProject(q,bad),/尚未通过/)
  const roads=await review(q,target,style,q.objects.filter(o=>o.style==='shop').map(o=>o.id))
  assert.ok(roads.ready,JSON.stringify(roads.issues))
  assert.ok(roads.changes.every(o=>o.kind==='road'))
  assert.ok(roads.changes.length>1)
 }
})

test('过期预设、变更保护范围、篡改预览及试算期间撤销均拒绝提交',async()=>{
 const p=editStyle(street(),{action:'copy',ref:industry,name:'旧工业'})
 const b=p.objects.at(-1),target={id:b.id},s=ref(p.stylePresets[0])
 const r=await review(p,target,s)
 assert.ok(r.ready)
 const renamed=editStyle(p,{action:'rename',ref:s,name:'旧厂房'})
 assert.throws(()=>styleProject(renamed,r),/修订号/)
 assert.throws(()=>styleProject({...p,zones:[...p.zones,{...bounds(b),id:'z',name:'保护'}]},r),/已更改/)
 const moved={...p,objects:p.objects.map(o=>o===b?{...o,x:o.x+1}:o)}
 assert.throws(()=>styleProject(moved,r),/已更改/)
 r.changes[0].floors++
 assert.throws(()=>styleProject(p,r),/已更改/)
 const ctx=planningContext({},p)
 await assert.rejects(previewStyle(ctx,{ref:s,target},{onProgress(){ctx.project=renamed}}),/已变化/)
})

test('关联存档在缺块、未完成、断开连接、预览后被改写时均拒绝换色',async()=>{
 const s=complexSite(),p=s.project
 const street=makeRoad('test-road',[{x:-25,y:64,z:24},{x:45,y:64,z:24}])
 p.objects.push(street)
 const request={ref:industry,target:{id:street.id}}
 const incomplete=await previewStyle(planningContext(s),request)
 assert.ok(!incomplete.ready)
 assert.ok(incomplete.issues.some(i=>i.code==='UNKNOWN_CHUNK'&&i.point.x===16&&i.point.z===16))
 await assert.rejects(previewStyle(planningContext({},p),request),/重新关联/)
 const valid={ref:industry,target:{id:'ramp'}}
 const ok=await previewStyle(planningContext(s),valid)
 assert.ok(ok.ready,JSON.stringify(ok.issues))
 assert.ok(ok.evidence.length>=4)
 await verifySite(planningContext(s),ok.evidence)
 const swapped=planningContext(s)
 swapped.readChunks=async(...args)=>{
  const data=await s.readChunks(...args)
  data[0].sections[0].blocks[0]=0
  return data
 }
 await assert.rejects(verifySite(swapped,ok.evidence),/底图区块/)
})
