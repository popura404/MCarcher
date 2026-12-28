import {test} from 'node:test'
import assert from 'node:assert/strict'
import {bundle} from './bundle.mjs'
import {planningContext} from './fixtures/planning.mjs'
const {fresh,initialView,design,serialize,parseProject,makeRoad,makeBuilding,previewNetwork,networkProject,
 archiveDelta,archiveSnapshot,requiresNewFile,listStyles,previewStyle,styleProject,request,
 reviewRoadBatches,gradedRoad,nearestJoin,planFrontage,removeGroup}=bundle(`
  export * from './src/model'
  export * from './src/transport/plan'
  export * from './src/archive'
  export * from './src/styles/preview'
  export {requiresNewFile} from './src/assembly-data'
  export {listStyles} from './src/styles/presets'
  export {nearestJoin} from './src/network'
  export {makeRoad,makeBuilding} from './engine/index.ts'
  export {planFrontage} from './src/frontage'
  export {reviewRoadBatches} from './src/transport/stage'
  export {gradedRoad} from './engine/graded'
  export {removeGroup} from './src/assembly'
`)
const area={minX:-160,maxX:159,minZ:-80,maxZ:159,minY:32,maxY:150}
const q=(x,z,y=64)=>({x,y,z})
const connections=[q(-130,0),q(130,0)]
const all=Object.fromEntries(Array.from({length:7},(_,i)=>['L'+(i+1),{}]))
const route=(id,grade,z=0)=>({id,grade,controls:[q(-62,z),q(34,z)],ends:['external','end']})
const ctx=project=>planningContext({project})
const trial=(project,changes,options)=>previewNetwork(ctx(project),{area,...changes},options)
function accept(p,c){
 assert.ok(c.ready,JSON.stringify(c.issues))
 return networkProject(p,structuredClone(c))
}
function generated(p){
 const map=new Map()
 design(p.objects,(x,y,z,state)=>map.set([x,y,z].join(),state))
 return map
}

test('R1 · 旧路保持原样，批量预览后首次升 v4，增量与全量工程和路口 ID 一致',async()=>{
 const p=fresh()
 for(const z of [5,48])p.objects.push(makeRoad('old-'+z,[q(-120,z),q(48,z)],{width:7,sidewalk:2,lampSpacing:19,lamps:true}))
 const raw=serialize(p,initialView()),reopened=parseProject(raw)
 assert.equal(reopened.format,'mc-map-studio-1')
 assert.deepEqual(generated(reopened),generated(p))
 const c=await trial(p,{roads:p.objects.map(o=>({id:o.id,grade:'L3',replace:true}))})
 assert.equal(serialize(p,initialView()),raw)
 assert.deepEqual(c.changes.map(({from,to,before,after})=>[from,to,before,after]),Array(2).fill(['未分级','L3',11,15]))
 const next=accept(p,c),save=serialize(next,initialView())
 const full=parseProject(save),delta=archiveSnapshot(p,structuredClone(archiveDelta(p,next)))
 assert.equal(full.format,'mc-map-studio-4')
 assert.equal(serialize(delta,initialView()),save)
 for(const format of ['mc-map-studio-1','mc-map-studio-2','mc-map-studio-3'])assert.ok(requiresNewFile(format,full.format))
 assert.ok(!requiresNewFile(full.format,full.format))
 assert.equal(full.objects[0].lampSpacing,19)
 assert.deepEqual(full.objects[1].network.ports,next.objects[1].network.ports)
 assert.deepEqual(generated(full),generated(next))
 assert.throws(()=>parseProject(save.replace('mc-map-studio-4','mc-map-studio-3')),/分级道路/)
 const bad=JSON.parse(save)
 bad.objects[0].points[0].x++
 assert.throws(()=>parseProject(JSON.stringify(bad)),/采样/)
 const fork=structuredClone(c)
 fork.roads[0].network.ports[0].id='other'
 assert.throws(()=>networkProject(p,fork),/变化/)
 assert.throws(()=>networkProject({...p,ground:65},c),/变化/)
})

