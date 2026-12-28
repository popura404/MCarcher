import assert from 'node:assert/strict'
import test from 'node:test'
import {readFile} from 'node:fs/promises'
import {gunzipSync} from 'node:zlib'
import {bundle} from './bundle.mjs'
import {planningContext} from './fixtures/planning.mjs'
const {gradedRoad,gradedCells,buildGraph,checkRoutes,affectedEntrances,affectedEntrancesByRoad,accessRule,createGrid,fresh,makeBuilding,districtEntries,compileBoxes,design,previewNetwork,networkProject,parseProject}=bundle(`
 export * from './src/transport/graph'
 export {previewNetwork,networkProject} from './src/transport/plan'
 export * from './engine/graded.ts'
 export {fresh,design,parseProject} from './src/model'
 export {makeBuilding} from './engine/index.ts'
 export {createGrid} from './src/terrain/grid'
 export {districtEntries} from './src/district-audit'
 export {compileBoxes} from './src/structure'
`)
const a={minX:-256,maxX:256,minY:-64,maxY:319,minZ:-256,maxZ:256}
const p=(x,z,y=64)=>({x,y,z})
const street=(id,points,grade='L4',o={})=>gradedRoad(id,points,grade,{lamps:false,...o})
const project=(objects,extra={})=>({...fresh(),objects,...extra})
const route=(from,to,mode='vehicle',extra={})=>({id:'test',from,to,mode,...extra})
const testRoutes=(objects,routes,extra={})=>{
 const pr=project(objects,extra)
 return checkRoutes(pr,createGrid(pr,a),routes)
}
const wall=(id,x,y,z,X=x,Y=y,Z=z,state='minecraft:bricks')=>compileBoxes(id,p(0,0,0),'障碍',[[x,y,z,X,Y,Z,state]],{cells:0,writes:0,volume:0})

const key=({x,y,z})=>x+','+y+','+z
const coords=({x,y,z})=>({x,y,z})
function continuous(report){
 assert.ok(report.reachable,JSON.stringify(report.issues))
 assert.equal(report.length,report.path.length-1)
 for(let i=1;i<report.path.length;i++){
  const {x,y,z}=report.path[i],a=report.path[i-1]
  assert.equal(Math.abs(x-a.x)+Math.abs(z-a.z),1)
  assert.ok(Math.abs(y-a.y)<=1)
 }
}

test('R3 · 49 种有向等级接入逐格确认，禁接不得越级，匝道只能顺向，人行接驳不能通车',()=>{
 const expected=[
  'RRR----',
  'RJJJ--P',
  'RJJJJ-P',
  '-JJJJJP',
  '--JJJJP',
  '---JJJP',
  '-PPPPPP'
 ]
 const code={R:'ramp',J:'junction',P:'walk','-':'forbidden'}
 const grades=['L1','L2','L3','L4','L5','L6','L7']
 let pairs=0
 for(const [i,A] of grades.entries())for(const [j,B] of grades.entries()){
  const rule=expected[i][j],from=p(-36,0),to=p(0,36),k=A+'→'+B
  assert.equal(accessRule(A,B),code[rule],k)
  const x=street('a',[from,p(0,0)],A),z=street('b',[p(0,0),to],B)
  const roads=[x,z],before=structuredClone(roads)
  const g=buildGraph(roads),node=g.nodes.find(n=>n.roads.length>1)
  assert.equal(!!node,rule==='J'||rule==='P',k)
  assert.equal(g.issues.some(i=>i.code==='ACCESS_FORBIDDEN'),rule==='R'||rule==='-',k)
  const car=route(from,to,'vehicle',{fromRoad:'a',toRoad:'b'})
  const [rep]=testRoutes(roads,[car])
  if(rule==='J')continuous(rep)
  else assert.equal(rep.reachable,false,k)
  if(rule==='P'||rule==='-'&&A!=='L1'&&B!=='L1'){
   const cells=gradedCells(roads).filter(c=>['sidewalk','shared','path'].includes(c.kind))
   const a=cells.find(c=>c.x===-31&&c.z>=0),b=cells.find(c=>c.x<=0&&c.z===31)
   const [walk]=testRoutes(roads,[route(coords(a),coords(b),'walk',{fromRoad:'a',toRoad:'b'})])
   if(rule==='P')continuous(walk)
   else{
    assert.equal(walk.reachable,false,k+' 不可借路缘直接接入')
    assert.equal(walk.issues[0].code,'ACCESS_FORBIDDEN')
   }
  }
  if(rule==='R'){
   const a=p(-20,0),b=p(0,20)
   const connector=street('r',[a,b],'L3',{connector:'ramp',direction:'forward'})
   const withRamp=[street('a',[from,a],A),street('b',[b,to],B),connector]
   const [forward,reverse]=testRoutes(withRamp,[car,route(to,from)])
   continuous(forward)
   assert.deepEqual(forward.roads,['a','r','b'])
   assert.equal(reverse.reachable,false,k)
  }
  assert.deepEqual(roads,before)
  pairs++
 }
 assert.equal(pairs,49)
})

