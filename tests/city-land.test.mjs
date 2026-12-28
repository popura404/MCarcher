import assert from 'node:assert/strict'
import test from 'node:test'
import {bundle} from './bundle.mjs'
import {box,connectedColumns,horizontal,oldRiver,seed,waterColumns} from './fixtures/nature.mjs'
import {planningContext} from './fixtures/planning.mjs'
import {axisState,fixtureBeam} from './fixtures/terrain-sources.mjs'

const {citySpec,cityLand,cityTrees,verifyWater,createGrid,design,fresh,makeRoad,makeBuilding,makePrefab,
 districtEntries,initialView,serialize,parseProject,previewNature,natureRequest,baseBlocks,baseBiomes}=bundle(`
 export * from './src/city/land'
 export * from './src/city/spec'
 export * from './src/terrain/grid'
 export * from './src/terrain/plan'
 export * from './src/model'
 export {makeRoad,makeBuilding,makePrefab} from './engine/index.ts'
 export {districtEntries} from './src/district-audit'
 export {baseBlocks,baseBiomes} from './src/registry'
`)

const full=box(-224,223,-144,143),small=box(-80,79,-64,63)
function settings(project,area=small,params={},noBuild=[]){
 return {area,noBuild,seed,keepIds:[],city:citySpec(project,area,{water:'new',...params})}
}
const context=project=>planningContext({project})
const withItems=(project,...items)=>({...project,objects:project.objects.concat(items)})
function integrate(project,{issues,layers}){
 assert.deepEqual(issues,[])
 return withItems(project,...layers.map(l=>l.item))
}
function voxel(id,x,y,z,state){
 return {...makePrefab(id,x,y,z,{name:id,width:1,height:1,depth:1,palette:[state],blocks:[0,0],warnings:[]},
  {includeAir:true}),manual:true}
}
function writes(items){
 const result=new Map()
 design(items,(x,y,z,state)=>result.set([x,y,z].join(),state))
 return result
}
test('C1 · 448×288 双丘、12→24 格弯河、内弯沙滩与地表群系由可重算分层组成',async()=>{
 const p=fresh(),spec=settings(p,full),before=context(p)
 const result=await cityLand(before,spec)
 const q=integrate(p,result),grid=createGrid(q,full)
 assert.equal(p.objects.length,0)
 assert.deepEqual(result.layers.map(l=>l.stage),['land','land','land','banks','banks','banks'])
 for(const {item,stats} of result.layers){
  const {parameters,area}=item.nature
  assert.equal(natureRequest(q,{spec:parameters,area,replaceId:item.id}).spec.kind,parameters.kind)
  assert.ok(stats.batches.every(b=>b.chunks<=32&&b.estimated<=1e6&&b.writes<=1250000))
  assert.equal(stats.batches.reduce((s,b)=>s+b.estimated,0),stats.changed+stats.biomes)
  assert.ok(stats.changed+stats.biomes>0)
 }
 const {water,sources}=waterColumns(emit=>design(q.objects,emit))
 assert.deepEqual(connectedColumns(water,62),[water.size])
 const widths=new Map()
 for(const [key,ys] of water){
  const [x,z]=key.split(',').map(Number)
  assert.ok(horizontal(full,x,z))
  widths.set(x,(widths.get(x)??0)+1)
  assert.equal(grid.biome(x,62,z),'minecraft:river')
  assert.equal(grid.block(x,62-ys.size,z),'minecraft:clay')
  assert.ok(ys.size>=1&&ys.size<=4)
  for(let k=0;k<ys.size;k++)assert.ok(ys.has(62-k))
 }
 assert.equal(widths.size,448)
 assert.equal(widths.get(full.minX),12)
 assert.equal(widths.get(full.maxX),24)
 assert.equal(sources,result.layers[2].stats.rules['water-source'])
 const banks=result.layers[3].stats
 assert.ok(banks.rules['shore-inner']>100)
 assert.equal(banks.rules['shore-inner'],banks.materials['minecraft:sand'])
 assert.ok(banks.rules['shore-outer']>100)
 for(const {item} of result.layers.slice(0,2)){
  for(const {x,z} of item.nature.parameters.path){
   assert.equal(grid.column(x,z).ground,76)
   assert.equal(grid.biome(x,76,z),'minecraft:forest')
  }
 }
 const center=full.minX+Math.round(448*.53)
 for(let x=center-12;x<=center+12;x++)for(let z=full.minZ;z<=full.maxZ;z++){
  const c=grid.column(x,z)
  if(c.water===null)assert.equal(c.ground,64)
 }
 assert.deepEqual(await verifyWater(before,context(q),spec),[])
})

