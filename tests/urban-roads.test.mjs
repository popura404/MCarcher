import test from 'node:test'
import assert from 'node:assert/strict'
import {bundle} from './bundle.mjs'
import {flatSite,riverSite,complexSite,planningContext} from './fixtures/planning.mjs'

const {districtSpec,surveySite,planRoads,fresh,generate,makeRoad}=bundle(`
 export {districtSpec} from './src/urban/spec'
 export {surveySite} from './src/urban/survey'
 export {planRoads} from './src/urban/roads'
 export {fresh} from './src/model'
 export {generate,makeRoad} from './engine/index.ts'
`)
const p=(x,z,y=64)=>({x,y,z})
const key=t=>[t.x,t.y,t.z].join(',')
function blank(){
 const s=flatSite()
 s.project=fresh('空白路网')
 s.area={...s.area,minX:-96,maxX:95,minZ:-112,maxZ:111}
 s.connections=[p(0,-80),p(0,80)]
 return s
}
async function plan(s,raw={},options={}){
 const {area,connections,counts,seed}=s,ctx=planningContext(s)
 const spec=districtSpec(s.project,{area,connections,counts,seed,...raw})
 const survey=await surveySite(ctx,spec)
 const network=await planRoads(ctx,spec,survey,options)
 return {...network,survey,spec}
}
function failed(net,pattern){
 assert.equal(net.connected,false)
 assert.deepEqual(net.roads,[])
 assert.deepEqual(net.joins,[])
 assert.deepEqual(net.deadEnds,[])
 const issue=net.issues.find(i=>i.level==='error')
 assert.ok(issue?.point,JSON.stringify(net.issues))
 assert.match(issue.message,pattern)
}
function checked(net,s){
 const {spec,survey,roads,joins,deadEnds}=net
 assert.equal(net.connected,true,JSON.stringify(net.issues))
 assert.equal(net.issues.some(i=>i.level==='error'),false)
 const names=new Set(s.project.objects.map(o=>o.id))
 for(const street of roads){
  assert.equal(street.road.id,street.id)
  assert.ok(!names.has(street.id))
  for(const id of street.dependsOn)assert.ok(names.has(id),'依赖必须先于当前道路 '+id)
  names.add(street.id)
  assert.equal(street.road.width,street.role==='main'?spec.mainWidth:spec.branchWidth)
  assert.equal(street.road.sidewalk,spec.sidewalk)
  assert.ok(street.grade<=100/spec.maxSlope+1e-9)
  let peak=0
  const points=street.road.points
  for(let i=1;i<points.length;i++){
   const a=points[i-1],b=points[i]
   peak=Math.max(peak,Math.abs(a.y-b.y)/Math.hypot(a.x-b.x,a.z-b.z))
  }
  assert.equal(street.grade,peak*100)
 }
 const {area}=spec,lanes=new Set()
 const emit=(x,y,z)=>{
  assert.ok(x>=area.minX&&x<=area.maxX&&z>=area.minZ&&z<=area.maxZ&&y>=area.minY&&y<=area.maxY)
  const cell=survey.at(x,z)
  assert.equal(cell.blocked,undefined)
  assert.equal(cell.water,false)
  assert.equal(cell.buffer,false)
  assert.notEqual(cell.y,null)
 }
 emit.roadSurface=q=>{
  if(q.kind==='lane')lanes.add(key(q))
  assert.ok(Math.abs(q.y-survey.at(q.x,q.z).y)<=2)
 }
 generate(roads.map(r=>r.road),emit)
 const nodes=[...joins,...deadEnds]
 assert.equal(nodes.length,new Set(nodes.map(key)).size)
 for(const t of nodes)assert.ok(lanes.has(key(t)),'接点和端点必须位于合并后的车道上 '+key(t))
 for(const q of spec.connections)if(!q.roadId)assert.ok(lanes.has(key(q)),'指定接点必须可达 '+key(q))
}