test('R3、R4 · 混行巷道与主干道非法相交，不能靠栅格归属抢占车道和隔离带穿过马路',()=>{
 const avenue=street('avenue',[p(-54,0),p(54,0)],'L2')
 const lane=street('lane',[p(0,-40),p(0,40)],'L6')
 const roads=[avenue,lane],crossings=[route(p(0,-28),p(0,28),'walk'),route(p(20,-10),p(20,10),'walk')]
 assert.ok(buildGraph(roads).issues.some(i=>i.code==='ACCESS_FORBIDDEN'))
 for(const result of testRoutes(roads,crossings)){
  assert.equal(result.reachable,false)
  assert.equal(result.issues[0].code,'ACCESS_FORBIDDEN')
 }
})

test('R3 · 丁字、十字、Y 形、斜交、五岔全部进出组合均可达，合并车道没有灯柱',()=>{
 const W=p(-44,0),E=p(44,0),S=p(0,44),N=p(0,-44),SE=p(34,34),NE=p(34,-34),NW=p(-34,-34),O=p(0,0)
 for(const [kind,lines,arms] of [
  ['T',[[W,E],[O,N]],[W,E,N]],
  ['cross',[[W,E],[N,S]],[W,E,N,S]],
  ['Y',[[W,O],[NE,O],[SE,O]],[W,NE,SE]],
  ['skew',[[W,E],[NW,SE]],[W,E,NW,SE]],
  ['multi',[[W,E],[N,S],[NE,O]],[W,E,N,S,NE]]
 ]){
  const roads=lines.map((line,i)=>street('arm'+i,line,'L4',{lamps:true,lampSpacing:5}))
  const g=buildGraph(roads),middle=g.nodes.filter(n=>n.roads.length>1)
  assert.equal(middle.length,1,kind)
  assert.equal(middle[0].kind,kind)
  assert.equal(middle[0].arms,arms.length)
  assert.deepEqual(coords(middle[0]),O)
  const cells=gradedCells(roads)
  assert.ok(cells.some(c=>c.lamp))
  assert.equal(cells.filter(c=>c.lamp&&(c.kind==='lane'||c.junction)).length,0)
  const lane=new Set(cells.filter(c=>c.kind==='lane').map(key))
  const routes=arms.flatMap(u=>arms.filter(v=>u!==v).map(v=>route(u,v)))
  const reports=testRoutes(roads,routes)
  for(const r of reports){
   continuous(r)
   for(const q of r.path)assert.ok(lane.has(key(q)),kind+' '+key(q))
  }
 }
})

test('R3 · 同一交点多条候选转向时不能靠路面归属变化绕过禁转，反向和直行不受影响',()=>{
 const W=p(-44,0),E=p(44,0),N=p(0,-44),S=p(0,44),O=p(0,0)
 const x=street('main',[W,E],'L4',{turns:[{at:O,to:'side',allow:false}]})
 const roads=[x,street('side',[N,S]),street('extra',[O,p(34,-34)])]
 const routes=[route(W,N),route(E,S),route(N,W),route(W,E),route(W,p(34,-34))]
 const reports=testRoutes(roads,routes)
 for(const r of reports.slice(0,2)){
  assert.equal(r.reachable,false)
  assert.equal(r.issues[0].code,'TURN_FORBIDDEN')
  assert.deepEqual(r.issues[0].point,O)
 }
 reports.slice(2).forEach(continuous)
 x.network.turns[0].allow=true
 testRoutes(roads,routes).forEach(continuous)
 const g=buildGraph([x])
 assert.ok(g.issues.some(i=>i.code==='TURN_TARGET'&&i.objectId==='side'))
})