test('R1 · 分段断面、覆盖材质、灯距、节点及结构在风格切换后保持原样',async()=>{
 const p=fresh(),[one,two]=listStyles(p),ref=({id,revision})=>({id,revision})
 const road={...route('main','L4'),options:{lampSpacing:17,style:ref(one),
  spans:[{from:28,to:76,kind:'ground',lampSpacing:11,material:'minecraft:red_concrete',
   section:[{kind:'sidewalk',width:2},{kind:'lane',width:7},{kind:'sidewalk',width:2}]}]}}
 const next=accept(p,await trial(p,{roads:[road]})),r=next.objects[0]
 const plan=await previewStyle(ctx(next),{target:{id:r.id},ref:ref(two)})
 assert.ok(plan.ready,JSON.stringify(plan.issues))
 const after=styleProject(next,plan).objects[0]
 assert.deepEqual(after.network,{...r.network,style:ref(two)})
 assert.equal(after.lampSpacing,17)
 assert.equal(after.width+after.sidewalk*2,11)
 assert.equal(after.material,two.road.material)
 assert.equal(after.network.spans[0].material,road.options.spans[0].material)
 const c=await trial(next,{roads:[{id:'main',replace:true,grade:'L4',reset:true}]})
 const reset=accept(next,c).objects[0]
 assert.equal(reset.lampSpacing,14)
 assert.equal(reset.network.spans[0].section,undefined)
 assert.deepEqual(reset.network.ports,r.network.ports)
})

test('R6 · 两层路只吸附同 Y 接点，各自 ID 独立，禁快速路沿街和直接删除',async()=>{
 const low=gradedRoad('low',[q(0,-32,67),q(0,0,67),q(0,32,67)],'L4')
 const high=gradedRoad('high',[q(-40,0,77),q(0,0,77),q(40,0,77)],'L1',{layer:1})
 for(const r of [low,high]){
  assert.equal(nearestJoin([low,high],r.points[1],2).road,r.id)
 }
 assert.equal(nearestJoin([low,high],q(0,0,71),3),undefined)
 const p={...fresh(),objects:[low,high]}
 assert.throws(()=>planFrontage(high,{},p),/沿线/)
 assert.throws(()=>removeGroup(p,high),/删路/)
 const reopened=parseProject(serialize(p,initialView()))
 const c=await trial(reopened,{routes:[{id:'between',from:q(0,16,67),to:q(30,0,77),mode:'vehicle',required:false}]})
 assert.equal(c.routes[0].reachable,false)
 assert.equal(c.graph.edges.length,4)
 assert.ok(c.graph.nodes.every(j=>j.roads.length===1))
})

test('R7 · 从快速路经匝道和分级道路到真实仓库门，住宅步行到公园，禁止反向匝道',async()=>{
 const p=fresh()
 p.objects.push(makeBuilding('factory',18,64,120,{style:'warehouse',rotation:180,width:25,depth:17,floors:2}),
  {...makeBuilding('home',-59,64,100,{style:'residential',rotation:180,width:21,depth:13,floors:3}),locked:true})
 const [one]=listStyles(p)
 const targets=[{...q(30,118),kind:'freight',building:'factory'},{...q(-48,90),kind:'home',building:'home'},{...q(94,122),kind:'park'},{...q(0,102),kind:'village'}]
 const auto={connections,grades:{...all,L3:{style:{id:one.id,revision:one.revision}}},targets,seed:1997,rampDirection:'forward'}
 const c=await trial(p,{auto})
 const next=accept(p,c)
 assert.equal(next.objects[1],p.objects[1])
 assert.deepEqual(new Set(c.roads.map(o=>o.network.grade)),new Set(Object.keys(all)))
 assert.ok(c.roads.filter(o=>o.network.grade==='L3').every(o=>o.material===one.road.material))
 assert.ok(c.routes.every(r=>r.reachable&&r.path.length>1))
 const gate=c.routes.find(r=>r.id==='gate-0')
 const byId=id=>c.roads.find(o=>o.id===id)
 assert.deepEqual(gate.roads.map(id=>byId(id).network.grade),['L1','L3','L2','L3','L4','L5'])
 assert.equal(byId(gate.roads[1]).network.connector,'ramp')
 const path=c.routes.find(r=>r.id==='walk-1').path
 assert.deepEqual(path.at(-1),q(94,122))
 const copy=parseProject(serialize(next,initialView()))
 const reverse=await trial(copy,{routes:[{id:'wrong',from:gate.path.at(-1),building:'factory',to:connections[0],mode:'freight',required:false}]})
 assert.equal(reverse.routes[0].reachable,false)
 assert.ok(reverse.routes[0].issues.length)
 const other=await trial(p,{auto},{onProgress(){}})
 assert.deepEqual(c.graph,other.graph)
 assert.deepEqual(c.roads,other.roads)
 assert.deepEqual(c.routes,other.routes)
})

