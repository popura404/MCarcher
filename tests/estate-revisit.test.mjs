import test from 'node:test'
import assert from 'node:assert/strict'
import {bundle} from './bundle.mjs'
import {estateSite,context} from './fixtures/estate.mjs'

const {interpretDistrict,planDistrict,replanDistrict,districtProject,districtSpec,serialize,initialView,parseProject,
 archiveDelta,archiveSnapshot,savedEstates,makeRoad,makeBuilding,generate,objectDigest}=bundle(`
 export {planDistrict,replanDistrict} from './src/urban/plan'
 export {interpretDistrict} from './src/urban/intent'
 export {districtProject} from './src/urban/stage'
 export {districtSpec} from './src/urban/spec'
 export {serialize,initialView,parseProject} from './src/model'
 export {archiveDelta,archiveSnapshot} from './src/archive'
 export {objectDigest} from './src/city/revisit'
 export {savedEstates} from './src/estate/spec'
 export {makeRoad,makeBuilding,generate} from './engine/index.ts'
`)
const save=p=>serialize(p,initialView())
const moved=(ctx,c,gateOffset=56)=>replanDistrict(ctx,c,{estate:{gateOffset}})
const ready=c=>assert.equal(c.ready,true,JSON.stringify(c.issues))
function reopen(p){
 const [{area,revisit}]=savedEstates(p)
 return planDistrict(context(p),{area,revisit})
}

test('B01 · 精确栋数与独立院界，不接受截断、旧用途混用、隐藏人行道或未支持参数',()=>{
 const {project,spec,road}=estateSite()
 assert.equal(districtSpec(project,{area:spec.area,counts:{residential:33}}).counts.residential,33)
 for(const n of [0,33,6.5,-1,'6',null])assert.throws(()=>districtSpec(project,{...spec,counts:{residential:n}}))
 assert.throws(()=>districtSpec(project,{...spec,counts:{residential:33}}),/17 \+ 16/)
 assert.equal(districtSpec(project,{...spec,counts:undefined,city:{water:'none'}}).counts.residential,6)
 for(const patch of [{shaded:true},{counts:{shop:1,residential:4}},{city:{water:'new'}},
  {entranceDesign:{plinthHeight:1}},{estate:{...spec.estate,items:[]}},{estate:{...spec.estate,minGap:0}},
  {estate:{...spec.estate,building:{plinthHeight:5}}},{estate:{...spec.estate,version:2}},
  {estate:{...spec.estate,boundary:{...spec.estate.boundary,minZ:-43}}}])
  assert.throws(()=>districtSpec(project,{...spec,...patch}))
 for(const change of [{sidewalk:0},{hidden:true}])assert.throws(()=>districtSpec({...project,objects:[{...road,...change}]},spec))
})

test('中文小区需求区分栋数、层数、台基和门位，开放边界须明确矮绿篱',async()=>{
 const {project,spec,ctx}=estateSite()
 const request=text=>interpretDistrict(project,text,{area:spec.area})
 const result=request('建一个 6 栋 7 层的小区，地基高两格，南边开门')
 assert.deepEqual(result.questions,[])
 assert.equal(result.spec.counts.residential,6)
 assert.equal(result.spec.estate.building.floors,7)
 assert.equal(result.spec.estate.building.plinthHeight,2)
 assert.deepEqual(result.spec.estate.boundary,spec.estate.boundary)
 const c=await planDistrict(ctx,result.spec)
 ready(c)
 const local=interpretDistrict(project,'房子一栋都别动，只把主门往东挪 8 格',undefined,c)
 assert.equal(local.edit.estate.gateOffset,56)
 const dense=interpretDistrict(project,'楼挤一点，层数和数量保持不变',undefined,c)
 assert.equal(dense.spec.estate.crowding,60)
 assert.deepEqual(dense.spec.counts,c.spec.counts)
 assert.deepEqual(dense.spec.estate.building,c.spec.estate.building)
 const open=request('小区不要商铺，不要围墙，只留矮绿篱')
 assert.equal(open.spec.estate.wall.style,'openHedge')
 assert.equal(open.spec.counts.shop,0)
 for(const text of ['小区2到12栋都行','小区不要矮绿篱','开放式小区','建3.5栋小区','建33栋住宅小区']){
  const r=request(text)
  assert.ok(r.questions.length&&!r.spec)
 }
})

