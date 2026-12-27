import test from 'node:test'
import assert from 'node:assert/strict'
import {gunzipSync} from 'node:zlib'
import {bundle} from './bundle.mjs'
import {box,at,horizontal,rollingSite,meanderSite,connectedColumns,waterColumns,seed} from './fixtures/nature.mjs'
import {forgeTerrainScene,referenceQuarts,terrainPatch} from './fixtures/forge-terrain.mjs'
import {planningContext} from './fixtures/planning.mjs'
import {createFlatWorld} from '../world/new-world.cjs'
import {temporary} from '../world/test/fixtures.cjs'
import {openWorld,blockAt,biomeAt} from '../world/index.cjs'

const {fresh,serialize,parseProject,initialView,design,bounds,stageLayer,createGrid,applyNatureTool,validateNatureTool,
 archiveDelta,archiveSnapshot,makeBuilding,makeRoad,districtEntries,compileWorld,defaultRecipe,previewNature,acceptNature}=bundle(`
 export {fresh,serialize,parseProject,initialView,design,bounds} from './src/model'
 export {archiveDelta,archiveSnapshot} from './src/archive'
 export {makeBuilding,makeRoad} from './engine/index.ts'
 export {districtEntries} from './src/district-audit'
 export {stageLayer} from './src/terrain/stage'
 export {createGrid} from './src/terrain/grid'
 export {applyNatureTool,validateNatureTool} from './src/terrain/tools'
 export {defaultRecipe} from './src/terrain/recipes'
 export {previewNature,acceptNature} from './src/terrain/plan'
 export {compileWorld} from './src/compile-worker'
`)

const one=state=>[{state,weight:1}]
const aa='minecraft:air',stone='minecraft:stone',sand='minecraft:sand',water='minecraft:water[level=0]'
const encode=p=>serialize(p,p.view??initialView())
const reopen=p=>parseProject(encode(p))
function draft(p,area,spec,grid=createGrid(p,area)){
 const tool=validateNatureTool(spec,p.catalog)
 assert.deepEqual(validateNatureTool(structuredClone(tool),p.catalog),tool)
 const {sink,finish}=stageLayer(grid,{name:'试算',operation:tool.kind,parameters:tool,seed:tool.seed})
 const report=applyNatureTool(grid,sink,tool)
 return {...finish(),report}
}
function accept(p,area,spec){
 const candidate=draft(p,area,spec)
 assert.ok(candidate.ready,JSON.stringify(candidate.stats.problems))
 const next={...p,objects:[...p.objects,candidate.item]}
 return {...candidate,next,grid:createGrid(next,area)}
}
function changed(item,read){
 let writes=0
 design([item],(x,y,z,state)=>{writes++;read(x,y,z,state)})
 return writes
}
function volume(item){
 const states=new Map()
 changed(item,(x,y,z,state)=>states.set([x,y,z].join(),state))
 return states
}
function failure(c,reason){
 assert.equal(c.ready,false)
 const f=c.stats.problems.find(p=>p.fatal&&reason.test(p.reason))
 assert.ok(f,JSON.stringify(c.stats.problems))
 return f.point
}
const point=(x,y,z)=>({x,y,z})
function edit(p,area,changes){
 const spec=validateNatureTool({kind:'brush',mode:'raise',path:[at(0,0)],radius:1})
 const {sink,finish}=stageLayer(createGrid(p,area),{name:'独立反例',operation:'brush',parameters:spec})
 for(const [x,y,z,s] of changes)sink.set(x,y,z,s)
 const result=finish()
 assert.ok(result.ready,JSON.stringify(result.stats.problems))
 return {...p,objects:[...p.objects,result.item]}
}
async function testWorld(t,p,folder,spawn={x:0,z:0}){
 const tmp=await temporary()
 t.after(()=>tmp.cleanup())
 const plan=await compileWorld({flat:p.ground,name:p.name,items:p.objects,zones:p.zones,
  catalog:p.catalog?.blocks,biomeCatalog:p.catalog?.biomes})
 assert.deepEqual(plan.problems,[])
 const result=await createFlatWorld({parent:tmp.dir,folder,name:p.name,ground:p.ground,patch:plan.patches,spawn,spawnRadius:0})
 const world=await openWorld(result.path)
 return {plan,result,world}
}