test('R3 · 宽主路的转向复核区不能替代窄支路的实际路面，错误绑定不能绕过禁转',()=>{
 const main=street('main',[p(-48,0),p(48,0)],'L2',{turns:[{at:p(0,0),to:'branch',allow:false}]})
 const branch=street('branch',[p(0,-40),p(0,40)],'L4')
 const roads=[main,branch],goal=p(0,34),from=p(-7,2)
 const requests=[
  route(from,goal,'vehicle',{fromRoad:'main',toRoad:'branch'}),
  route(from,goal,'vehicle',{fromRoad:'branch',toRoad:'branch'}),
  route(goal,from,'vehicle',{fromRoad:'branch',toRoad:'branch'}),
  route(p(0,0),goal,'vehicle',{fromRoad:'branch',toRoad:'branch'})
 ]
 const reports=testRoutes(roads,requests)
 assert.deepEqual(reports.slice(0,3).map(r=>r.issues[0]?.code),['TURN_FORBIDDEN','WRONG_DECK','WRONG_DECK'])
 continuous(reports[3])
})

test('R2、R3 · 两种方向的四臂环岛，闭合且只有指定出口可以通行',()=>{
 const tips=[p(44,0),p(0,44),p(-44,0),p(0,-44)]
 const arms=tips.map((q,i)=>street('arm'+i,[p(q.x/2,q.z/2),q]))
 for(const direction of ['forward','reverse']){
  const ring=street('ring',[p(0,0),p(22,0)],'L4',{shape:'roundabout',direction})
  const roads=[ring,...arms],g=buildGraph(roads)
  assert.equal(g.nodes.filter(n=>n.kind==='roundabout'&&n.arms===3).length,4)
  assert.equal(g.edges.filter(e=>e.roadId==='ring'&&e.vehicles).length,4)
  assert.equal(g.issues.filter(i=>i.roadId==='ring').length,0)
  const requests=tips.flatMap(q=>tips.filter(v=>v!==q).map(v=>route(q,v)))
  const reports=testRoutes(roads,requests)
  for(let i=0;i<reports.length;i++){
   const r=reports[i],u=tips.indexOf(requests[i].from),v=tips.indexOf(requests[i].to)
   continuous(r)
   assert.deepEqual(r.roads,['arm'+u,'ring','arm'+v])
  }
  if(direction==='forward')assert.ok(reports[0].length<reports[2].length)
  else assert.ok(reports[2].length<reports[0].length)
  ring.network.turns=[{at:p(0,22),to:'arm1',allow:true}]
  const [allowed,forbidden]=testRoutes(roads,[route(tips[0],tips[1]),route(tips[0],tips[2])])
  continuous(allowed)
  assert.equal(forbidden.reachable,false)
  assert.equal(forbidden.issues[0].code,'TURN_FORBIDDEN')
  assert.deepEqual(forbidden.issues[0].point,p(-22,0))
  arms[0].network.turns=[{at:p(22,0),to:'ring',allow:true}]
  const [fromEntrance,noEntrance]=testRoutes(roads,[route(tips[0],tips[1]),route(tips[2],tips[1])])
  continuous(fromEntrance)
  assert.equal(noEntrance.reachable,false)
  assert.deepEqual(noEntrance.issues[0].point,p(-22,0))
  arms[0].network.turns=[]
 }
})

test('R2、R3 · 圆形、T 形、无回车场三种尽端和外部、预留标记；闭环不产生断头路',()=>{
 for(const end of ['end','circle','tee','external','reserve','open']){
  const r=street('tip',[p(-48,-4),p(0,-4)],'L5')
  r.network.ports[0].end='external'
  r.network.ports[1].end=end
  const g=buildGraph([r])
  assert.equal(g.nodes.find(n=>n.id===r.network.ports[1].id).kind,end)
  assert.equal(g.issues.filter(i=>i.code==='OPEN_END').length,end==='open'?1:0)
  const width=gradedCells([r]).filter(c=>c.x===0).length
  if(end==='circle'||end==='tee')assert.ok(width>7)
  else assert.equal(width,7)
 }
 for(const radius of [8,16,32,64]){
  const road=street('loop',[p(-32,-16),p(-32+radius,-16)],'L6',{shape:'circle'})
  const g=buildGraph([road])
  assert.deepEqual(g.issues,[])
  assert.equal(g.nodes.length,1)
  assert.equal(g.nodes[0].kind,'loop')
  assert.equal(g.nodes[0].arms,2)
  assert.equal(g.edges.length,2)
  assert.ok(g.edges.every(e=>e.from===e.to))
  const [r]=testRoutes([road],[route(p(-32+radius,-16),p(-32-radius,-16))])
  continuous(r)
 }
})