test('B06 · 多门重开后按键移侧门，同侧其余门的脚位和住宅主路不变',async()=>{
 const {project,spec,ctx}=estateSite()
 const main=spec.estate.gates[0]
 spec.estate.gates.push({...main,key:'second',offset:18},{...main,key:'third',offset:76})
 spec.estate.wall={thickness:3}
 const c=await planDistrict(ctx,spec)
 ready(c)
 const p=parseProject(save(districtProject(project,c)))
 const retry=await reopen(p)
 ready(retry)
 const edit=gateOffset=>replanDistrict(context(p),retry,{estate:{gateKey:'second',gateOffset}})
 await assert.rejects(edit(42),/重叠/)
 const next=await edit(25)
 ready(next)
 const saved=parseProject(save(districtProject(p,next)))
 assert.deepEqual(saved.estates[0].targets.map(t=>t.x),[0,-23,28])
 assert.deepEqual(next.diff.changed,[c.ids['wall-south'],c.ids['path-gate']])
 assert.ok(next.estate.evidence.gates.every(g=>g.status==='pass'))
 ready(await reopen(saved))
})

test('T01 · 多批私有试算、末批失败及中途取消均不写工程',async()=>{
 const {project,ctx,spec}=estateSite(32),before=save(project)
 const c=await planDistrict(ctx,spec)
 ready(c)
 assert.equal(c.access.passed,32)
 assert.ok(c.batches.length>=2&&c.batches.every(b=>b.ids.length<=32&&b.estimated<=1000000&&b.writes<=1250000))
 assert.deepEqual(c.estate.record.groups.map(g=>g.length),[8,8,8,8])
 assert.ok(c.access.buildings.some(b=>b.distance>64))
 assert.equal(save(project),before)
 const failed=await planDistrict(ctx,spec,{singleBatch:true})
 assert.ok(!failed.ready&&!failed.items.length&&failed.issues.some(i=>i.code==='BUDGET'))
 const controller=new AbortController()
 await assert.rejects(planDistrict(ctx,spec,{signal:controller.signal,onProgress(stage,i){
  if(stage==='分批复核'&&i===1)controller.abort()
 }}),{name:'AbortError'})
 const late=await planDistrict(ctx,{...spec,estate:{...spec.estate,wall:{height:12}}})
 assert.ok(!late.ready&&late.issues.some(i=>i.level==='error'))
 for(const candidate of [failed,late])assert.throws(()=>districtProject(project,candidate))
 assert.equal(save(project),before)
})

test('T02 · 重开原址移门，只重建南墙与接驳，保留住宅锁定、装修、顺序和真实 ID',async()=>{
 const {project,ctx,spec}=estateSite()
 const c=await planDistrict(ctx,spec)
 ready(c)
 const first=districtProject(project,c)
 const before=archiveSnapshot(undefined,structuredClone(archiveDelta(undefined,project)))
 const built=archiveSnapshot(before,structuredClone(archiveDelta(project,first)))
 assert.deepEqual(JSON.parse(save(built)),JSON.parse(save(first)))
 const undone=archiveSnapshot(built,structuredClone(archiveDelta(first,project)))
 assert.deepEqual(JSON.parse(save(undone)),JSON.parse(save(project)))
 assert.equal(Object.hasOwn(undone,'estates'),false)
 const p=parseProject(save(archiveSnapshot(undone,structuredClone(archiveDelta(project,first)))))
 const home=p.objects[1]
 home.floorPlans={2:{finish:'warm'}}
 home.floors=3
 home.locked=true
 p.objects.find(o=>o.id===c.ids['wall-north']).locked=true
 const retry=await reopen(p)
 ready(retry)
 assert.equal(retry.batches.length,0)
 assert.equal(retry.estate.metrics.floorRatio,33*17*17/(96*72))
 const beforeMove=save(p)
 const changed=await moved(context(p),retry)
 ready(changed)
 assert.deepEqual(changed.diff.changed,[c.ids['wall-south'],c.ids['path-gate']])
 assert.deepEqual(changed.batches.flatMap(b=>b.ids),changed.diff.changed)
 assert.equal(changed.diff.retained.length,10)
 assert.equal(save(p),beforeMove)
 const next=districtProject(p,structuredClone(changed))
 assert.deepEqual(next.objects.map(o=>o.id),p.objects.map(o=>o.id))
 for(const [i,o] of p.objects.entries())if(!changed.diff.changed.includes(o.id))assert.equal(next.objects[i],o)
 assert.equal(next.estates.length,1)
 assert.equal(next.estates[0].target.x,8)
 const cells=new Map()
 generate(next.objects,(x,y,z,state)=>{if(z===35&&y===65)cells.set(x,state)})
 assert.match(cells.get(0),/^minecraft:(?:bricks|stone_bricks)$/)
 assert.equal(cells.get(8),undefined)
 const restored=parseProject(save(next))
 const reviewed=await reopen(restored)
 ready(reviewed)
 assert.deepEqual(reviewed.access,changed.access)
 const back=await moved(context(restored),reviewed,48)
 ready(back)
 assert.equal(save(districtProject(restored,back)),beforeMove)
})