test('224×192 街区主支路交叉口可编辑、依赖有序，重复试算不改底图',async()=>{
 const s=flatSite(),before=structuredClone(s.project),steps=[]
 const a=await plan(s,{}, {onProgress:(...step)=>steps.push(step)})
 checked(a,s)
 assert.equal(a.spec.spacing,54)
 const [main,...branches]=a.roads
 assert.ok(branches.length>=4)
 assert.equal(main.role,'main')
 assert.deepEqual(new Set(main.dependsOn),new Set(['west','old-street','east']))
 assert.ok(branches.every(r=>r.role==='branch'&&r.dependsOn.length))
 assert.ok(branches.some(r=>r.dependsOn.length>=2),'至少一条横向支路连接多个交叉口')
 assert.ok(a.issues.some(i=>i.code==='BRANCH_SHIFT'))
 assert.ok(steps.some(([stage,done,total])=>stage.includes('支路')&&done===total&&done>0))
 for(const q of a.joins){
  const streets=a.roads.filter(r=>r.road.points.some(t=>key(t)===key(q)))
  if(!s.connections.some(t=>key(t)===key(q)))assert.ok(streets.length>=2,'新路口应有共同控制点')
 }
 const b=await plan(s)
 for(const field of ['roads','joins','deadEnds','issues'])assert.deepEqual(a[field],b[field])
 const trunk=await plan(s,{spacing:0})
 assert.equal(trunk.roads.length,1)
 assert.deepEqual(trunk.joins,s.connections,'接入路的重叠圆头只计一次接点')
 assert.deepEqual(trunk.deadEnds,[])
 assert.deepEqual(s.project,before)
})

test('纵向空白选区支持零接点、单接点、指定间距与偶数路宽',async()=>{
 const s=blank()
 const auto=await plan(s,{connections:[],spacing:48,mainWidth:8,branchWidth:4,sidewalk:1})
 checked(auto,s)
 const [main,...branches]=auto.roads
 assert.equal(main.road.points[0].x,main.road.points.at(-1).x)
 const rows=branches.filter(b=>b.dependsOn.includes(main.id)).map(b=>b.road.points[0].z)
 assert.ok(rows.length>=3)
 for(let i=1;i<rows.length;i++)assert.equal(rows[i]-rows[i-1],48)
 assert.ok(auto.deadEnds.length>=2)
 const one=await plan(s,{connections:[s.connections[0]],spacing:0})
 checked(one,s)
 assert.deepEqual(one.roads[0].road.points[0],s.connections[0])
 const area={...s.area,minX:0,maxX:10,minZ:0,maxZ:10}
 failed(await plan(s,{area,connections:[]}),/完整路面/)
})

test('八个指定接点全部接入，已有线路上的接点不重铺，坏接点不能留下部分结果',async()=>{
 const s=blank(),connections=[...s.connections,p(0,20),p(-60,30),p(60,-50),p(70,0),p(-60,0),p(-20,-40)]
 const a=await plan(s,{connections,spacing:0})
 checked(a,s)
 assert.ok(a.roads.length>1&&a.roads.length<connections.length-1)
 assert.ok(a.roads.every(r=>r.role==='main'))
 assert.ok(a.joins.some(t=>key(t)===key(p(0,20))))
 const b=await plan(s,{connections:[...s.connections,p(-16,5,74)],spacing:0})
 failed(b,/高差/)
 assert.deepEqual(s.project.objects,[])
})

test('已有道路只吸附同标高车道，锁定和指定保留同样生效',async()=>{
 const s=flatSite()
 const west={...p(-99,1),roadId:'west'},east=s.connections[1]
 const snapped=await plan(s,{connections:[west,east],spacing:0})
 checked(snapped,s)
 assert.deepEqual(snapped.joins,s.connections)
 assert.ok(snapped.issues.some(i=>i.code==='ROAD_SNAPPED'))
 failed(await plan(s,{connections:[west,{...s.connections[0],roadId:'west'}]}),/重合/)
 failed(await plan(s,{connections:[{...west,y:65},east]}),/同标高/)
 failed(await plan(s,{connections:[{...west,z:4},east]}),/车道/)
 failed(await plan(s,{connections:[west,east],keepIds:['west']}),/锁定或需要保留/)
 s.project.objects.find(o=>o.id==='west').locked=true
 failed(await plan(s),/锁定或保留道路/)
})

test('路缘碰到单格禁建带也须绕行，窄选区不得截掉净空',async()=>{
 const s=blank(),post={...s.area,minX:5,maxX:5,minZ:-5,maxZ:5}
 const a=await plan(s,{noBuild:[post],spacing:0})
 checked(a,s)
 assert.ok(a.roads[0].detour)
 assert.equal(a.issues.find(i=>i.code==='ROAD_DETOUR').point.x,5)
 const b=await plan(s,{area:{...s.area,minY:64,maxY:67}})
 checked(b,s)
 assert.ok(b.roads.every(r=>!r.road.lamps))
 failed(await plan(s,{area:{...s.area,minY:64,maxY:66}}),/净空/)
 failed(await plan(s,{connections:[s.connections[0],p(0,110)]}),/路缘/)
})

