import test from 'node:test'
import assert from 'node:assert/strict'
import {writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {tools} from '../mcp/tools.cjs'
import {tools as editorTools} from '../mcp/editor-tools.cjs'
import {temporary} from '../world/test/fixtures.cjs'
import {bundle} from './bundle.mjs'
import {districtClient,districtEditor} from './fixtures/city-mcp.mjs'
import {planningContext} from './fixtures/planning.mjs'
import {box} from './fixtures/nature.mjs'
import {stableDistrict} from './fixtures/infill.mjs'

const {fresh,makeRoad,planDistrict,districtProject,districtSpec,serialize,initialView,parseProject,createSession,
 proposedItems,interpretDistrict,archiveDelta,archiveSnapshot}=bundle(`
 export {archiveDelta,archiveSnapshot} from './src/archive'
 export {fresh,serialize,initialView,parseProject} from './src/model'
 export {makeRoad} from './engine/index.ts'
 export {planDistrict} from './src/urban/plan'
 export {districtSpec} from './src/urban/spec'
 export {districtProject} from './src/urban/stage'
 export {interpretDistrict} from './src/urban/intent'
 export {proposedItems} from './src/city/revisit'
 export {createSession} from './mcp/session'
`)
const view=initialView(),save=p=>serialize(p,view)
const road=(id,z=0,left=-15,right=240)=>makeRoad(id,[left,right].map(x=>({x,y:64,z})),{width:7,sidewalk:3,lamps:false})
const input={roadId:'street',era:'garden',maxEstates:1,homesPerEstate:6,maxFrontages:0,maxParks:0,maxParking:0,maxActivity:0}
const area=box(0,229,7,91)
const site=()=>({...fresh(),objects:[road('street')]})
const query=(fill={},bounds=area)=>({area:bounds,seed:1649,fill:{...input,...fill}})
const run=(project,spec,options)=>planDistrict(planningContext({project}),spec,options)
const ready=c=>assert.ok(c.ready,JSON.stringify(c.issues))
const publish=(project,c)=>parseProject(save(districtProject(project,c)))
const resume=(p,mode)=>({area:p.fills[0].area,fill:{from:p.fills[0].ids[0],mode}})
const restriction=x=>({...box(x,x,6,6,64,66),id:'reserved-'+x,name:'保留'})

test('E01 · 桌面写入线程保留填充历史，撤销清除，重做恢复，重开仍可重放',async()=>{
 const p=site(),c=await run(p,query())
 ready(c)
 const next=districtProject(p,c)
 let last,snapshot
 for(const state of [p,next,p,next]){
  snapshot=archiveSnapshot(snapshot,structuredClone(archiveDelta(last,state)))
  assert.deepEqual(snapshot.fills,state.fills)
  assert.equal(Object.hasOwn(snapshot,'fills'),state===next)
  last=state
 }
 const reopened=parseProject(save(snapshot))
 ready(await run(reopened,resume(reopened,'replay')))
})

test('03 · 三格缺口可接九十年代步道，五格步道尝试同尺寸后段，保留范围与选择顺序稳定',async()=>{
 const p=site()
 for(let x=2;x<96;x+=4)p.zones.push(restriction(x))
 const original=save(p)
 for(const era of ['garden','tower','nineties']){
  const spec=query({era})
  const first=await run(p,spec),again=await run(p,spec)
  ready(first);ready(again)
  const [r]=first.fill.estates
  assert.equal(first.fill.estates.length,1)
  assert.equal(first.access.passed,6)
  assert.equal(r.spec.area.maxX-r.spec.area.minX+1,96)
  if(era==='nineties')assert.equal(r.spec.area.minX,0)
  else{
   assert.ok(r.spec.area.minX>=96)
   assert.ok(first.issues.some(i=>i.code==='FILL_GATE_UNAVAILABLE'&&i.id==='street'&&i.point.x===0))
  }
  const h=r.spec.estate.walk.mainWidth>>1
  for(const t of r.targets)assert.ok(p.zones.every(b=>Math.abs(b.minX-t.x)>h))
  const stable=c=>save(stableDistrict(structuredClone(districtProject(p,c)),c.items))
  assert.equal(stable(first),stable(again))
 }
 assert.equal(save(p),original)
})

test('03 · 仅偏移位置有五格通路时双门退为单门，其他路仍可选，全阻断也保留合法活动场',async()=>{
 const p=site()
 for(let x=0;x<96;x++)if(x<66||x>70)p.zones.push(restriction(x))
 const shifted=await run(p,query({},box(0,95,7,91)))
 ready(shifted)
 assert.deepEqual(shifted.fill.estates[0].spec.estate.gates.map(g=>g.offset),[68])
 assert.ok(shifted.issues.some(i=>i.code==='FILL_SINGLE_GATE'))
 p.zones=[]
 for(let x=2;x<230;x+=4)p.zones.push(restriction(x))
 const refused=await run(p,query())
 assert.equal(refused.ready,false)
 assert.equal(refused.items.length,0)
 assert.ok(refused.issues.some(i=>i.code==='FILL_ESTATE'&&i.message.includes('5 格')))
 const partial=await run(p,query({maxActivity:1}))
 ready(partial)
 assert.equal(partial.fill.estimate.estates,0)
 assert.equal(partial.fill.estimate.activity,1)
 assert.ok(partial.fill.parcels.some(q=>q.kind==='vacant'&&q.reason))
 p.objects.push(road('other',120))
 const second=await run(p,query({additionalRoadIds:['other']},box(0,229,7,113)))
 ready(second)
 assert.equal(second.fill.estates.length,1)
 assert.ok(second.access.buildings.every(b=>b.roadId==='other'))
 const controller=new AbortController(),before=save(p)
 await assert.rejects(run(p,query(),{signal:controller.signal,onProgress(stage){
  if(stage.includes('独立院门'))controller.abort()
 }}),{name:'AbortError'})
 assert.equal(save(p),before)
})

test('E01 · 五个年代每院 2–12 栋全部保存回读，9–12 栋分成两组并可原位重勘',async()=>{
 const p=site()
 for(const era of ['factory','nineties','garden','tower','renewal'])for(let n=2;n<=12;n++){
  const c=await run(p,query({era,homesPerEstate:n,planting:true},box(0,199,7,136)))
  ready(c)
  assert.equal(c.access.passed,n)
  assert.ok(c.batches.every(b=>b.ids.length<=32))
  const next=publish(p,c),[r]=next.estates
  assert.deepEqual(r.groups.map(g=>g.length),n>8?[Math.ceil(n/2),Math.floor(n/2)]:[n])
  if(n>8){
   const reopened=await run(next,{area:r.spec.area,revisit:r.groups[0][0]})
   ready(reopened)
   assert.equal(reopened.access.passed,n)
   assert.equal(reopened.batches.length,0)
  }
 }
})

test('E01 · 12 栋沿街楼加四院各 12 栋，地块独立复核，公园、停车和活动场分别按配额迭代',async()=>{
 const p=site()
 const large=await run({...p,objects:[road('street',0,-500,500)]},
  query({era:'tower',maxEstates:4,maxFrontages:12,homesPerEstate:12,planting:true},box(-475,474,-124,124)))
 ready(large)
 assert.equal(large.access.passed,60)
 assert.equal(large.fill.estates.length,4)
 assert.ok(large.batches.every(b=>b.ids.length<=32))
 assert.ok(large.fill.street.links.length<=256)
 const fill={maxEstates:0,maxParks:2,maxParking:3,maxActivity:2}
 const c=await run(p,query(fill))
 ready(c)
 const m=c.fill.estimate
 assert.deepEqual([m.parks,m.parking,m.activity],[2,3,2])
 assert.equal(publish(p,c).landscapes.length,2)
 const intent=interpretDistrict(p,'按商品房自动填充，2个公园，3个停车场，2个活动场',query())
 for(const k of ['maxParks','maxParking','maxActivity'])assert.equal(intent.spec?.fill[k],fill[k])
 for(const changes of [{homesPerEstate:13},{maxParks:5},{maxParking:-1},{maxActivity:1.5}])
  assert.throws(()=>districtSpec(p,query(changes)))
})

test('E01 · 整批重放只读，不接受伪造引用、旧记录变更或跨区请求。只补空地保留锁定和手改物件',async()=>{
 const p=site(),spec=query({planting:true})
 const c=await run(p,spec)
 ready(c)
 const next=publish(p,c),before=save(next),replay=resume(next,'replay')
 const normalized=districtSpec(next,replay)
 assert.deepEqual(districtSpec(next,normalized),normalized)
 const trial=await run(next,normalized)
 ready(trial)
 assert.deepEqual(trial.fill.estimate,c.fill.estimate)
 assert.deepEqual(proposedItems(next,trial).map(o=>o.id),['street',...trial.items.map(o=>o.id)])
 assert.throws(()=>districtProject(next,trial),/仅供预览/)
 for(const wrong of [{...replay,seed:7},{...replay,area:box(0,219,7,91)},
  {...replay,fill:{...replay.fill,from:'invalid'}},{...replay,fill:{...replay.fill,ids:['street']}},
  {...normalized,fill:{...normalized.fill,homesPerEstate:12}}])assert.throws(()=>districtSpec(next,wrong))
 for(const invalid of [{version:2},{ids:['street','street']},{digest:'?'},{fill:{...input,maxParks:-1}},
  {fill:{...replay.fill}},{objects:[]}]){
  const copy=JSON.parse(before)
  Object.assign(copy.fills[0],invalid)
  assert.throws(()=>parseProject(JSON.stringify(copy)))
 }
 assert.equal(save(next),before)
 const home=next.objects.find(o=>o.kind==='building')
 home.wall='minecraft:obsidian'
 await assert.rejects(run(next,replay),/归属已变化/)
 home.locked=true
 await assert.rejects(run(next,replay),/锁定/)
 const vacant=await run(next,resume(next,'vacant'))
 ready(vacant)
 const extended=publish(next,vacant)
 assert.deepEqual(extended.objects.slice(0,next.objects.length),next.objects)
 assert.equal(extended.fills.length,2)
 assert.equal(extended.estates.length,2)
 assert.deepEqual(extended.estates[0],next.estates[0])
 assert.deepEqual(extended.fills[0],next.fills[0])
 assert.deepEqual(extended.streets,next.streets)
})

test('E01 · 两端 MCP 按保存编号整批重放和补空地，重放无法提交，补地可撤销重做',async t=>{
 const p=site(),spec=query({homesPerEstate:12,planting:true},box(0,309,7,136))
 p.objects=[road('street',0,-20,340)]
 const c=await run(p,spec)
 ready(c)
 const project=publish(p,c),temp=await temporary()
 let session,cli,editor,desktop
 t.after(async()=>{
  cli?.close();desktop?.close();editor?.close()
  try{await session?.close()}finally{await temp.cleanup()}
 })
 await writeFile(join(temp.dir,'site.mcs'),save(project))
 session=await createSession({root:temp.dir,project:'site.mcs'})
 cli=await districtClient(tools,session.call)
 editor=await districtEditor({project,area:spec.area},view)
 desktop=await districtClient(editorTools,editor.dispatch)
 const status=()=>cli.call('studio_status')
 const {revision,fills}=await status(),start=await desktop.call('studio_status')
 assert.deepEqual(start.fills,fills)
 assert.equal(fills[0].objects,c.items.length)
 assert.equal(fills[0].from,project.fills[0].ids[0])
 assert.doesNotMatch(JSON.stringify(fills),/"(?:digest|ids|template|reviewKey)":/)
 for(const mode of ['replay','vacant']){
  const request=resume(project,mode)
  const proposal=await cli.call('plan_district',{revision,...request})
  ready(proposal)
  assert.equal(!!proposal.fill.readOnly,mode==='replay')
  const ticket=await desktop.call('submit_district',{spec:request,title:'重访自动填充',revision:start.revision})
  assert.equal(ticket.status,'pending')
  const panel=await editor.review(ticket.proposalId)
  assert.deepEqual(panel.spec,proposal.spec)
  const preview=await planDistrict(editor.vp,panel.spec)
  ready(preview)
  assert.deepEqual(preview.fill.estimate,proposal.fill.estimate)
  assert.deepEqual(editor.submitted,[])
  const {districtId}=proposal
  const access=await cli.call('inspect_district',{districtId,revision,mode:'estateExit',estateKey:proposal.fill.estates[0].key})
  assert.equal(access.access.passed,12)
  const accept=()=>cli.call('apply_district',{districtId,revision,confirm:true})
  if(mode==='replay'){
   await assert.rejects(accept(),/仅供预览/)
   assert.throws(()=>districtProject(project,preview),/仅供预览/)
   await editor.decline(ticket.proposalId)
   assert.equal((await status()).revision,revision)
   continue
  }
  panel.confirm(districtProject(project,preview),preview.items[0].id,request.area)
  assert.equal((await desktop.call('studio_status')).fills.length,2)
  const applied=await accept()
  assert.equal((await status()).fills.length,2)
  const undo=await cli.call('manage_design',{revision:applied.revision,action:'undo'})
  assert.deepEqual((await status()).fills,fills)
  await cli.call('manage_design',{revision:undo.revision,action:'redo'})
  assert.equal((await status()).fills.length,2)
 }
})