test('绕行避开保护区，无法布线时保留四项原因，已锁定对象零改动',async()=>{
 const p=fresh(),auto={connections,grades:{L4:{}}}
 const zone={...area,minX:-20,maxX:10,minZ:-12,maxZ:15,id:'old',name:'老街'}
 p.zones=[zone]
 const c=await trial(p,{auto}),next=accept(p,c)
 assert.equal(c.alternatives.find(v=>v.chosen).strategy,'detour')
 assert.ok(c.roads[0].points.length>2)
 for(const k of generated(next).keys()){
  const [x,,z]=k.split(',').map(Number)
  if(x>=zone.minX&&x<=zone.maxX)assert.ok(z<zone.minZ||z>zone.maxZ)
 }
 p.zones=[{...area,id:'none',name:'全域'}]
 const blocked=await trial(p,{auto})
 assert.ok(!blocked.ready)
 assert.equal(blocked.alternatives.length,4)
 assert.ok(blocked.alternatives.every(v=>!v.feasible&&v.reason))
 assert.throws(()=>networkProject(p,blocked),/试算/)
 const locked={...next,objects:next.objects.map(o=>({...o,locked:true}))}
 assert.ok(!(await trial(locked,{remove:[locked.objects[0].id]})).ready)
})

for(const strategy of ['bridge','tunnel'])test('R5 · 自动比较并落地 '+strategy+'，只在两端落桥台或开洞口',async()=>{
 const p=fresh()
 const water=strategy==='bridge'
 const width=320,depth=240,heights=new Uint16Array(width*depth)
 for(let i=0;i<heights.length;i++){
  const x=i%width-160,size=water?16:32
  const y=x>=-size&&x<size?(water?55:80):64
  heights[i]=Math.round((y-55)*65535/25)
 }
 p.objects=[{kind:'terrain',id:'h',x:-160,y:64,z:-80,name:'高程',width,depth,min:55,max:80,
  heights,invert:false,water,sea:61,material:'minecraft:grass_block'}]
 const c=await trial(p,{auto:{connections,grades:{L4:{}},keepWater:true}})
 accept(p,c)
 assert.equal(c.alternatives.find(a=>a.chosen).strategy,strategy)
 const work=c.roads[0].network.works
 if(water){
  assert.ok(work.some(w=>w.role==='abutment'&&w.x<-15))
  assert.ok(work.some(w=>w.role==='abutment'&&w.x>15))
  assert.ok(!work.some(w=>w.x>=-16&&w.x<=15&&w.lo<=61))
 }else for(const role of ['portal','roof','drain','light','lining'])assert.ok(work.some(w=>w.role===role),role)
})

test('路网容量、取消、越界及伪造工程列均在发布前拒绝',async()=>{
 const p=fresh()
 const limit={...area,minX:-513,maxX:510,minZ:-193,maxZ:190}
 assert.doesNotThrow(()=>request({area:limit}))
 for(const a of [{...limit,maxX:511},{...limit,maxZ:191},{...limit,minY:-2049}]){
  assert.throws(()=>request({area:a}),/范围/)
 }
 const connections=Array.from({length:8},(_,i)=>q(-100+i*10,0))
 const auto={connections,grades:all}
 assert.doesNotThrow(()=>request({area,auto}))
 assert.throws(()=>request({area,auto:{...auto,connections:[...connections,q(121,0)]}}),/8/)
 await assert.rejects(trial(p,{roads:[{...route('a','L7'),options:{works:[{x:0,z:0,lo:-40,hi:120}]}}]}),/未知字段/)
 const many=Array.from({length:35},(_,i)=>gradedRoad('p'+i,[q(-44,i*4),q(48,i*4)],'L7'))
 const groups=reviewRoadBatches(p,area,many,[])
 assert.deepEqual(groups.map(b=>b.ids.length),[32,3])
 assert.throws(()=>reviewRoadBatches(p,area,many,[],{singleBatch:true}),/单批/)
 const stop=new AbortController()
 await assert.rejects(trial(p,{auto:{connections:connections.slice(0,2),grades:all}},
  {signal:stop.signal,onProgress(){stop.abort()}}),e=>e.name==='AbortError')
 assert.deepEqual(p.objects,[])
})