test('R6 · Y67 与 Y77 分开，1∶6 的 60 格单向匝道只允许顺向，短一格指出缺口',()=>{
 const W=p(-86,0,67),E=p(86,0,67),N=p(0,-75,77),S=p(0,75,77)
 const low=street('low',[W,E]),high=street('high',[N,S],'L4',{layer:1,spans:[{from:0,to:150,kind:'viaduct'}]})
 const requests=[route(W,E),route(N,S),route(W,N),route(N,W),route(E,S),route(S,W)]
 const before=buildGraph([low,high])
 assert.ok(before.nodes.every(n=>n.roads.length===1))
 const base=testRoutes([low,high],requests,{ground:67})
 assert.deepEqual(base.map(r=>r.reachable),[true,true,false,false,false,false])
 const link=(run,direction='forward')=>{
  const m=run+8
  const r=street('ramp',[p(-m,0,67),p(-m,16,67),p(-8,16,77),p(0,16,77)],'L4',
   {connector:'ramp',direction,maxSlope:1/6,spans:[{from:0,to:run+24,kind:'ramp'}]})
  r.network.ports[1].layer=1
  return r
 }
 const roads=[low,high,link(60)],g=buildGraph(roads)
 assert.deepEqual(g.nodes.filter(n=>n.roads.length===2).map(n=>n.layer),[0,1])
 assert.equal(g.edges.filter(e=>e.roadId==='ramp'&&e.vehicles).length,1)
 const result=testRoutes(roads,requests,{ground:67})
 assert.deepEqual(result.map(r=>r.reachable),[true,true,true,false,true,false])
 for(const r of result.filter(r=>r.reachable))continuous(r)
 assert.deepEqual(result[2].roads,['low','ramp','high'])
 const landing=p(0,16,77)
 testRoutes(roads,[route(W,landing,'vehicle',{toRoad:'ramp'}),route(landing,S,'vehicle',{fromRoad:'ramp'})],
  {ground:67}).forEach(continuous)
 const reverse=testRoutes([low,high,link(60,'reverse')],requests,{ground:67})
 assert.deepEqual(reverse.map(r=>r.reachable),[true,true,false,true,false,true])
 for(const run of [59,51,36]){
  const bad=[low,high,link(run)],graph=buildGraph(bad)
  const issue=graph.issues.find(i=>i.code==='RAMP_SLOPE')
  assert.equal(issue.shortfall,60-run)
  assert.match(issue.message,/至少需要 60 格/)
  assert.deepEqual(issue.point,p(-8,16,77))
  assert.equal(graph.edges.filter(e=>e.roadId==='ramp').length,0)
  assert.equal(testRoutes(bad,[requests[2]],{ground:67})[0].reachable,false)
 }
})