test('C2 · 已发布的 v0.6 旧河不改一格，孤立水坑、无水或断流不冒充贯通河道',async()=>{
 const {project:p,area}=await oldRiver()
 const spec=settings(p,area,{water:'existing'}),before=context(p)
 const result=await cityLand(before,spec)
 assert.deepEqual(result,{layers:[],issues:[]})
 assert.deepEqual(await verifyWater(before,before,spec),[])
 const x=0,z=-121
 for(const y of [59,60,63]){
  const q=withItems(p,voxel('intrusion',x,y,z,'minecraft:bricks'))
  const [issue]=await verifyWater(before,context(q),spec)
  assert.equal(issue.code,y===59?'city-water-bed':'city-water-source')
  assert.equal(issue.id,'intrusion')
  assert.deepEqual(issue.point,{x,y,z})
 }
 const pond={...p.objects.find(o=>o.kind==='terrain'),width:32,x:-14}
 for(const project of [fresh(),withItems(fresh(),pond)]){
  const denied=await cityLand(context(project),spec)
  assert.equal(denied.issues[0].code,'city-river-missing')
  assert.ok(denied.issues[0].point)
  assert.deepEqual(denied.layers,[])
 }
})

test('C3 · 仅改群系逐格无方块差异，改沙滩不变河床与群系，保护区禁止移河',async()=>{
 const p=fresh(),before=context(p),spec=settings(p)
 const first=await cityLand(before,spec),q=integrate(p,first)
 const biome=settings(p,small,{waterBiome:'minecraft:swamp',hillBiome:'minecraft:taiga',bankBiome:'minecraft:forest'})
 const changed=integrate(p,await cityLand(before,biome))
 assert.deepEqual(writes(changed.objects),writes(q.objects))
 assert.deepEqual(await verifyWater(before,context(changed),biome),[])
 assert.ok((await verifyWater(before,context(q),biome)).some(i=>i.code==='city-water-biome'))
 const beach=await cityLand(before,settings(p,small,{beach:false}))
 assert.deepEqual(beach.issues,[])
 assert.deepEqual(beach.layers.filter(l=>l.item.id!=='city-bank'),first.layers.filter(l=>l.item.id!=='city-bank'))
 assert.equal(beach.layers.find(l=>l.item.id==='city-bank').stats.materials['minecraft:sand'],undefined)
 const blocked=box(-3,3,-32,-13)
 for(const mode of ['zone','noBuild']){
  const base=fresh()
  if(mode==='zone')base.zones.push({...blocked,id:'keep',name:'旧仓保护区'})
  const failed=await cityLand(context(base),{...spec,noBuild:mode==='zone'?[]:[blocked]})
  assert.deepEqual(failed.layers,[])
  assert.ok(failed.issues.some(i=>i.level==='error'&&i.code==='city-water'&&horizontal(blocked,i.point.x,i.point.z)))
 }
})

test('C4 · 过高水位、桥墩改写源水及挖通水下侧壁均定位到故障方块',async()=>{
 const p=fresh(),before=context(p),spec=settings(p)
 const raised=await cityLand(before,settings(p,small,{waterY:65}))
 assert.deepEqual(raised.layers,[])
 assert.ok(raised.issues.some(i=>i.point&&i.id==='city-river'&&/外泄/.test(i.message)))
 const q=integrate(p,await cityLand(before,spec)),g=createGrid(q,small)
 const x=0
 let south=small.maxZ
 while(g.column(x,south).water===null)south--
 const pass=makeRoad('overpass',[{x,y:66,z:-55},{x,y:66,z:55}],{foundation:0})
 assert.deepEqual(await verifyWater(before,context(withItems(q,pass)),spec),[])
 for(const [code,piece] of [
  ['city-water-source',voxel('pier',x,62,south,'minecraft:stone')],
  ['city-water-leak',voxel('tunnel',x,62,south+1,'minecraft:air')],
  ['city-water-support',voxel('excavation',x,g.column(x,south).ground-1,south,'minecraft:air')]
 ]){
  const errors=await verifyWater(before,context(withItems(q,piece)),spec)
  const issue=errors.find(e=>e.code===code)
  assert.equal(issue?.id,piece.id)
  assert.deepEqual(issue.point,{x,y:piece.y,z:piece.z})
 }
})

test('C5 · 保存重开后每个笔触可在普通自然面板依次重算，种子及完整施工结果可复现',async()=>{
 const p=fresh(),spec=settings(p),ctx=context(p)
 const land=await cityLand(ctx,spec),base=integrate(p,land)
 assert.deepEqual(await cityLand(ctx,spec),land)
 const trees=await cityTrees(context(base),spec),final=integrate(base,trees)
 const opened=parseProject(serialize(final,initialView()))
 assert.deepEqual(opened.objects,final.objects)
 let replay=fresh()
 for(const item of opened.objects){
  const {parameters:tool,area,chunks}=item.nature
  const candidate=await previewNature(context(replay),{spec:tool,area,name:item.name})
  assert.ok(candidate.ready,JSON.stringify(candidate.stats.problems))
  assert.deepEqual(candidate.item.nature.chunks,chunks,item.name)
  replay=withItems(replay,candidate.item)
 }
 assert.deepEqual(await verifyWater(ctx,context(replay),spec),[])
})