test('partial road inspections do not design out-of-area spans. Editing, lock and exclusion checks remain strict',async()=>{
 const p=fresh(),road=route('old-grade','L4')
 const old=accept(p,await trial(p,{roads:[road]}))
 const small={...area,minX:-15,maxX:15}
 const part=await trial(old,{area:small})
 assert.ok(part.issues.some(i=>i.code==='PARTIAL_ROAD'))
 assert.ok(part.issues.every(i=>i.level==='warning'))
 assert.equal(part.profile.length,0)
 assert.equal(part.ready,false)
 const whole=await trial(old,{})
 assert.ok(whole.profile.length>=96)
 assert.ok(whole.issues.every(i=>i.level==='warning'))
 assert.ok(!(await trial(old,{area:small,roads:[{id:road.id,replace:true,grade:'L5'}]})).ready)
 const locked=await trial(old,{keepIds:[road.id],remove:[road.id]})
 assert.ok(!locked.ready);assert.match(locked.issues[0].message,/锁/)
 const noBuild=[{...area,minX:-4,maxX:4,minZ:-5,maxZ:5}]
 const forbidden=await trial(p,{roads:[road],noBuild})
 assert.ok(!forbidden.ready)
 assert.ok(forbidden.issues.some(i=>i.message.includes('禁建区')||i.message.includes('保护')))
 const changed=accept(old,await trial(old,{keepIds:[road.id],roads:[route('further','L4',46)]}))
 assert.deepEqual(changed.objects[0],old.objects[0])
 assert.equal(changed.zones.length,0)
})

test('R1 · 按道路等级套用风格只更新入选等级，未分级也可单独换色',async()=>{
 const p=fresh(),{id,revision}=listStyles(p)[1],ref={id,revision}
 const next=accept(p,await trial(p,{roads:[route('graded-4','L4'),route('graded-5','L5',32)]}))
 next.objects.push(makeRoad('legacy',[q(-60,80),q(60,80)]))
 for(const [grade,affected] of [['L4','graded-4'],['L5','graded-5'],['old','legacy']]){
  const c=await previewStyle(ctx(next),{ref,grade,target:{area}})
  assert.ok(c.ready,JSON.stringify(c.issues))
  assert.deepEqual(c.changes.map(v=>v.id),[affected])
  const actual=styleProject(next,c)
  for(const [i,o] of next.objects.entries())if(o.id!==affected)assert.equal(actual.objects[i],o)
 }
 await assert.rejects(()=>previewStyle(ctx(next),{ref,grade:'invalid',target:{area}}),/有效等级/)
 await assert.rejects(()=>previewStyle(ctx(next),{ref,grade:'L4',target:{id:'legacy'}}),/选区/)
})

test('R5 · 删去隧道不能露出被合并遮住的地下普通路',async()=>{
 const p=fresh(),width=320,depth=240
 const heights=Uint16Array.from({length:width*depth},(_,i)=>Math.abs(i%width-160)<32?65535:0)
 const hill={kind:'terrain',id:'hill',x:-160,y:64,z:-80,name:'旧山',width,depth,min:64,max:80,
  heights,invert:false,water:false,sea:60,material:'minecraft:grass_block'}
 const cover=gradedRoad('cover',[q(-100,0),q(100,0)],'L3',{spans:[{kind:'tunnel',from:64,to:136}]})
 const underneath=gradedRoad('under',[q(-72,0),q(72,0)],'L5')
 p.objects=[hill,cover,underneath]
 const c=await trial(p,{remove:['cover']})
 assert.ok(!c.ready)
 assert.ok(c.issues.some(i=>i.level==='error'&&i.roadId==='under'),JSON.stringify(c.issues))
 assert.equal(p.objects.length,3)
})

test('R6 · 半格高度在斜坡吸附和路面一致，反向同标高',()=>{
 const points=[q(0,0),q(66,0,75)]
 for(const ps of [points,[...points].reverse()]){
  const road=gradedRoad('sloped',ps,'L4',{maxSlope:1/6})
  assert.deepEqual(nearestJoin([road],q(45,0,72),1)?.point,q(45,0,72))
  assert.equal(nearestJoin([road],q(45,0,71),1),undefined)
 }
})