test('T6 · 256² 起伏坡地，全部笔刷跨零点、跨区块，笔芯、整平、定坡和平滑独立核算',()=>{
 const {project:p,area,spike,yAt}=rollingSite(),before=encode(p)
 const base={kind:'brush',shape:'square',radius:4,hardness:1,strength:1,seed,path:[at(-33,-33),at(7,7)]}
 const plain=fresh()
 const raised=accept(plain,area,{...base,mode:'raise',amount:4})
 const restored=accept(raised.next,area,{...base,mode:'lower',amount:4})
 for(let i=-33;i<=7;i++){
  assert.equal(raised.grid.column(i,i).ground,68)
  assert.equal(restored.grid.column(i,i).ground,64)
  assert.equal(restored.grid.block(i,64,i),'minecraft:grass_block[snowy=false]')
 }
 const smooth=accept(p,area,{...base,mode:'smooth',shape:'circle'})
 const smoothed=smooth.grid.column(spike.x,spike.z).ground
 let weighted=0
 for(let dx=-1;dx<=1;dx++)for(let dz=-1;dz<=1;dz++)weighted+=yAt(spike.x+dx,spike.z+dz)*(dx?1:2)*(dz?1:2)
 assert.equal(smoothed,Math.round(weighted/16))
 assert.ok(smoothed<yAt(spike.x,spike.z))
 const flat=accept(p,area,{...base,mode:'flatten',targetY:66})
 for(let i=-33;i<=7;i++)for(let j=-4;j<=4;j++)assert.equal(flat.grid.column(i+j,i).ground,66)
 const grade=accept(p,area,{...base,mode:'grade',startY:59,endY:73})
 const heights=Array.from({length:41},(_,i)=>grade.grid.column(i-33,i-33).ground)
 assert.deepEqual(heights,Array.from({length:41},(_,i)=>Math.round(59+14*i/40)))
 const mix=[...one('minecraft:clay'),...one('minecraft:granite')]
 const paint=accept(p,area,{...base,mode:'paint',material:mix,thickness:2,offset:1})
 const materials=new Set()
 const original=createGrid(p,area)
 for(let i=-33;i<=7;i++){
  const h=yAt(i,i)
  for(const y of [h-2,h-1])materials.add(paint.grid.block(i,y,i))
  for(const y of [h,h-3])assert.equal(paint.grid.block(i,y,i),original.block(i,y,i))
 }
 assert.deepEqual(materials,new Set(mix.map(m=>m.state)))
 for(const mode of ['raise','lower']){
  const a=accept(p,area,{...base,mode,amount:3})
  for(let i=-33;i<=7;i++)assert.equal(a.grid.column(i,i).ground,yAt(i,i)+(mode==='raise'?3:-3))
 }
 assert.equal(encode(p),before)
})

test('T6 · 硬边、渐变与笔触插值，种子噪声按区块与整图相同，保护地和锁定仓库零改动',()=>{
 const {project:p,area,keep,building}=rollingSite()
 const stroke={kind:'brush',mode:'noise',radius:9,amount:8,noiseScale:6,hardness:.65,falloff:'smooth',
  path:[at(-31,-31),at(0,0),at(13,13)],seed}
 const full=accept(p,area,stroke)
 const volumeAll=volume(full.item)
 const boundsOfBuilding=bounds(building)
 changed(full.item,(x,y,z)=>assert.ok(!horizontal(boundsOfBuilding,x,z)))
 assert.ok(full.stats.skipped>0)
 assert.deepEqual(volume(accept(p,area,{...stroke,path:[at(-31,-31),at(13,13)]}).item),volumeAll)
 failure(draft(p,area,{...stroke,path:[at(-31,-31),at(31,31)]}),/建筑入口/)
 assert.notDeepEqual(volume(accept(p,area,{...stroke,seed:42}).item),volumeAll)
 const grouped=new Map()
 for(let cx=2;cx>=-3;cx--)for(let cz=2;cz>=-3;cz--){
  const clip=box(cx*16,cx*16+15,cz*16,cz*16+15)
  const {item}=draft(p,clip,stroke)
  if(!item)continue
  changed(item,(x,y,z,state)=>{
   assert.ok(horizontal(clip,x,z))
   grouped.set([x,y,z].join(),state)
  })
 }
 assert.deepEqual(grouped,volumeAll)
 const protectedStroke=accept(p,box(-40,-25,21,35),{...stroke,mode:'raise',radius:16,hardness:1,path:[at(-31,28)]})
 assert.ok(protectedStroke.stats.skipped>0)
 changed(protectedStroke.item,(x,_y,z)=>{
  assert.ok(!horizontal(keep,x,z))
  assert.ok(horizontal(protectedStroke.item.nature.area,x,z))
 })
 const taper=accept(fresh(),area,{...stroke,mode:'raise',radius:4,hardness:.5,strength:.5,falloff:'linear',path:[at(0,0)]})
 assert.deepEqual([0,1,2,3,4,5].map(x=>taper.grid.column(x,0).ground),[68,68,68,66,64,64])
 const steps=[p,full.next,p,full.next]
 let previous,worker
 for(const step of steps){
  worker=archiveSnapshot(worker,structuredClone(archiveDelta(previous,step)))
  const disk=reopen(worker)
  assert.deepEqual(JSON.parse(encode(disk)),JSON.parse(encode(step)))
  if(step!==p)assert.deepEqual(volume(disk.objects.at(-1)),volumeAll)
  previous=step
 }
})