test('R4 · 住宅经 2 格 L7、唯一过街点到公园，双向逐格核实支撑和两格净空，阻断后精确指出障碍',async()=>{
 const b=makeBuilding('home',-8,64,-48,{style:'residential',width:17,depth:17})
 const d=districtEntries(b)[0].door,door=p(d.x,d.z),x=d.x
 const main=street('main',[p(-40,0),p(40,0)],'L2',{crossings:[{id:'x',...p(x,0),width:2}],lamps:true})
 const home=street('walk',[p(x,-30),p(x,-10)],'L7')
 const park=street('park',[p(x,10),p(x,37)],'L7')
 const target=p(x,33),walk=route(door,target,'walk',{building:'home'}),back=route(target,door,'walk',{building:'home'})
 const roads=[home,main,park],objects=[b,...roads]
 const g=buildGraph(roads)
 assert.equal(g.nodes.filter(n=>n.kind==='sidewalk').length,2)
 assert.ok(g.nodes.some(n=>n.kind==='crossing'&&n.id==='x'))
 assert.equal(g.edges.filter(e=>e.roadId==='main'&&e.pedestrians&&!e.vehicles).length,4)
 assert.equal(g.issues.filter(i=>i.code==='OPEN_END'&&Math.abs(i.point.z)===10).length,0)
 const reports=testRoutes(objects,[walk,back])
 const cells=new Map(gradedCells(roads).map(c=>[key(c),c]))
 const blocks=new Map()
 design(objects,(x,y,z,state)=>blocks.set(key({x,y,z}),state))
 assert.equal([...cells.values()].filter(c=>c.roadId==='walk'&&c.z===-23).length,2)
 for(const r of reports){
  continuous(r)
  assert.equal(r.length,65)
  assert.deepEqual(r.roads,r===reports[0]?['walk','main','park']:['park','main','walk'])
  assert.equal(r.path.filter(q=>q.z===0).length,1)
  for(const q of r.path){
   const c=cells.get(key(q))
   if(q.z===door.z){
    for(let dy=1;dy<=2;dy++)assert.match(blocks.get(key({...q,y:q.y+dy})),/^minecraft:oak_door/)
    continue
   }
   if(q.z===door.z+1)continue
   assert.ok(c.crossing||['sidewalk','path'].includes(c.kind))
   assert.notEqual(blocks.get(key(q)),'minecraft:air')
   for(let dy=1;dy<=2;dy++)assert.equal(blocks.get(key({...q,y:q.y+dy})),'minecraft:air')
  }
 }
 for(const y of [65,66]){
  const obstruction=wall('barrier',x-1,y,0,x,y,0)
  for(const r of testRoutes([...objects,obstruction],[walk,back])){
   assert.equal(r.reachable,false)
   const issue=r.issues[0]
   assert.equal(issue.code,'CLEARANCE')
   assert.ok([x-1,x].includes(issue.point.x))
   assert.equal(issue.point.y,y)
   assert.equal(issue.point.z,0)
  }
 }
 const pr=project(objects),site=createGrid(pr,a)
 assert.deepEqual(affectedEntrances(pr,site,['walk']),['home'])
 assert.deepEqual(affectedEntrances(pr,site,['park'],[walk]),['home'])
 assert.deepEqual(affectedEntrances(pr,site,['park']),[])
 const affected=affectedEntrancesByRoad(pr,site,['walk','main','park','unrelated'],[walk,back])
 assert.deepEqual(Object.fromEntries(affected),{walk:['home'],main:['home'],park:['home']})
 assert.deepEqual(Object.fromEntries(affectedEntrancesByRoad(pr,site,['walk','main','park'])),{walk:['home']})
 const removal=await previewNetwork(planningContext({project:pr}),{
  area:{minX:-64,maxX:63,minY:60,maxY:90,minZ:-64,maxZ:63},routes:[{...walk,required:false}],remove:['main']
 })
 assert.equal(removal.ready,true)
 assert.deepEqual(removal.changes[0].buildings,[])
 assert.deepEqual(removal.changes[0].entrances,['home'],'远处的过街道路拆除也须列出受影响入口')
 assert.equal(removal.routes[0].reachable,false)
 assert.equal(removal.routes[0].issues[0].code,'ROAD_DISCONNECTED')
 const under=street('underpass',[p(0,-14,60),p(0,14,60)],'L7')
 main.network.crossings=[]
 assert.equal(buildGraph(roads).edges.filter(e=>e.roadId==='main'&&e.pedestrians&&!e.vehicles).length,0)
 const below=testRoutes([...objects,under],[walk,back,route(p(1,-9),p(1,9),'walk')])
 assert.ok(below.every(r=>!r.reachable),'不可绕到没有过街点的端头或桥下借道')
})