test('T03 · 篡改引用、复核证据、临时 ID、院界或入口标高均拒绝',async()=>{
 const {project,ctx,spec}=estateSite()
 const c=await planDistrict(ctx,spec)
 ready(c)
 for(const mutate of [d=>d.estate.record.groups[0].reverse(),d=>d.estate.record.target.x++,
  d=>d.shortfall.residential=42,d=>d.network.connected=false,d=>d.survey.protected=21,
  d=>d.access.buildings[0].path.pop(),d=>d.estate.evidence.complete=false,d=>d.items[0].y++,d=>d.batches.pop()]){
  const q=structuredClone(c)
  mutate(q)
  assert.throws(()=>districtProject(project,q))
 }
 const p=districtProject(project,c)
 const data=save(p)
 assert.doesNotMatch(data,/"(?:reviewKey|evidence|pathTruncated|districtId|proposalId)":/)
 for(const mutate of [r=>r.groups[0].reverse(),r=>r.wallIds[0]=r.pathIds[1],r=>r.target.y++,
  r=>r.groundY++,r=>r.ids.foo='new',r=>r.spec.revisit='stale',r=>r.spec.estate.gates[0].offset++,
  r=>r.spec.estate.key='../bad',r=>r.digests[1]='',r=>r.spec.estate.gates[0].extra=true]){
  const doc=JSON.parse(data)
  mutate(doc.estates[0])
  assert.throws(()=>parseProject(JSON.stringify(doc)))
 }
 const [{area,revisit}]=savedEstates(p)
 await assert.rejects(planDistrict(context(p),{area:{...area,maxX:area.maxX-1},revisit}),/原选区/)
 for(const change of [r=>{r.target.z++;r.targets[0].z++},r=>{r.groundY++;r.target.y++;r.targets[0].y++}]){
  const tampered=JSON.parse(data)
  change(tampered.estates[0])
  assert.ok(!(await reopen(parseProject(JSON.stringify(tampered)))).ready)
 }
 await assert.rejects(planDistrict(context(p),{...spec,revisit,seed:2026}),/重新勘测/)
 await assert.rejects(replanDistrict(ctx,c,{estate:{gateOffset:45},counts:{residential:1}}),/未知参数/)
})

test('T03 · 设计层数或合法格式的摘要被改时重勘拦截，门键和目标不得重复或错序',async()=>{
 const {project,ctx,spec}=estateSite()
 spec.estate.gates.push({...spec.estate.gates[0],key:'second',offset:18})
 const c=await planDistrict(ctx,spec)
 ready(c)
 const data=save(districtProject(project,c))
 assert.deepEqual(c.estate.record.gateBindings,['south-main','second'].map(key=>({key,roadId:'public-south',required:true})))
 for(const mutate of [r=>r.spec.estate.gates[1].key=r.spec.estate.gates[0].key,
  r=>r.spec.estate.gates[0].key='renamed',r=>r.spec.estate.gates[0].required=false,
  r=>r.spec.estate.gates[0].targetRoadIds[0]='side-road',r=>r.gateBindings[0].key='renamed',
  r=>r.gateBindings.pop(),r=>r.gateBindings.reverse(),r=>r.gateBindings[1].extra=true,
  r=>r.targets.reverse(),r=>r.spec.estate.gates.reverse()]){
  const doc=JSON.parse(data)
  mutate(doc.estates[0])
  assert.throws(()=>parseProject(JSON.stringify(doc)))
 }
 for(const mutate of [r=>r.spec.estate.building.floors++,r=>r.digests[0]='abcd-abcd',
  r=>[r.digests[0],r.digests[1]]=[r.digests[1],r.digests[0]]]){
  const doc=JSON.parse(data)
  mutate(doc.estates[0])
  const p=parseProject(JSON.stringify(doc)),before=save(p),review=await reopen(p)
  assert.equal(review.ready,false)
  assert.ok(review.issues.some(i=>i.code==='ESTATE_SITE'&&i.message.includes(c.ids['home-1'])))
  assert.throws(()=>districtProject(p,review))
  assert.equal(save(p),before)
 }
})