test('T6 · 单格与材料条件、挖填拒绝未知洞穴、道路和容器，保护区不截断单列',()=>{
 const p=fresh(),area=box(-32,31,-32,31)
 const spec={kind:'brush',mode:'lower',amount:4,path:[at(-1,0),at(1,0)],radius:0,seed}
 const cave=edit(p,area,[[0,61,0,'minecraft:cave_air']])
 const lower=accept(cave,area,spec)
 assert.equal(lower.grid.column(0,0).ground,64)
 assert.equal(lower.grid.block(0,61,0),'minecraft:cave_air')
 assert.equal(lower.grid.column(-1,0).ground,60)
 assert.equal(lower.grid.column(1,0).ground,60)
 const locked={...p,zones:[{...box(0,0,0,0,62,62),name:'单格保护',id:'guard'}]}
 assert.equal(accept(locked,area,spec).grid.column(0,0).ground,64)
 const road={...p,objects:[makeRoad('road',[point(0,64,-8),point(0,64,8)],{width:3})]}
 failure(draft(road,area,spec),/道路/)
 const grid=createGrid(p,area)
 const blocked=(x,y,z)=>x===0&&y===60&&z===0?'存档方块实体':undefined
 assert.deepEqual(failure(draft(p,area,spec,{...grid,blocked}),/方块实体/),point(0,60,0))
 const paint={...spec,mode:'paint',material:one('minecraft:tuff'),elevation:[64,64],slope:[0,0]}
 const filtered=accept(p,area,{...paint,original:['minecraft:grass_block']})
 assert.equal(filtered.stats.changed,3)
 assert.equal(draft(p,area,{...paint,original:[stone]}).stats.changed,0)
 for(const s of ['minecraft:chest','minecraft:water','unknown:stone'])
  assert.throws(()=>validateNatureTool({...paint,material:one(s)}))
})

test('T7 · 12→24→12 弯河三处直段断面与水连通性，旁洼不注水，移动河段后重算不留旧水体',async()=>{
 const {project:p,area,hollow,points,stations,level}=meanderSite()
 const spec={kind:'river',points,level,seed}
 const ctx=planningContext({project:p})
 const preview=await previewNature(ctx,{area,spec})
 assert.ok(preview.ready,JSON.stringify(preview.stats.problems))
 const first=await acceptNature(ctx,structuredClone(preview))
 assert.equal(p.objects.length,1)
 const grid=createGrid(reopen(first),area)
 const flow=waterColumns(sink=>design([first.objects[1]],sink))
 assert.deepEqual(connectedColumns(flow.water,63),[preview.report.wetColumns])
 assert.equal(flow.sources,preview.stats.materials[water])
 assert.equal(preview.report.maxDepth,4)
 for(const p of stations){
  const row=[]
  for(let z=area.minZ;z<=area.maxZ;z++)if(grid.column(p.x,z).water===63)row.push(z)
  assert.ok(Math.abs(row.length-p.width)<=1)
  assert.equal(grid.column(p.x,p.z).ground,59)
  assert.equal(grid.column(p.x,p.z).depth,4)
  for(let y=60;y<=63;y++)assert.equal(grid.block(p.x,y,p.z),water)
  assert.equal(grid.block(p.x,64,p.z),aa)
 }
 for(const [key,values] of flow.water){
  const [x,z]=key.split(',').map(Number)
  assert.ok(!horizontal(hollow,x,z))
  assert.equal(Math.max(...values),63)
  assert.ok(Math.min(...values)>=60)
  assert.equal(values.size,64-Math.min(...values))
 }
 const changed=points.map((p,i)=>i===4?{...p,z:p.z+20,width:14}:p)
 const next=planningContext({project:first})
 const revision=await previewNature(next,{area,spec:{...spec,points:changed},replaceId:first.objects[1].id})
 assert.ok(revision.ready,JSON.stringify(revision.stats.problems))
 const revised=await acceptNature(next,revision)
 const after=createGrid(revised,area)
 assert.equal(after.column(0,8).water,null)
 assert.equal(after.column(0,28).water,63)
 assert.equal(grid.column(0,8).water,63)
 assert.equal(revised.objects[1].nature.revision,2)
 const protectedRiver={...p,zones:[{...box(0,1,0,15),name:'中断河道',id:'blocked'}]}
 failure(draft(protectedRiver,area,spec),/水体被截断/)
})