test('R4 · 快速路入口、错误层、已遮挡主门、整幅悬空及缺区块不得报可达',()=>{
 const b=makeBuilding('home',-8,64,-34,{style:'residential',width:17,depth:17})
 const door=p(0,-18),express=street('express',[p(-60,0),p(60,0)],'L1')
 const request=route(door,p(15,0),'walk',{building:'home'})
 const [bad]=testRoutes([b,express],[request])
 assert.equal(bad.issues[0].code,'EXPRESS_ENTRY')
 assert.equal(bad.issues[0].objectId,b.id)
 const walk=street('path',[p(0,-15),p(0,35)],'L7')
 const target=route(door,p(0,30),'walk',{building:'home'})
 const [blocked]=testRoutes([b,walk,wall('broken',0,66,-18)],[target])
 assert.equal(blocked.issues[0].code,'ENTRY_BLOCKED')
 assert.deepEqual(blocked.issues[0].point,p(0,-18,66))
 const [wrong]=testRoutes([b,walk],[{...target,to:p(0,30,65),toRoad:'path'}])
 assert.equal(wrong.reachable,false)
 const pr=project([b,walk]),site=createGrid(pr,a)
 for(const [state,why] of [['minecraft:air','NO_SUPPORT'],[undefined,'UNKNOWN_CHUNK']]){
  const sample={...site,block:(x,y,z)=>z===0&&y===63?state:site.block(x,y,z)}
  const [fail]=checkRoutes(pr,sample,[target])
  assert.equal(fail.reachable,false)
  assert.equal(fail.issues[0].code,why)
  assert.equal(fail.issues[0].point.z,0)
  assert.equal(fail.issues[0].point.y,63)
 }
})

test('R7 · 货运仅沿装卸口接入允许的车道，住宅、临街快速路和货运禁行均拒绝',()=>{
 const b=makeBuilding('warehouse',-15,64,-29,{style:'warehouse',width:31,depth:17})
 const door=coords(districtEntries(b)[0].door);door.y--
 const request=route(door,p(28,0),'freight',{building:b.id})
 for(const grade of ['L3','L4','L5']){
  const road=street('freight',[p(-40,0),p(40,0)],grade)
  const [car,back]=testRoutes([b,road],[request,{...request,from:request.to,to:request.from}])
  continuous(car);continuous(back)
  assert.deepEqual(car.roads,['freight'])
  road.network.freight=false
  assert.equal(testRoutes([b,road],[request])[0].reachable,false)
 }
 for(const grade of ['L1','L2','L6','L7']){
  const road=street('not-loading',[p(-40,0),p(40,0)],grade)
  assert.equal(testRoutes([b,road],[request])[0].reachable,false)
 }
 const [bad]=testRoutes([{...b,style:'residential'},street('main',[p(-40,0),p(40,0)])],[request])
 assert.equal(bad.issues[0].code,'FREIGHT_GATE')
})

test('R1、R7 · v0.6 沿河工业区的 19 个装卸口与跨界旧路在改级前后均有通路',async()=>{
 const url=new URL('../docs/examples/v0.6-river.mcs',import.meta.url)
 const bytes=await readFile(url),pr=parseProject(gunzipSync(bytes).toString('utf8'))
 const roads=pr.objects.filter(o=>o.kind==='road')
 assert.equal(roads.length,15)
 assert.ok(roads.every(r=>!r.network))
 const main=roads.find(r=>r.points[0].x===-212&&r.points.at(-1).x===211)
 assert.ok(main)
 const area={...a,minX:-224,maxX:223,minZ:-144,maxZ:143}
 const warehouses=pr.objects.filter(o=>o.kind==='building'&&o.style==='warehouse')
 assert.equal(warehouses.length,19)
 const routes=warehouses.map(b=>{
  const q=districtEntries(b)[0].door
  return route(p(q.x,q.z,q.y-1),p(-220,0),'freight',{id:b.id,building:b.id,toRoad:'west'})
 })
 routes.push(route(p(-220,0),p(220,0),'vehicle',{id:'out',fromRoad:'west',toRoad:'east'}))
 const check=reports=>{
  assert.equal(reports.length,routes.length)
  for(const r of reports)continuous(r)
  assert.deepEqual(reports.at(-1).roads,['west',main.id,'east'])
 }
 check(checkRoutes(pr,createGrid(pr,area),routes))
 const candidate=await previewNetwork(planningContext({project:pr}),{
  area,routes,roads:[{id:main.id,grade:'L4',replace:true}]
 })
 assert.equal(candidate.ready,true,JSON.stringify(candidate.issues))
 check(candidate.routes)
 const next=networkProject(pr,candidate)
 assert.ok(next.objects.find(r=>r.id===main.id).network.grade==='L4')
 for(const o of pr.objects)if(o!==main)assert.equal(next.objects.find(n=>n.id===o.id),o)
 assert.ok(!main.network)
 assert.deepEqual(await readFile(url),bytes)
})

