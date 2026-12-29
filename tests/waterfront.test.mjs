import assert from 'node:assert/strict'
import test from 'node:test'
import {bundle} from './bundle.mjs'
import {at,box,horizontal,waterColumns} from './fixtures/nature.mjs'
import {planningContext} from './fixtures/planning.mjs'
import {waterfrontSite} from './fixtures/waterfront.mjs'

const {plantWaterfront,isWaterfront,slotKey,makeRoad,compileBoxes,fresh,bounds,design,serialize,
 parseProject,initialView,acceptNature,previewNature,planDistrict,districtProject,compileWorld}=bundle(`
 export {plantWaterfront,isWaterfront} from './src/streets/waterfront'
 export {slotKey} from './src/streets/spec'
 export {makeRoad} from './engine/index.ts'
 export {compileBoxes} from './src/structure'
 export {fresh,bounds,design,serialize,parseProject,initialView} from './src/model'
 export {acceptNature,previewNature} from './src/terrain/plan'
 export {planDistrict} from './src/urban/plan'
 export {districtProject} from './src/urban/stage'
 export {compileWorld} from './src/compile-worker'
`)
const {project,area,landscape}=await waterfrontSite()
const plant=(p=project,changes={},b=area,keep=new Map())=>plantWaterfront(p,{...landscape,...changes},b,keep)
function footprint(items){
 const points=new Set()
 design(items,(x,_y,z)=>points.add(x+','+z))
 return points
}
function checkBank(p,s,items){
 const works=footprint(p.objects),{water}=waterColumns(emit=>design(p.objects,emit))
 assert.ok(water.size>0)
 const seen=new Set()
 design(items,(x,y,z,state)=>{
  const cell=[x,y,z].join()
  assert.ok(y>p.ground&&!seen.has(cell),cell)
  seen.add(cell)
  if(state.includes('_leaves'))assert.match(state,/persistent=true/)
 })
 for(const key of footprint(items)){
  const [x,z]=key.split(',').map(Number)
  const r=Math.max(s.clearWidth,s.setback)
  for(let a=-r;a<=r;a++)for(let b=-r;b<=r;b++){
   const k=[x+a,z+b].join(),d=a*a+b*b
   if(d<s.setback**2)assert.ok(!water.has(k),key)
   if(d<s.clearWidth**2)assert.ok(!works.has(k),key)
  }
 }
}

test('滨水 · 按弯道实际水面退让，树冠与座椅避让堤岸、栏杆、步道和路灯',()=>{
 const before=serialize(project,initialView()),r=plant()
 assert.ok(isWaterfront(project.objects[0]))
 assert.ok(r.trees>12&&r.shrubs>5&&r.furniture>0)
 assert.equal(r.items.length,r.trees+r.shrubs+r.furniture)
 assert.ok(r.items.every(o=>o.kind==='prefab'&&/^(tree|bush|seat)-[a-z0-9-]{1,59}$/.test(o.id)))
 assert.equal(new Set(r.items.map(o=>slotKey(o.id))).size,r.items.length)
 assert.deepEqual(plant(),r)
 assert.equal(serialize(project,initialView()),before)
 checkBank(project,landscape,r.items)
 const wide={setback:13,furniture:false},moved=plant(project,wide)
 assert.ok(moved.trees>0&&!moved.furniture)
 checkBank(project,{...landscape,...wide},moved.items)
 assert.equal(plant(project,{density:0,furniture:false}).items.length,0)
 const seats=plant(project,{density:0})
 assert.ok(!seats.trees&&!seats.shrubs&&seats.furniture>0)
})

test('滨水 · 桥墩、桥面、隐藏平台、禁建区与保留槽位不被重种，跨界树冠必须完整',()=>{
 const road=makeRoad('bridge',[{x:0,y:76,z:-48},{x:0,y:76,z:48}],{width:7})
 const pier=compileBoxes('pier',{x:-38,y:63,z:-25},'观景台',[
  [0,0,0,2,6,2,'minecraft:stone'],[-7,7,-6,7,7,6,'minecraft:stone']
 ],{cells:0,writes:0,volume:0})
 const zone={...box(-84,-56,-48,48),id:'protected',name:'保留林地'}
 const p={...project,zones:[zone],objects:[...project.objects,road,{...pier,hidden:true,locked:true}]}
 const saved=plant(p).items.find(o=>o.id.startsWith('tree-')&&bounds(o).maxX<0)
 assert.ok(saved)
 const keep=new Map([[saved.id,{...saved,id:'retained',locked:true}]])
 const b={...area,maxX:12},r=plant(p,{},b,keep)
 assert.ok(r.trees>0)
 assert.ok(r.items.every(o=>slotKey(o.id)!==saved.id))
 // Bridge decks and platforms exclude whole columns. A retained crown
 // may shade a seat, provided its solid blocks and headroom stay clear.
 const fixed=footprint([road,pier]),tree=new Set(),shade=footprint([saved])
 design([saved],(x,y,z)=>tree.add([x,y,z].join()))
 design(r.items,(x,y,z)=>{
  assert.ok(horizontal(b,x,z)&&y>=b.minY&&y<=b.maxY)
  assert.ok(!horizontal(zone,x,z)&&!fixed.has(x+','+z))
  assert.ok(!tree.has([x,y,z].join()))
 })
 let shaded=false
 design(r.items.filter(o=>o.id.startsWith('seat-')),(x,_y,z)=>{
  if(shade.has([x,z].join()))shaded=true
  for(let h=1;h<=3;h++)assert.ok(!tree.has([x,p.ground+h,z].join()))
 })
 assert.ok(shaded,'应保留树荫下有净空的座椅')
 const dry=box(-64,-24,-40,-20)
 const edge=plant(project,{},dry),full=plant()
 assert.ok(edge.trees>0)
 assert.ok(edge.items.every(o=>full.items.some(v=>v.id===o.id)))
})