test('T8 · 种子点只填相连洼地，湖泊禁泄漏，海湾只允许指定的跨界出口',()=>{
 const p=fresh(),area=box(-24,23,-24,23)
 const line=[at(-12,-9),at(10,-9),at(10,9),at(-12,9)]
 const lake={kind:'lake',origin:at(-6,0),level:63,boundary:line}
 const hollows=accept(p,area,{kind:'brush',mode:'lower',shape:'square',hardness:1,radius:3,
  path:[at(-6,0)],amount:4})
 const both=accept(hollows.next,area,{kind:'brush',mode:'lower',shape:'square',hardness:1,radius:3,
  path:[at(5,0)],amount:4})
 const basin=accept(both.next,area,lake)
 assert.equal(basin.report.wetColumns,49)
 assert.equal(basin.stats.materials[water],147)
 assert.equal(basin.grid.column(-6,0).water,63)
 assert.equal(basin.grid.column(5,0).water,null)
 assert.equal(basin.grid.column(5,0).ground,60)
 failure(draft(p,area,lake),/种子点/)
 assert.throws(()=>draft(p,area,{...lake,boundary:[line[0],line[2],line[1],line[3]]}),/自交/)
 const excavated={...lake,depth:4}
 const result=accept(p,area,excavated)
 assert.equal(result.report.maxDepth,4)
 assert.equal(result.grid.column(-6,0).ground,59)
 const dry=accept(p,area,{...excavated,fillWater:false})
 assert.equal(dry.grid.column(-6,0).ground,59)
 assert.equal(dry.grid.column(-6,0).water,null)
 assert.equal(dry.stats.materials[water],undefined)
 const west={edge:'west',min:-9,max:9}
 assert.throws(()=>draft(p,area,{...lake,outlets:[west]}),/封闭湖泊/)
 const coast={...excavated,kind:'coast',boundary:[at(-32,-9),at(10,-9),at(10,9),at(-32,9)]}
 assert.throws(()=>draft(p,area,coast),/开放边界/)
 const open=accept(p,box(-32,31,-32,31),{kind:'brush',mode:'lower',path:[at(-27,-7),at(-27,7)],
  shape:'square',radius:2,hardness:1,amount:5})
 const connected=accept(open.next,area,{...coast,outlets:[west]})
 assert.equal(connected.grid.column(-24,0).water,63)
 assert.equal(connected.grid.column(-25,0).water,null)
 assert.equal(connected.grid.column(-25,0).ground,59)
 failure(draft(open.next,area,{...coast,outlets:[{...west,max:8}]}),/跨界出口/)
 failure(draft(p,area,{...coast,outlets:[{...west,edge:'east'}]}),/未与水体连通/)
 const unknown=createGrid(open.next,area)
 const missing={...unknown,block:(x,y,z)=>x===-25?undefined:unknown.block(x,y,z)}
 failure(draft(open.next,area,{...coast,outlets:[west]},missing),/邻区块缺失/)
})