test('高架桥净空按实际桥基计，不能穿过低梁或误接上层',async()=>{
 const s=blank()
 const deck=makeRoad('bridge',[p(-128,0,69),p(128,0,69)],{foundation:1,locked:true})
 s.project.objects.push(deck)
 const under=await plan(s,{spacing:0})
 checked(under,s)
 assert.deepEqual(under.joins,[])
 assert.deepEqual(under.roads[0].dependsOn,[])
 assert.equal(under.roads[0].road.lamps,false)
 deck.foundation=2
 failed(await plan(s,{spacing:0}),/锁定|净空/)
})

test('同高度横路有一个交叉口，差一格时必须避开整段道路',async()=>{
 for(const y of [63,64,65]){
  const s=blank()
  s.project.objects.push(makeRoad('cross',[p(-32,0,y),p(32,0,y)],{width:4}))
  const n=await plan(s,{spacing:0})
  checked(n,s)
  const [r]=n.roads
  if(y===64){
   assert.deepEqual(n.joins,[p(0,0)])
   assert.deepEqual(r.dependsOn,['cross'])
  }else{
   assert.match(r.detour,/标高/)
   assert.deepEqual(r.dependsOn,[])
   const occupied=new Set()
   generate(s.project.objects,(x,_y,z)=>occupied.add(x+','+z))
   generate([r.road],(x,_y,z)=>assert.equal(occupied.has(x+','+z),false))
  }
 }
})

test('间距小于完整路宽时增加间距并说明原因，平行街道不会重叠',async()=>{
 const s=blank()
 const n=await plan(s,{mainWidth:21,branchWidth:21,sidewalk:6,spacing:24})
 checked(n,s)
 assert.ok(n.issues.some(i=>i.code==='BRANCH_SPACING'&&i.message.includes('35')))
 const rows=n.roads.filter(b=>b.dependsOn.includes(n.roads[0].id)).map(b=>b.road.points[0].z)
 assert.ok(rows.length>=2)
 for(let i=1;i<rows.length;i++)assert.ok(rows[i]-rows[i-1]>=35)
})

test('坡道上下层隔离，支路遇陡坎收短，水塘和两类未知区块全宽避让',async()=>{
 const s=complexSite(),a=await plan(s)
 checked(a,s)
 assert.ok(a.roads[0].dependsOn.includes('ramp'))
 assert.ok(a.roads.every(r=>!r.dependsOn.includes('bridge')))
 assert.ok(a.joins.some(t=>key(t)==='0,67,0'))
 assert.ok(a.joins.every(t=>t.y<77))
 assert.ok(a.roads.some(r=>r.role==='branch'&&r.grade>0))
 assert.ok(a.deadEnds.length>0)
 assert.ok(a.issues.some(i=>i.code==='BRANCH_SHORTENED'&&i.point&&i.message.includes('陡坎')))
 failed(await plan(s,{maxSlope:32,spacing:0}),/纵坡/)
 failed(await plan(s,{connections:[s.connections[0],p(18,20,68)]}),/缺失|未知/)
})

test('河岸街区主路两侧均有相连的支路，提前收尾的原因与坐标可查',async()=>{
 const s=riverSite(),n=await plan(s)
 checked(n,s)
 const branches=n.roads.filter(r=>r.role==='branch')
 assert.ok(branches.length>=8)
 assert.ok(branches.some(r=>r.road.points.every(p=>p.z<0)))
 assert.ok(branches.some(r=>r.road.points.every(p=>p.z>0)))
 assert.ok(n.issues.some(i=>i.code==='BRANCH_SHORTENED'&&i.id&&i.point.z===s.greenbelt.maxZ))
 assert.ok(branches.every(r=>r.dependsOn.length))
 assert.ok(n.roads.every(r=>r.road.points.every(q=>q.z>s.greenbelt.maxZ)))
})

test('支路生成时取消或底图版本变化，拒绝返回已算好的主路',async()=>{
 const s=flatSite(),before=structuredClone(s.project),controller=new AbortController()
 await assert.rejects(plan(s,{},{
  signal:controller.signal,onProgress:(stage,done)=>{if(stage.includes('支路')&&done===1)controller.abort()}
 }),{name:'AbortError'})
 assert.deepEqual(s.project,before)
 const world=complexSite()
 await assert.rejects(plan(world,{},{
  onProgress:(stage,done)=>{if(stage.includes('支路')&&done===1)world.world.serial++}
 }),/存档发生变化/)
})
