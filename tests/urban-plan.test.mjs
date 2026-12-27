import test from 'node:test'
import assert from 'node:assert/strict'
import {bundle} from './bundle.mjs'
import {flatSite,complexSite,riverSite,planningContext} from './fixtures/planning.mjs'

const {planDistrict,design,serialize,initialView,auditDistrict,districtCandidate,districtProject,bounds,touches}=bundle(`
 export {planDistrict} from './src/urban/plan'
 export {districtProject} from './src/urban/stage'
 export {bounds,touches} from './src/model'
 export {design,serialize,initialView} from './src/model'
 export {auditDistrict} from './src/district-audit'
 export {districtCandidate} from './src/district-candidate'
`)
const mainOnly=({area,connections,seed})=>({area,connections,seed,counts:{},spacing:0})
const input=({area,connections,seed,counts})=>({area,connections,seed,counts})
const key=p=>[p.x,p.y,p.z].join()

// Verify the actual lane raster instead of trusting control point links.
function requireConnected(objects,area,points){
 const lanes=new Set(),emit=()=>{}
 emit.roadSurface=t=>{if(t.kind==='lane')lanes.add(key(t))}
 design(objects.filter(o=>o.kind==='road'),emit,area)
 const queue=[points[0]]
 assert.ok(lanes.delete(key(points[0])),'起始接点处没有车道')
 for(let i=0;i<queue.length;i++){
  const p=queue[i]
  for(const [dx,dz] of [[0,1],[0,-1],[1,0],[-1,0]])for(let dy=-1;dy<=1;dy++){
   const q={x:p.x+dx,z:p.z+dz,y:p.y+dy}
   if(lanes.delete(key(q)))queue.push(q)
  }
 }
 const reached=new Set(queue.map(key))
 for(const p of points)assert.ok(reached.has(key(p)),'不能到达接点 '+key(p))
 return reached
}
function inside({minX,maxX,minY,maxY,minZ,maxZ},x,y,z){
 return x>=minX&&x<=maxX&&y>=minY&&y<=maxY&&z>=minZ&&z<=maxZ
}

test('两点接路试算绕开公园，逐格确认路缘、净空、门前通行和取消后原工程快照',async()=>{
 const s=flatSite(),ctx=planningContext(s),raw=mainOnly(s),view=initialView()
 const before=serialize(s.project,view),steps=[]
 const proposal=await planDistrict(ctx,raw,{onProgress:(...step)=>steps.push(step)})
 assert.equal(proposal.network.connected,true,JSON.stringify(proposal.issues))
 assert.ok(proposal.items.length>0)
 assert.equal(proposal.items.every(o=>o.kind==='road'),true)
 assert.ok(proposal.network.roads.some(r=>r.detour))
 assert.ok(steps.some(([,done,total])=>done===total&&done>0))
 assert.equal(proposal.batches.length,1)
 let writes=0
 design(proposal.items,(x,y,z)=>{
  writes++
  assert.ok(inside(s.area,x,y,z))
  assert.ok(!inside(s.protectedZone,x,y,z))
 })
 assert.equal(writes,proposal.batches[0].writes)
 requireConnected(proposal.items,s.area,s.connections)
 const preview=districtCandidate(ctx,[...s.project.objects,...proposal.items])
 const audit=await auditDistrict(preview,{ids:[s.oldId],includePath:true})
 assert.equal(audit.summary.pass,1)
 assert.equal(audit.buildings[0].openWidth,audit.buildings[0].entryWidth)
 const repeat=await planDistrict(ctx,raw)
 assert.deepEqual(repeat.network,proposal.network)
 assert.deepEqual(repeat.items.map(({id,...o})=>o),proposal.items.map(({id,...o})=>o))
 assert.notEqual(repeat.items[0].id,proposal.items[0].id)
 assert.equal(serialize(s.project,view),before)
 const cancel=new AbortController()
 await assert.rejects(planDistrict(ctx,raw,{signal:cancel.signal,onProgress:()=>cancel.abort()}),{name:'AbortError'})
 assert.equal(serialize(s.project,view),before)
})

test('纵贯选区的禁建带不能强行穿越，返回定位问题且不改工程',async()=>{
 const s=flatSite(),before=structuredClone(s.project)
 const candidate=await planDistrict(planningContext(s),{...mainOnly(s),noBuild:[{...s.area,minX:-2,maxX:1}]})
 assert.equal(candidate.network.connected,false)
 assert.equal(candidate.ready,false)
 assert.ok(candidate.issues.some(i=>i.level==='error'&&i.point))
 assert.deepEqual(s.project,before)
})

test('复杂地形的车道栅格在地面接通，在高架标高不可达，保留缺块位置',async()=>{
 const s=complexSite(),ctx=planningContext(s)
 const candidate=await planDistrict(ctx,mainOnly(s))
 assert.ok(candidate.network.connected,JSON.stringify(candidate.issues))
 assert.equal(candidate.survey.chunks,120)
 assert.equal(candidate.evidence.length,168)
 assert.equal(candidate.evidence.filter(([x,z])=>x>=-6&&x<=5&&z>=-5&&z<=4).length,120)
 assert.equal(candidate.issues.filter(i=>i.code==='UNKNOWN_CHUNK').length,2)
 const reached=requireConnected([...s.project.objects,...candidate.items],s.area,s.connections)
 assert.ok(reached.has('0,67,0'))
 assert.ok(!reached.has('0,77,0'))
 const noBridge=await planDistrict(ctx,{...mainOnly(s),connections:[s.connections[0],{x:0,y:77,z:0,roadId:'bridge'}]})
 assert.equal(noBridge.ready,false)
 assert.ok(!noBridge.network.connected&&noBridge.issues.some(i=>i.level==='error'))
})