test('T8 · 跌水口连接两段独立水位，地表缺口、地下孔洞、河床下空腔和缺块均阻止确认',()=>{
 const p=fresh(),area=box(-40,39,-16,15)
 const points=[{x:-30,z:0,width:8,depth:4},{x:0,z:0,width:8,depth:4,level:60,drop:true},
  {x:30,z:0,width:8,depth:4}]
 const spec={kind:'river',level:63,points}
 const river=accept(p,area,spec)
 for(let x=-30;x<=30;x++){
  const level=x<0?63:60
  assert.equal(river.grid.column(x,0).water,level)
  assert.equal(river.grid.column(x,0).ground,level-4)
  for(let y=level-3;y<=level;y++)assert.equal(river.grid.block(x,y,0),water)
 }
 const set=(options)=>points.map((v,i)=>i===1?{...v,...options}:v)
 assert.throws(()=>draft(p,area,{...spec,points:set({drop:false})}),/跌水口/)
 assert.throws(()=>draft(p,area,{...spec,points:set({level:65})}),/更低水位/)
 assert.throws(()=>draft(p,area,{...spec,fluid:'minecraft:water[level=1]'}),/源水/)
 const missing=edit(p,area,[[-18,64,4,aa],[-18,63,4,aa]])
 assert.deepEqual(failure(draft(missing,area,spec),/低岸/),point(-18,63,4))
 const tunnel=edit(p,area,[[-18,63,4,'minecraft:cave_air']])
 assert.deepEqual(failure(draft(tunnel,area,spec),/地下孔洞/),point(-18,63,4))
 const cave=edit(p,area,[[-18,58,0,'minecraft:cave_air']])
 assert.deepEqual(failure(draft(cave,area,spec),/地下孔洞/),point(-18,58,0))
 const partial=createGrid(p,area)
 const grid={...partial,column:(x,z)=>x===0&&z===0?{unknown:'区块缺失',ground:null,water:null,top:null,depth:0}:partial.column(x,z)}
 failure(draft(p,area,spec,grid),/区块缺失/)
 const extend=[{...points[0],x:-48},points[1],points[2]]
 failure(draft(p,area,{...spec,points:extend}),/须指定出口/)
 const allowed=accept(p,area,{...spec,points:extend,outlets:[{edge:'west',min:-4,max:3}]})
 assert.equal(allowed.grid.column(-40,0).water,63)
})

test('T8 / T10 · 新世界混合施工包包含 804 水源、440 格有支撑的沙及 8 个群系采样单元',async()=>{
 const patch=await terrainPatch()
 const states=new Map(patch.changes.map(([x,y,z,n])=>[[x,y,z].join(),patch.palette[n]]))
 assert.equal(states.size,1822)
 assert.deepEqual(patch.biomeChanges.sort(),referenceQuarts().sort())
 assert.equal([...states.values()].filter(s=>s===water).length,804)
 assert.equal([...states.values()].filter(s=>s===sand).length,440)
 const {area,ground}=forgeTerrainScene()
 const grid=createGrid({...fresh(),ground},area)
 for(const [key,state] of states){
  const [x,y,z]=key.split(',').map(Number)
  const block=(x,y,z)=>states.get([x,y,z].join())??grid.block(x,y,z)
  if(state===sand)assert.doesNotMatch(block(x,y-1,z),/air|water/)
  if(state===water){
   assert.ok(y<=63&&y>=60)
   for(const [dx,dy,dz] of [[-1,0,0],[1,0,0],[0,0,-1],[0,0,1],[0,-1,0]])
    assert.doesNotMatch(block(x+dx,y+dy,z+dz),/air/)
  }
 }
})

test('T9 · 直岸恰好 6 格宽、2 格厚，坡岩与保护地不动，可单岸、浅滩或按配方重绘',()=>{
 const p=fresh(),area=box(-64,63,-32,31)
 const points=[-48,48].map(x=>({x,z:0,width:12,depth:4}))
 const river={kind:'river',points,level:63}
 const shore={kind:'shore',width:6,thickness:2,material:one(sand),seed}
 const cliff=accept(p,area,{kind:'brush',mode:'raise',amount:7,hardness:1,shape:'square',radius:3,
  path:[at(30,-10)],material:one('minecraft:granite')})
 const wet=accept(cliff.next,area,river)
 const keep={...box(18,20,7,10),name:'保留草地',id:'keep'}
 const base={...wet.next,zones:[keep]}
 const result=accept(base,area,shore)
 const before=wet.grid
 assert.ok(result.stats.skipped>0)
 for(let x=-20;x<=16;x++)for(let z=-16;z<=16;z++){
  const strip=(z>=-12&&z<=-7)||(z>=6&&z<=11)
  for(let y=59;y<=65;y++)assert.equal(result.grid.block(x,y,z),strip&&(y===63||y===64)?sand:before.block(x,y,z),[x,y,z].join())
 }
 assert.equal(result.grid.block(30,71,-10),'minecraft:granite')
 changed(result.item,(x,y,z)=>{
  assert.ok(!horizontal(keep,x,z))
  assert.ok(before.column(x,z).water===null)
 })
 const left=accept(base,area,{...shore,side:'left',line:points.map(({x,z})=>({x,z}))})
 assert.equal(left.grid.block(0,64,-7),sand)
 assert.equal(left.grid.block(0,64,6),before.block(0,64,6))
 const shallow=accept(base,area,{...shore,shallows:one('minecraft:gravel'),shallowDepth:1})
 assert.equal(shallow.grid.block(0,62,5),'minecraft:gravel')
 assert.equal(shallow.grid.block(0,59,0),before.block(0,59,0))
 assert.equal(shallow.grid.block(0,63,5),water)
 const preset=defaultRecipe()
 const custom=accept(p,area,{...river,recipe:preset,shore:{width:6,thickness:2}})
 assert.ok(['minecraft:gravel','minecraft:clay'].includes(custom.grid.block(0,64,8)))
 assert.equal(custom.grid.rule(0,64,8),'bank')
 assert.equal(custom.grid.rule(0,59,0),'river-bed')
 assert.equal(custom.grid.column(0,0).water,63)
 const unchanged=accept(p,area,{...river,recipe:preset})
 assert.equal(unchanged.grid.block(0,64,8),'minecraft:grass_block[snowy=false]')
})