test('R3、R6 · 内部起终点、坡度允许边界、同坐标不同层及世界尺度稀疏交点',()=>{
 const r=street('single',[p(-60,-5),p(60,-5)],'L4',{direction:'reverse'})
 const [wrong,ok]=testRoutes([r],[route(p(-10,-5),p(20,-5)),route(p(20,-5),p(-10,-5))])
 continuous(ok);assert.equal(wrong.reachable,false)
 const far=street('far',[p(-29000000,0),p(29000000,0)])
 for(const [layer,y] of [[0,65],[1,64],[0,64]]){
  const n=street('up',[p(1,-25000000,y),p(1,25000000,y)],'L4',{layer})
  const g=buildGraph([far,n])
  assert.equal(g.nodes.filter(x=>x.roads.length===2).length,layer===0&&y===64?1:0)
  assert.deepEqual(JSON.parse(JSON.stringify(g)),g)
 }
 const slope=street('incline',[p(0,0,67),p(36,48,77)],'L4',{connector:'ramp',direction:'forward',maxSlope:1/6})
 assert.equal(buildGraph([slope]).issues.filter(i=>i.level==='error').length,0)
 const tooShort=street('short',[p(0,0,67),p(0,59,77)],'L4',{connector:'ramp',maxSlope:1/6})
 assert.equal(buildGraph([tooShort]).issues.find(i=>i.code==='RAMP_SLOPE').shortfall,1)
})

test('R2、R6 · 半格升坡按实际路面取整，倒序采样和交换道路顺序不改变同高接入',()=>{
 for(const [run,rise,x,h] of [[66,11,45,72],[78,13,45,72],[88,11,60,72]]){
  const points=[p(0,0),p(run,0,64+rise)]
  for(const line of [points,[...points].reverse()]){
   const incline=street('incline',line,'L4',{maxSlope:1/6})
   const cell=gradedCells([incline],{minX:x,maxX:x,minZ:0,maxZ:0})[0]
   assert.equal(cell.y,h)
   for(const y of [h-1,h,h+1]){
    const arm=street('arm',[p(x,0,y),p(x,25,y)])
    for(const pair of [[incline,arm],[arm,incline]]){
     const junction=buildGraph(pair).nodes.find(n=>n.roads.length===2)
     assert.equal(junction?.y,y===h?h:undefined)
    }
   }
  }
 }
})

test('R4 · 从人行道点取过街点时，接点图、步道链接和铺装使用同一里程',()=>{
 const main=street('main',[p(-40,0),p(40,0)],'L2',{crossings:[{id:'cross',...p(5,9),width:2}]})
 const north=street('north',[p(5,-30),p(5,-10)],'L7')
 const south=street('south',[p(5,10),p(5,30)],'L7')
 const roads=[main,north,south]
 const graph=buildGraph(roads),node=graph.nodes.find(n=>n.id==='cross')
 assert.ok(node)
 assert.deepEqual(coords(node),p(5,0))
 assert.equal(node.kind,'crossing')
 assert.equal(graph.edges.filter(e=>e.roadId==='main'&&e.pedestrians&&!e.vehicles&&
  (e.from===node.id||e.to===node.id)).length,4)
 const [journey]=testRoutes(roads,[route(p(5,-28),p(5,28),'walk')])
 continuous(journey)
 assert.ok(journey.path.some(q=>key(q)===key(node)))
})

test('R3、R6 · 同一路口区内的两格路线仍须遵守单行方向，曲线的中间高点单独核算坡长',()=>{
 const main=street('main',[p(-40,0),p(40,0)],'L4',{direction:'forward'})
 const arm=street('arm',[p(0,-40),p(0,40)])
 const requests=[route(p(1,0),p(-1,0),'vehicle',{fromRoad:'main',toRoad:'main'}),
  route(p(-1,0),p(1,0),'vehicle',{fromRoad:'main',toRoad:'main'}),
  route(p(1,0),p(0,20),'vehicle',{fromRoad:'main',toRoad:'arm'}),
  route(p(-1,0),p(0,20),'vehicle',{fromRoad:'main',toRoad:'arm'})]
 const r=testRoutes([main,arm],requests)
 assert.deepEqual(r.map(q=>q.reachable),[false,true,false,true])
 assert.equal(r[0].issues[0].code,'ROAD_DIRECTION')
 const hill=street('curve',[p(-45,0),p(0,4,78),p(45,0)],'L3',{shape:'smooth',maxSlope:1/6})
 assert.ok(buildGraph([hill]).issues.some(i=>i.code==='ROAD_SLOPE'&&i.point.y===78&&i.shortfall>0))
})