test('224×192 完整方案有 6 仓 4 宅 2 铺、13 个通路和一份可编辑对象清单',async()=>{
 const s=flatSite(),ctx=planningContext(s),before=structuredClone(s.project)
 const c=await planDistrict(ctx,input(s))
 assert.ok(c.ready,JSON.stringify(c.issues))
 assert.deepEqual(c.placed,s.counts)
 assert.deepEqual(c.shortfall,{warehouse:0,residential:0,shop:0})
 assert.equal(c.network.roads.filter(r=>r.role==='main').length,1)
 assert.ok(c.network.roads.filter(r=>r.role==='branch').length>=3)
 assert.equal(c.batches.length,1)
 assert.equal(c.batches[0].ids.length,c.items.length)
 assert.equal(c.access.passed,13)
 assert.ok(c.access.buildings.every(b=>b.path?.length&&b.openWidth===b.entryWidth&&b.target))
 assert.equal(c.access.buildings.find(b=>b.id===s.oldId).roadId,'old-street')
 const accepted=districtProject(s.project,c)
 assert.deepEqual(s.project,before)
 assert.equal(accepted.marks.length,s.project.marks.length+1)
 assert.deepEqual(accepted.objects.slice(0,s.project.objects.length),before.objects)
 assert.deepEqual(accepted.objects.slice(s.project.objects.length),c.items)
 assert.ok(c.items.every(o=>!o.locked&&!o.hidden&&(o.kind==='building'||o.kind==='road')))
 assert.throws(()=>districtProject(accepted,c),/同编号/)
 const lots=c.lots.filter(o=>o.status==='built')
 assert.equal(lots.length,12)
 for(const lot of lots){
  const o=c.items.find(o=>o.id===c.ids[lot.buildingId])
  assert.equal(o.style,lot.use)
  const b=bounds(o)
  assert.ok(inside(lot.bounds,b.minX,b.minY,b.minZ)&&inside(lot.bounds,b.maxX,b.maxY,b.maxZ))
 }
 requireConnected(accepted.objects,s.area,[...s.connections,...c.network.roads.flatMap(o=>o.road.points)])
 design(c.items,(x,y,z)=>{
  assert.ok(inside(s.area,x,y,z))
  assert.ok(!inside(s.protectedZone,x,y,z))
 })
})

test('相同种子得到相同地块与建筑，变更种子或排除地块后只提交试算结果',async()=>{
 const s=flatSite(),ctx=planningContext(s)
 const first=await planDistrict(ctx,input(s)),second=await planDistrict(ctx,input(s))
 const geometry=c=>c.items.map(({id,...o})=>o)
 assert.deepEqual(geometry(first),geometry(second))
 assert.deepEqual(first.lots,second.lots)
 assert.deepEqual(first.network,second.network)
 const varied=await planDistrict(ctx,{...input(s),seed:s.seed+1})
 assert.notDeepEqual(geometry(first),geometry(varied))
 const lot=first.lots.find(l=>l.status==='built')
 const excluded=await planDistrict(ctx,{...input(s),excludedLotIds:[lot.id]})
 assert.ok(excluded.ready)
 assert.equal(excluded.lots.find(l=>l.id===lot.id).status,'excluded')
 assert.ok(excluded.items.filter(o=>o.kind==='building').every(o=>!touches(lot.bounds,bounds(o))))
 assert.deepEqual(excluded.network,first.network)
 assert.deepEqual(excluded.placed,s.counts)
})

test('可建设范围缩小后少建原因带有定位，不以重叠补足数量',async()=>{
 const s=flatSite()
 const area={...s.area,minX:-31,maxX:31,minZ:-31,maxZ:31}
 const c=await planDistrict(planningContext(s),{...input(s),area,connections:[]})
 assert.ok(c.network.connected)
 assert.ok(c.issues.some(i=>i.code==='LOT_SHORTFALL'&&i.point&&i.message.includes('少建')))
 const b=c.items.filter(o=>o.kind==='building')
 for(const [i,o] of b.entries())for(const other of b.slice(i+1))assert.ok(!touches(bounds(o),bounds(other)))
 for(const style of Object.keys(s.counts)){
  assert.equal(c.placed[style],b.filter(o=>o.style===style).length)
  assert.equal(c.placed[style]+c.shortfall[style],s.counts[style])
 }
})

test('单批预算拦截超过 32 项的整片方案，草稿中没有留下主路',async()=>{
 const s=riverSite(),before=structuredClone(s.project)
 const c=await planDistrict(planningContext(s),input(s),{singleBatch:true})
 assert.deepEqual(c.placed,s.counts)
 assert.ok(c.lots.filter(l=>l.status==='built').length+c.network.roads.length>32)
 assert.equal(c.ready,false)
 assert.deepEqual(c.items,[])
 assert.ok(c.issues.some(i=>i.code==='BUDGET'&&i.message.includes('32')))
 assert.throws(()=>districtProject(s.project,c),/未通过/)
 assert.deepEqual(s.project,before)
})