test('T9 · 弯道按内外岸选择材料和局部重绘，保留相反岸与河道',()=>{
 const p=fresh(),area=box(-56,55,-48,47)
 const line=[at(-40,0),at(0,0),at(0,32)]
 const points=line.map(p=>({...p,width:8,depth:3}))
 const river=accept(p,area,{kind:'river',points,level:63})
 const base={kind:'shore',width:4,thickness:1,line,inner:one(sand),outer:one('minecraft:gravel')}
 const banks=accept(river.next,area,base)
 assert.equal(banks.grid.block(-12,64,5),sand)
 assert.equal(banks.grid.block(-12,64,-5),'minecraft:gravel')
 const patch=box(-16,-8,-12,12)
 const outer=accept(river.next,patch,{...base,bend:'outer'})
 assert.equal(outer.grid.block(-12,64,-5),'minecraft:gravel')
 assert.equal(outer.grid.block(-12,64,5),'minecraft:grass_block[snowy=false]')
 changed(outer.item,(x,y,z)=>{
  assert.ok(horizontal(patch,x,z))
  assert.equal(y,64)
  assert.ok(z<0)
 })
})

test('T9 · 林地最小树距 5，树冠不占门廊和道路，相同种子可复现，擦除与局部重种只动生成植株',()=>{
 const area=box(-48,47,-48,47),p=fresh()
 const building={...makeBuilding('house',2,64,1,{width:15,depth:13,floors:1}),locked:true}
 const path=makeRoad('road',[point(-48,64,-9),point(47,64,-9)],{width:3})
 p.objects.push(building,path)
 p.zones.push({id:'reserve',name:'保留空地',...box(-30,-20,-6,22)})
 const spec={kind:'plants',mode:'tree',seed,spacing:5,density:.4,height:[4,7],crown:2,elevation:[63,65]}
 const forest=accept(p,area,spec)
 assert.ok(forest.report.planted>120)
 const layout=volume(forest.item)
 assert.deepEqual(volume(accept(p,area,spec).item),layout)
 assert.notDeepEqual(volume(accept(p,area,{...spec,seed:42}).item),layout)
 const plain=createGrid(p,area),trunks=[]
 const entries=districtEntries(building)
 assert.ok(entries.length)
 changed(forest.item,(x,y,z,state)=>{
  assert.equal(plain.blocked(x,64,z),undefined)
  assert.ok(!horizontal(p.zones[0],x,z))
  for(const {outside} of entries)assert.ok(x!==outside.x||z!==outside.z)
  if(y===65&&state.startsWith('minecraft:oak_log'))trunks.push([x,z])
  if(state.includes('leaves'))assert.match(state,/persistent=true/)
  assert.ok(y>=65&&y<=73)
 })
 assert.equal(trunks.length,forest.report.planted)
 for(let i=0;i<trunks.length;i++)for(let j=0;j<i;j++)
  assert.ok(Math.hypot(trunks[i][0]-trunks[j][0],trunks[i][1]-trunks[j][1])>=5)
 const old=reopen(forest.next)
 const [x,z]=trunks[0]
 const erased=accept(old,area,{kind:'plants',mode:'erase',stroke:{path:[at(x,z)],radius:0}})
 assert.equal(erased.report.erased,1)
 changed(erased.item,(u,y,v,s)=>{
  assert.equal(s,aa)
  assert.ok(Math.max(Math.abs(x-u),Math.abs(z-v))<=2)
  assert.ok(layout.has([u,y,v].join()))
 })
 const reseed=accept(old,area,{...spec,mode:'reseed',seed:7,stroke:{path:[at(0,0)],radius:22}})
 assert.ok(reseed.report.erased>0&&reseed.report.planted>0)
 changed(reseed.item,(u,y,v)=>assert.ok(Math.hypot(u,v)<=25))
 const all=accept(old,area,{kind:'plants',mode:'erase'})
 assert.equal(all.report.erased,forest.report.planted)
 assert.equal(all.stats.changed,forest.stats.changed)
 const shrubs=accept(p,area,{kind:'plants',mode:'shrub',spacing:5,density:.05,seed})
 assert.ok(shrubs.report.planted>50)
 const grass=accept(p,area,{kind:'plants',mode:'grass',density:.15,seed})
 assert.ok(grass.report.planted>500)
 changed(grass.item,(x,y,z,s)=>{assert.equal(s,'minecraft:grass');assert.equal(y,65)})
})