test('T03 · 旧同侧门记录重勘不改写，移门后新增绑定，跨侧院门缺绑定时拒绝',async()=>{
 const {project,ctx,spec}=estateSite()
 const gate=spec.estate.gates[0]
 spec.estate.gates.push({...gate,key:'second',offset:18})
 const c=await planDistrict(ctx,spec)
 ready(c)
 const doc=JSON.parse(save(districtProject(project,c)))
 delete doc.estates[0].gateBindings
 const p=parseProject(JSON.stringify(doc)),before=save(p),review=await reopen(p)
 ready(review)
 assert.equal(Object.hasOwn(review.estate.record,'gateBindings'),false)
 assert.equal(save(districtProject(p,review)),before)
 const move=await moved(context(p),review)
 ready(move)
 const q=parseProject(save(districtProject(p,move)))
 assert.deepEqual(q.estates[0].gateBindings,c.estate.record.gateBindings)
 assert.equal(save(p),before)
 const bad=doc.estates[0]
 bad.spec.estate.gates[1].side='north'
 bad.targets[1].z=-40
 assert.throws(()=>parseProject(JSON.stringify(doc)),/小区记录/)
 q.estates[0].spec.estate.gates[0].key='renamed'
 assert.equal((await reopen(q)).ready,false)
})

test('T03 · 单楼台基、立面重算保存设计摘要，旧版立面含室内手改时保留并提示核对',async()=>{
 const {project,ctx,spec}=estateSite()
 const c=await planDistrict(ctx,spec),p=parseProject(save(districtProject(project,c)))
 const id=c.ids['home-1'],home=q=>q.objects.find(o=>o.id===id)
 home(p).floors=4
 home(p).floorPlans={2:{finish:'warm'}}
 const edit=async(q,options)=>replanDistrict(context(q),await reopen(q),{estate:{home:1,...options}})
 const raised=await edit(p,{plinthHeight:3})
 ready(raised)
 const q=parseProject(save(districtProject(p,raised)))
 assert.notEqual(q.estates[0].digests[0],objectDigest(home(q)))
 ready(await reopen(q))
 const revised=await edit(p,{facade:'ribbon'})
 ready(revised)
 const restored=parseProject(save(districtProject(p,revised)))
 const digest=restored.estates[0].digests[0]
 assert.notEqual(digest,objectDigest(home(restored)))
 assert.equal(home(restored).floors,4)
 assert.deepEqual(home(restored).floorPlans,home(p).floorPlans)
 const clean=await reopen(restored)
 ready(clean)
 assert.ok(!clean.issues.some(i=>i.code==='ESTATE_FACADE_REVIEW'))
 // Older records fingerprinted the actual home at the time of the facade edit.
 restored.estates[0].digests[0]=objectDigest(home(restored))
 assert.equal((await reopen(restored)).ready,false)
 delete restored.estates[0].gateBindings
 home(restored).floors=5
 const old=parseProject(save(restored)),review=await reopen(old)
 ready(review)
 assert.equal(save(districtProject(old,review)),save(old))
 assert.ok(review.issues.some(i=>i.level==='warning'&&i.code==='ESTATE_FACADE_REVIEW'&&i.id===id))
 const rejected=await replanDistrict(context(old),review,{estate:{era:'factory'}})
 assert.ok(!rejected.ready&&rejected.issues.some(i=>i.level==='error'&&i.message.includes(id)),JSON.stringify(rejected.issues))
 const move=await moved(context(old),review)
 ready(move)
 const next=parseProject(save(districtProject(old,move)))
 assert.ok(next.estates[0].gateBindings)
 assert.deepEqual(home(next),home(old))
 assert.equal(next.estates[0].digests[0],digest)
 const again=await reopen(next)
 ready(again)
 assert.ok(!again.issues.some(i=>i.code==='ESTATE_FACADE_REVIEW'))
})

test('B07/T05 · 禁建、道路重叠、锁定和过期候选无法绕过复核',async()=>{
 const {project,ctx,spec,road}=estateSite()
 const c=await planDistrict(ctx,spec)
 ready(c)
 const at={minX:0,maxX:0,minY:64,maxY:66,minZ:38,maxZ:38}
 const inner=makeRoad('inner',[{x:-48,y:64,z:0},{x:47,y:64,z:0}])
 const home=makeBuilding('existing',-21,64,-26,{style:'residential',width:11,depth:11,locked:true})
 for(const [p,s] of [[project,{...spec,noBuild:[at]}],[{...project,zones:[{...at,id:'protect',name:'保护区'}]},spec],
  [{...project,objects:[road,home]},spec],
  [{...project,objects:[road,inner]},spec],[project,{...spec,area:{...spec.area,maxY:90}}]]){
  const before=save(p)
  const result=await planDistrict(context(p),s)
  assert.equal(result.ready,false)
  assert.throws(()=>districtProject(p,result))
  assert.equal(save(p),before)
 }
 const first=districtProject(project,c)
 const locked=parseProject(save(first))
 locked.objects.find(o=>o.id===c.ids['wall-south']).locked=true
 const review=await reopen(locked)
 ready(review)
 assert.ok(!(await moved(context(locked),review)).ready)
 road.sidewalk=1
 assert.throws(()=>districtProject(project,c),/重新试算/)
})