test('C6 · 在地貌、植被与最终水体复核中取消，均不改变原工程',async()=>{
 const p=fresh(),spec=settings(p),before=context(p)
 const abort=async (fn,when)=>{
  const token=new AbortController()
  await assert.rejects(fn({signal:token.signal,onProgress:stage=>{if(stage===when)token.abort()}}),{name:'AbortError'})
 }
 await abort(options=>cityLand(before,spec,options),'河岸绿带与缓滩')
 assert.deepEqual(p.objects,[])
 const q=integrate(p,await cityLand(before,spec)),scene=context(q),snapshot=serialize(q,initialView())
 await abort(options=>cityTrees(scene,spec,options),'街区与河岸绿化')
 await abort(options=>verifyWater(before,scene,spec,options),'核对河床、水源与桥台')
 assert.equal(serialize(q,initialView()),snapshot)
})

test('树冠、树干避开道路、灯、建筑入口与保留地，树木密度零时不新增绿化',async()=>{
 const street=makeRoad('street',[{x:-78,y:64,z:22},{x:78,y:64,z:22}],{lamps:true,lampSpacing:8})
 const building=makeBuilding('home',4,64,-8,{style:'residential'})
 const p=withItems(fresh(),street,building,voxel('lamp',-29,72,-12,'minecraft:sea_lantern'))
 const keep=box(-74,-52,-33,8),spec=settings(p,small,{water:'none',trees:65},[keep])
 const green=await cityTrees(context(p),spec)
 const q=integrate(p,green)
 assert.equal(green.layers.length,1)
 assert.ok(green.layers[0].stats.columns>1000)
 const occupied=new Set()
 design(p.objects,(x,_y,z)=>occupied.add(x+','+z))
 for(const {door,outside} of districtEntries(building))for(let d=1;d<=4;d++)
  occupied.add((door.x+d*(outside.x-door.x))+','+(door.z+d*(outside.z-door.z)))
 design([q.objects.at(-1)],(x,_y,z)=>{
  assert.ok(horizontal(small,x,z))
  assert.equal(horizontal(keep,x,z),false)
  assert.equal(occupied.has(x+','+z),false)
 })
 assert.deepEqual(await cityTrees(context(p),settings(p,small,{water:'none'})),{layers:[],issues:[]})
})

test('C7 · 高度图及模组配方保有原修订，替换后重新采样，河床遇未知支撑时拒绝',async()=>{
 const p={...fresh(),catalog:{blocks:[...baseBlocks,fixtureBeam],biomes:baseBiomes,names:{}}}
 const area=box(-48,47,-48,47),make=(revision,axis)=>({
  kind:'heightmap',baseY:54,
  field:{x:area.minX,z:area.minZ,width:96,depth:96,min:64,max:65,invert:false,
   sourceWidth:2,sourceDepth:2,heights:new Uint16Array([65535,65535,0,0])},
  recipe:{format:'mc-terrain-recipe-1',id:'layered',name:'含模组材料的地层',revision,seed,
   layers:[['surface','minecraft:grass_block',1],['soil','minecraft:dirt',1],['rock',axisState(axis),'base']]
    .map(([role,state,thickness])=>({id:role,role,material:[{state,weight:1}],thickness}))}
 })
 const first=await previewNature(context(p),{area,spec:make(1,'x')})
 assert.ok(first.ready)
 const old=withItems(p,first.item),spec=settings(old,area)
 assert.deepEqual(spec.city.source,{id:first.item.id,revision:1,recipeId:'layered',recipeRevision:1})
 const land=integrate(old,await cityLand(context(old),spec))
 assert.deepEqual(await verifyWater(context(old),context(land),spec),[])
 const second=await previewNature(context(old),{area,spec:make(2,'y'),replaceId:first.item.id})
 assert.ok(second.ready)
 const revised=withItems(p,second.item)
 assert.throws(()=>citySpec(revised,area,spec.city),/修订/)
 const next=settings(revised,area)
 assert.equal(next.city.source.recipeRevision,2)
 const updated=integrate(revised,await cityLand(context(revised),next))
 assert.deepEqual(await verifyWater(context(revised),context(updated),next),[])
 const a=createGrid(land,area),b=createGrid(updated,area)
 for(let z=-48;z<48;z++)for(let x=-48;x<48;x++){
  assert.equal(a.block(x,55,z),axisState('x'))
  assert.equal(b.block(x,55,z),axisState('y'))
  assert.deepEqual(a.column(x,z),b.column(x,z))
 }
 const unverified={...old,catalog:{...p.catalog,blocks:[...baseBlocks,{...fixtureBeam,physics:undefined}]}}
 const failed=await cityLand(context(unverified),spec)
 assert.deepEqual(failed.layers,[])
 assert.ok(failed.issues.some(i=>i.point&&i.code==='city-water'&&/支撑/.test(i.message)))
})