test('T9 · 树干与树冠分别避让，跨界整株跳过，已改树冠不会连带误删',()=>{
 const p=fresh(),area=box(-16,15,-16,15)
 const spec={kind:'plants',mode:'tree',density:1,height:[5,5],crown:2,stroke:{path:[at(0,0)],radius:0}}
 const trunk={...p,zones:[{...box(0,0,0,0,67,67),id:'trunk',name:'干'}]}
 const crown={...p,zones:[{...box(2,2,0,0,69,69),id:'leaf',name:'叶'}]}
 for(const [source,expected] of [[trunk,/树干/],[crown,/树冠/]]){
  const c=draft(source,area,spec)
  assert.equal(c.stats.changed,0)
  assert.ok(c.stats.problems.some(p=>expected.test(p.reason)))
 }
 const tree=accept(p,area,spec)
 const partial=draft(tree.next,box(-1,1,-1,1),{kind:'plants',mode:'erase'})
 assert.equal(partial.stats.changed,0)
 const modified=edit(tree.next,area,[[2,69,0,'minecraft:bricks']])
 const erased=draft(modified,area,{kind:'plants',mode:'erase'})
 assert.equal(erased.stats.changed,0)
 assert.ok(erased.stats.problems.some(p=>p.reason.includes('后续编辑')))
})

test('T10 · 16³ 区段只改 8 个群系单元。另 56 个、4,096 个方块和地下群系在新世界读回不变',async t=>{
 const p=fresh(),{biomeArea:area,biome:spec}=forgeTerrainScene()
 const ctx=planningContext({project:p})
 const c=await previewNature(ctx,{area,spec})
 assert.ok(c.ready,JSON.stringify(c.stats.problems))
 assert.equal(c.stats.changed,0)
 assert.equal(c.stats.biomes,8)
 assert.deepEqual(c.report.quartBounds,area)
 assert.equal(c.report.quartChanged,8)
 assert.equal(c.report.quartSkipped,0)
 const next=reopen(await acceptNature(ctx,c))
 const {plan,world}=await testWorld(t,next,'biome-only')
 try{
  assert.equal(plan.count-plan.biomeCount,0)
  assert.equal(plan.biomeCount,8)
  const patch=JSON.parse(gunzipSync(plan.patches[0]))
  assert.deepEqual(patch.changes,[])
  assert.deepEqual(patch.biomeChanges.sort(),referenceQuarts().sort())
  const chunk=await world.getChunk(0,0,true)
  let river=0,plains=0
  for(let z=0;z<16;z++)for(let x=0;x<16;x++)for(let y=64;y<80;y++){
   const id=biomeAt(chunk,x,y,z)
   assert.equal(id,x<8&&y<72&&z<8?'minecraft:river':'minecraft:plains')
   assert.equal(blockAt(chunk,x,y,z),y===64?'minecraft:grass_block[snowy=false]':aa)
   if(!(x%4||y%4||z%4)){
    if(id==='minecraft:river')river++
    else plains++
   }
   assert.equal(biomeAt(chunk,x,y-16,z),'minecraft:plains')
  }
  assert.equal(river,8)
  assert.equal(plains,56)
 }finally{await world.close()}
})