test('滨水 · 独立湖岸与后加图层按当前可见水面核实归属',async()=>{
 const lake={kind:'lake',origin:at(0,0),level:63,depth:4,boundary:[at(-14,-10),at(14,-10),at(14,10),at(-14,10)]}
 const shore={kind:'shore',width:3,thickness:1,material:[{state:'minecraft:sand',weight:1}]}
 let p=fresh()
 for(const spec of [lake,shore]){
  const ctx=planningContext({project:p}),c=await previewNature(ctx,{area,spec})
  assert.ok(c.ready,JSON.stringify(c.stats.problems))
  p=await acceptNature(ctx,c)
  const layer=p.objects.at(-1)
  layer.id=spec.kind
  assert.ok(isWaterfront(layer))
  const r=plant(p,{targetId:layer.id,density:100})
  assert.ok(r.trees>0&&r.shrubs>0)
  checkBank(p,landscape,r.items)
 }
 const source=project.objects[0]
 assert.ok(!isWaterfront({...source,hidden:true}))
 assert.throws(()=>plant({...project,objects:[{...source,hidden:true}]}),/可见/)
 const overlay={...source,id:'new-river'}
 assert.throws(()=>plant({...project,objects:[source,overlay]}),/水面/)
 const width=176,depth=104
 const fill={kind:'terrain',id:'fill',name:'填土',x:-88,z:-52,y:64,min:66,max:66,width,depth,
  sourceWidth:width,sourceDepth:depth,heights:new Uint16Array(width*depth),water:false,sea:63,
  invert:false,material:'minecraft:grass_block[snowy=false]',sampling:'nearest'}
 assert.throws(()=>plant({...project,objects:[source,fill]}),/水面/)
 const half=plant({...project,objects:[source,{...fill,x:0}]})
 assert.ok(half.trees>0&&half.items.every(o=>bounds(o).maxX<18))
})

test('滨水 · 后置预制物覆盖全部原始水格后，候选不可确认',async()=>{
 const boxes=[]
 design(project.objects,(x,y,z,state)=>{
  if(state.startsWith('minecraft:water'))boxes.push([x,y,z,x,y,z,'minecraft:stone'])
 })
 assert.ok(boxes.length>0)
 const fill=compileBoxes('plug',{x:0,y:0,z:0},'填河',boxes,{cells:0,writes:0,volume:0})
 const p={...project,objects:[...project.objects,fill]}
 assert.equal(waterColumns(emit=>design(p.objects,emit)).sources,0)
 const c=await planDistrict(planningContext({project:p}),{area,landscape})
 assert.ok(!c.ready&&c.issues.some(o=>o.code==='LANDSCAPE_SITE'&&o.message.includes('水面')))
 assert.ok(plant({...p,objects:[{...fill,hidden:true},...project.objects]}).trees>0)
})

test('滨水 · 选区、单轮和保留总数、信号和未关联工程限制',async()=>{
 assert.throws(()=>plant(project,{},box(-800,800,-40,40)))
 assert.throws(()=>plant({...project,world:{}}),/未关联/)
 const controller=new AbortController()
 controller.abort()
 assert.throws(()=>plantWaterfront(project,landscape,area,new Map(),controller.signal),{name:'AbortError'})
 const saved=plant().items[0],keep=new Map()
 for(let i=0;i<511;i++)keep.set('tree-'+i,{...saved,id:'keep-'+i,x:i+500})
 const r=plant(project,{},area,keep)
 assert.equal(r.items.length,1)
 assert.ok(r.skipped.some(o=>o.reason.includes('上限')))
 const large=box(-320,319,-40,39),ctx=planningContext({project:fresh()})
 const spec={kind:'river',level:63,points:[at(-300,0),at(300,0)],segments:[{preset:'urban',width:9}]}
 const c=await previewNature(ctx,{area:large,spec})
 assert.ok(c.ready,JSON.stringify(c.stats.problems))
 const p=await acceptNature(ctx,c)
 p.objects[0].id=landscape.targetId
 const full=plant(p,{density:100,spacing:7},large)
 assert.equal(full.items.length,256)
 assert.ok(full.skipped.some(o=>o.reason.includes('上限')))
})

test('滨水 · 提交后读回，可局部清除且保留锁定物和跨界设施',async()=>{
 const c=await planDistrict(planningContext({project}),{area,landscape})
 assert.ok(c.ready,JSON.stringify(c.issues))
 const saved=parseProject(serialize(districtProject(project,c),initialView()))
 const compiled=await compileWorld({flat:saved.ground,name:saved.name,items:saved.objects,zones:saved.zones})
 assert.deepEqual(compiled.problems,[])
 const links=saved.landscapes[0].links
 assert.deepEqual(links,c.landscape.record.links)
 const objects=saved.objects.filter(o=>o.kind==='prefab')
 const locked=objects.find(o=>bounds(o).maxX<-32)
 locked.locked=true
 const split=objects.find(o=>bounds(o).minX>0&&bounds(o).minX<bounds(o).maxX)
 const maxX=bounds(split).minX
 const next=await planDistrict(planningContext({project:saved}),{area:{...area,maxX},
  landscape:{key:landscape.key,density:0,furniture:false,minimumTrees:0}})
 assert.ok(next.ready,JSON.stringify(next.issues))
 assert.ok(next.landscape.removed.length>0)
 const result=districtProject(saved,next)
 for(const o of objects){
  const current=result.objects.find(v=>v.id===o.id)
  if(o.locked||bounds(o).maxX>maxX)assert.deepEqual(current,o)
  else assert.equal(current,undefined)
 }
})