test('R4、R6 · 局部巡检不得绕出选区，桥面可在最高一层并向外探查净空',async()=>{
 const bridge=street('bridge',[p(-44,0),p(-5,0,69),p(5,0,69),p(44,0)],'L4',
  {spans:[{kind:'viaduct',from:0,to:88}],maxSlope:1/6})
 const roads=[street('upper',[p(-40,-6),p(40,-6)]),street('lower',[p(-40,6),p(40,6)]),
  street('outside',[p(35,-6),p(35,6)])]
 const review=(objects,range,routes)=>previewNetwork(planningContext({project:project(objects)}),{
  area:{minX:-64,maxX:63,minY:64,maxY:69,minZ:-32,maxZ:31,...range},routes
 })
 const across=[route(p(-44,0),p(44,0)),route(p(-44,4),p(44,4),'walk',{id:'walk'})]
 const partial=await review([bridge],{maxY:67},across)
 for(const r of partial.routes){
  assert.equal(r.reachable,false)
  assert.equal(r.issues[0].code,'ROUTE_BOUNDS')
  assert.equal(r.issues[0].point.y,68)
 }
 assert.equal(partial.routes.length,2)
 const whole=await review([bridge],{},across)
 assert.equal(whole.routes.length,2)
 for(const r of whole.routes)continuous(r)
 const obstacle=wall('overhead',0,71,-4,0,71,4)
 const blocked=await review([bridge,obstacle],{},across)
 assert.deepEqual(blocked.routes.map(r=>r.issues[0].code),['CLEARANCE','CLEARANCE'])
 const turn=[route(p(-37,-6),p(-37,6))]
 assert.equal((await review(roads,{maxX:14},turn)).routes[0].issues[0].code,'ROUTE_BOUNDS')
 continuous((await review(roads,{},turn)).routes[0])
})

test('R6 · 匝道默认端口可接入同高的唯一上层，显式错层和重叠的多个上层不得猜测',()=>{
 const low=street('low',[p(-40,-40,67),p(-40,40,67)])
 const high=street('upper',[p(40,-40,77),p(40,40,77)],'L4',{layer:1})
 const link=street('link',[p(-40,0,67),p(40,0,77)],'L5',{connector:'ramp',direction:'forward',maxSlope:1/6})
 const joined=roads=>buildGraph(roads).nodes.find(n=>n.roads.includes('upper')&&n.roads.includes('link'))
 assert.equal(joined([low,high,link]).layer,1)
 assert.equal(link.network.ports[1].layer,0)
 link.network.ports[1].layer=2
 assert.equal(joined([low,high,link]),undefined)
 link.network.ports[1].layer=0
 const extra=street('extra',[p(40,-40,77),p(40,40,77)],'L4',{layer:2})
 assert.equal(joined([low,high,extra,link]),undefined)
})

test('R4 · 斜向人行道和单格人行道嵌灯仍有双向步行净空',()=>{
 for(const [grade,points] of [['L4',[p(-52,-52),p(52,52)]],['L5',[p(-52,0),p(52,0)]]]){
  const road=street('road',points,grade,{lamps:true,lampSpacing:5})
  const cells=gradedCells([road])
  const requests=[]
  for(const side of [-1,1]){
   const lights=cells.filter(c=>c.kind==='sidewalk'&&c.lateral*side>0&&c.insetLight).sort((a,b)=>a.along-b.along)
   assert.ok(lights.length>12)
   assert.ok(lights.every(c=>!c.lamp&&c.state==='minecraft:sea_lantern'))
   const a=coords(lights[0]),b=coords(lights.at(-1))
   requests.push(route(a,b,'walk'),route(b,a,'walk'))
  }
  const reports=testRoutes([road],requests,{ground:64})
  for(const report of reports){
   continuous(report)
   assert.ok(report.length>=90)
  }
 }
})