test('T10 · 负坐标取整，跨区段、选区边界、保护单格、贴地、整列和水体单独开关',()=>{
 const p=fresh(),area=box(-16,15,-16,15,48,79)
 const spec={kind:'biome',id:'minecraft:river',mode:'band',minY:63,maxY:64,stroke:{path:[at(-1,-1)],radius:0}}
 const pair=accept(p,area,spec)
 assert.equal(pair.report.quartChanged,2)
 assert.deepEqual(pair.report.quartBounds,box(-4,-1,-4,-1,60,67))
 for(const y of [60,63,64,67]){
  assert.equal(pair.grid.biome(-1,y,-1),spec.id)
  assert.equal(pair.grid.biome(-4,y,-4),spec.id)
  assert.equal(pair.grid.biome(0,y,-1),'minecraft:plains')
  assert.equal(pair.grid.biome(-1,y,-5),'minecraft:plains')
 }
 const guard={...p,zones:[{id:'block',name:'保护单格',...box(-4,-4,-3,-3,66,66)}]}
 const protectedResult=accept(guard,area,spec)
 assert.equal(protectedResult.report.quartSkipped,1)
 assert.equal(protectedResult.report.quartChanged,1)
 assert.equal(protectedResult.grid.biome(-1,67,-1),'minecraft:plains')
 failure(draft(guard,area,{...spec,required:true}),/保护单格/)
 const clipped=accept(p,box(-7,6,-7,6,60,67),{...spec,stroke:undefined})
 assert.equal(clipped.report.quartChanged,8)
 assert.equal(clipped.report.quartSkipped,24)
 const below=draft(p,box(-16,15,-16,15,61,66),spec)
 assert.equal(below.report.quartSkipped,2)
 assert.equal(below.stats.biomes,0)
 const column=accept(p,area,{kind:'biome',id:'minecraft:forest',mode:'column',stroke:spec.stroke})
 assert.equal(column.stats.biomes,8)
 assert.equal(column.grid.biome(-2,47,-2),'minecraft:plains')
 const surface=accept(p,area,{kind:'biome',id:'minecraft:forest',mode:'surface',stroke:spec.stroke})
 assert.equal(surface.stats.biomes,1)
 assert.equal(surface.grid.biome(-2,63,-2),'minecraft:plains')
 const lake={kind:'lake',level:63,depth:4,boundary:[at(-8,-8),at(7,-8),at(7,7),at(-8,7)],origin:at(0,0)}
 const plain=accept(p,area,lake)
 const mixed=accept(p,area,{...lake,biome:'minecraft:river'})
 assert.equal(plain.stats.biomes,0)
 assert.equal(mixed.stats.biomes,16)
 assert.equal(mixed.grid.biome(-1,63,-1),'minecraft:river')
 assert.equal(mixed.grid.biome(-1,59,-1),'minecraft:plains')
 assert.deepEqual(volume(mixed.item),volume(plain.item))
})

test('T10 · 目录移除不丢模组群系或方块，新写出严格拒绝未知 ID 与损坏参数',async t=>{
 const p=fresh(),area=box(0,7,0,7,64,71)
 const spec={kind:'biome',mode:'column',id:'fixture:orchard'}
 assert.throws(()=>validateNatureTool(spec),/未注册群系/)
 const withCatalog={...p,catalog:{blocks:[],names:{},biomes:['minecraft:plains',spec.id]}}
 const generated=accept(withCatalog,area,spec)
 const removed=reopen({...generated.next,catalog:undefined})
 assert.equal(createGrid(removed,area).biome(0,64,0),spec.id)
 assert.equal(removed.objects[0].nature.parameters.id,spec.id)
 const input={flat:64,items:removed.objects,zones:[],name:'缺少目录'}
 await assert.rejects(compileWorld(input),/群系目录依赖 fixture:orchard/)
 const valid=await compileWorld({...input,biomeCatalog:withCatalog.catalog.biomes})
 const tmp=await temporary()
 t.after(()=>tmp.cleanup())
 await assert.rejects(createFlatWorld({parent:tmp.dir,folder:'missing',name:'缺少目录',ground:64,
  patch:valid.patches,spawn:{x:0,z:0},spawnRadius:0}),/群系/)
 const paint={kind:'brush',mode:'paint',path:[at(0,0)],radius:2,material:one('fixture:rock[axis=z]')}
 assert.equal(validateNatureTool(paint,undefined,true).material[0].state,'fixture:rock[axis=z]')
 assert.throws(()=>validateNatureTool(paint),/缺失/)
 for(const material of [one('minecraft:chest'),one('minecraft:missing'),one('fixture:rock[???]'),[{state:'fixture:rock',weight:0}]])
  assert.throws(()=>validateNatureTool({...paint,material},undefined,true))
 for(const id of ['Unknown:Biome','minecraft:missing','fixture:bad biome',''])
  assert.throws(()=>validateNatureTool({...spec,id},undefined,true))
 assert.throws(()=>validateNatureTool({...spec,scripts:[]},undefined,true))
})
