import test from 'node:test'
import assert from 'node:assert/strict'
import {bundle} from './bundle.mjs'
import {complexSite,planningContext} from './fixtures/planning.mjs'

const {fresh,valid,design,makeRoad,districtSpec,surveySite,inspectConstruction,planDistrict,watchSite,verifySite}=bundle(`
 export {fresh,valid,design} from './src/model'
 export {makeRoad} from './engine/index.ts'
 export {districtSpec} from './src/urban/spec'
 export {surveySite} from './src/urban/survey'
 export {inspectConstruction} from './src/urban/construction'
 export {planDistrict} from './src/urban/plan'
 export {watchSite,verifySite} from './src/urban/evidence'
`)
const box=(minX,maxX,minZ,maxZ)=>({minX,maxX,minZ,maxZ,minY:-64,maxY:319})
const params=(ctx,area,connections=[],extra={})=>districtSpec(ctx.project,{area,connections,counts:{},spacing:0,...extra})
const terrain=(x,y,z,width,depth,top,material='minecraft:stone',extra={})=>valid({
 kind:'terrain',id:'grade',name:'场地整平',x,y,z,width,depth,sourceWidth:1,sourceDepth:1,
 heights:new Uint16Array(1),min:top,max:top,sea:top,water:false,invert:false,sampling:'nearest',material,...extra
})

// Only edit the fresh in-memory chunk instances returned by complexSite.
function linked(change){
 const site=complexSite()
 site.project.objects=[]
 const ctx=planningContext(site)
 ctx.readChunks=async(coords,detail)=>{
  const chunks=await site.readChunks(coords,detail)
  for(const c of chunks)if(c&&change)change(c)
  return chunks
 }
 return ctx
}
function put(c,x,y,z,state,surface=false){
 const col=(z&15)*16+(x&15)
 let index=c.palette.indexOf(state)
 if(index<0)index=c.palette.push(state)-1
 c.sections.find(s=>s.y===(y>>4)).blocks[(y&15)*256+col]=index
 if(surface){c.heights[col]=y;c.top[col]=index}
}
const endpoints=[{x:-60,y:64,z:-30},{x:-60,y:64,z:30}]
function buried(state,y=62){
 return linked(c=>{
  if(c.cx!==-4||c.cz!==0)return
  put(c,-58,65,0,'minecraft:grass_block[snowy=false]',true)
  put(c,-58,y,0,state)
  put(c,-62,64,0,'minecraft:air')
  put(c,-62,63,0,'minecraft:air')
  put(c,-62,62,0,'minecraft:grass_block[snowy=false]',true)
 })
}

test('路基以全路最大填方复核地下施工深度，避开埋在高侧第三层的建筑方块、空洞及积水',async()=>{
 for(const state of ['minecraft:diamond_block','minecraft:air','minecraft:water[level=0]']){
  const ctx=buried(state),spec=params(ctx,box(-83,-43,-42,42),endpoints)
  const candidate=await planDistrict(ctx,spec)
  assert.ok(candidate.ready,JSON.stringify(candidate.issues))
  assert.ok(candidate.issues.some(i=>i.code==='ROAD_DETOUR'&&i.point.x===-58&&i.point.z===0&&/支撑/.test(i.message)))
  design(candidate.items,(x,y,z)=>assert.ok(x!==-58||y!==62||z!==0,'写入了受保护的地下格'))
  assert.deepEqual(ctx.project.objects,[])
 }
})

test('无空间绕行时阻断整片，最终施工复核独立拦截不安全的统一路基深度',async()=>{
 const ctx=buried('minecraft:diamond_block'),spec=params(ctx,box(-66,-54,-42,42),endpoints)
 const c=await planDistrict(ctx,spec)
 assert.equal(c.ready,false)
 assert.deepEqual(c.items,[])
 assert.ok(c.issues.some(i=>i.code==='ROAD_FOOTING'&&i.level==='error'&&i.point.x===-58))
 const survey=await surveySite(ctx,spec),issues=[]
 assert.equal(survey.at(-58,0).supportY,63)
 const unsafe=makeRoad('road',endpoints,{width:7,sidewalk:2,clearance:3,foundation:2})
 let write
 design([unsafe],(x,y,z,s)=>{if(x===-58&&y===62&&z===0)write=s})
 assert.equal(write,'minecraft:stone')
 inspectConstruction([unsafe],survey,spec,issues,[])
 assert.ok(issues.some(i=>i.code==='FOUNDATION'&&i.level==='error'&&i.point.y===62&&i.point.x===-58))
 const deep=buried('minecraft:diamond_block',59)
 const safe=await planDistrict(deep,spec)
 assert.ok(safe.ready,JSON.stringify(safe.issues))
 assert.equal(safe.items[0].foundation,2)
 assert.equal(safe.construction.cut,1)
 assert.equal(safe.construction.fill,2)
})

test('水塘刚好在选区外时仍按真实路缘退避，零退避不扩大原范围',async()=>{
 const ctx=linked(),area=box(41,82,-65,-5),points=[{x:46,y:70,z:-55},{x:46,y:70,z:-12}]
 const spec=params(ctx,area,points,{waterBuffer:5})
 const survey=await surveySite(ctx,spec)
 assert.equal(survey.stats.water,0)
 assert.equal(survey.stats.buffer,5*27)
 assert.equal(survey.at(40,-25).y,null,'边带不能成为可建设用地')
 assert.equal(survey.at(41,-25).buffer,true)
 assert.equal(survey.at(45,-41).buffer,true)
 assert.equal(survey.at(46,-25).buffer,false)
 const blocked=await planDistrict(ctx,spec)
 assert.ok(!blocked.ready&&blocked.issues.some(i=>/河岸退避/.test(i.message)))
 const allowed=await planDistrict(ctx,{...spec,waterBuffer:0})
 assert.ok(allowed.ready,JSON.stringify(allowed.issues))
 assert.equal(allowed.survey.buffer,0)
 assert.equal(allowed.survey.chunks,allowed.evidence.length)
})

test('跨区块水岸边带指纹也参与确认，未知边带单列避让且不虚增水面面积',async()=>{
 const ctx=linked(),spec=params(ctx,box(0,15,0,15))
 const real=ctx.readChunks
 ctx.readChunks=async(coords,detail)=>(await real(coords,detail)).map(c=>c?.cx===0&&c.cz===0?c:null)
 const watch=watchSite(ctx),s=await surveySite(watch.ctx,spec)
 assert.equal(s.stats.chunks,1)
 assert.equal(watch.evidence().length,9)
 assert.equal(s.stats.water+s.stats.unknown+s.stats.buffer,0)
 assert.equal(s.stats.available,12*12)
 assert.match(s.at(1,8).blocked,/未知地形/)
 assert.equal(s.at(2,8).blocked,undefined)
 assert.ok(s.issues.some(i=>i.code==='UNKNOWN_BANK'&&i.point))
 await verifySite(ctx,watch.evidence())
 ctx.readChunks=real
 await assert.rejects(verifySite(ctx,watch.evidence()),/底图区块/)
 const freshWatch=watchSite(ctx)
 await surveySite(freshWatch.ctx,spec)
 const changed=linked(c=>{if(c.cx===-1&&c.cz===0)put(c,-1,67,8,'minecraft:water[level=0]',true)})
 await assert.rejects(verifySite(changed,freshWatch.evidence()),/\(-1, 0\) 已变化/)
 const bank=await surveySite(changed,spec)
 assert.equal(bank.at(1,8).buffer,true)
 assert.equal(bank.at(2,8).buffer,false)
})

test('平地设计水面在选区对角线外 18 格时仍退避，不读取存档也不扩大可施工范围',async()=>{
 const project=fresh()
 project.objects.push(terrain(-18,64,-18,1,1,60,'minecraft:moss_block',{sea:64,water:true}))
 const ctx=planningContext({project}),area=box(0,31,0,31)
 const survey=await surveySite(ctx,params(ctx,area,[],{waterBuffer:18}))
 assert.equal(survey.stats.chunks,0)
 assert.equal(survey.stats.water,0)
 assert.equal(survey.stats.buffer,1)
 assert.equal(survey.at(0,0).buffer,true)
 assert.equal(survey.at(0,1).blocked,undefined)
 assert.equal(survey.at(-18,-18).y,null)
})

test('设计地形在 Y100 仅铺一层时不能盖楼，逐层填土接到原地面可正常规划',async()=>{
 const area=box(0,99,0,99),points=[{x:12,y:100,z:50},{x:87,y:100,z:50}]
 for(const base of [100,65]){
  const project=fresh()
  project.objects.push(terrain(0,base,0,100,100,100))
  const ctx=planningContext({project}),spec=params(ctx,area,points,{counts:{warehouse:1}})
  const layers=[]
  design(project.objects,(x,y,z,state)=>{if(x===50&&z===50&&state!=='minecraft:air')layers.push(y)})
  assert.equal(layers.length,101-base)
  const candidate=await planDistrict(ctx,spec)
  if(base===100){
   assert.equal(candidate.survey.available,0)
   assert.ok(!candidate.ready&&candidate.issues.some(i=>/悬空/.test(i.message)))
   assert.deepEqual(candidate.items,[])
  }else{
   assert.ok(candidate.ready,JSON.stringify(candidate.issues))
   assert.equal(candidate.placed.warehouse,1)
   assert.equal(candidate.access.passed,1)
  }
 }
})

test('工程地形区分常见实体铺装、含水方块和不可承重的树叶、岩浆及未知材料',async()=>{
 const project=fresh()
 const surfaces=['grass_block[snowy=false]','minecraft:moss_block','minecraft:gray_concrete','minecraft:stone_bricks',
  'minecraft:oak_leaves[persistent=true]','minecraft:lava[level=0]','other:basalt','minecraft:not_real_concrete',
  'minecraft:oak_leaves[waterlogged=true]','water']
 for(const [x,state] of surfaces.entries())project.objects.push(terrain(x,64,0,1,1,64,state,{id:'s'+x}))
 const ctx=planningContext({project})
 const {at}=await surveySite(ctx,params(ctx,box(0,9,0,0),[],{waterBuffer:0}))
 for(let x=0;x<4;x++)assert.equal(at(x,0).blocked,undefined,surfaces[x])
 for(let x=4;x<8;x++)assert.match(at(x,0).blocked,/承重/,surfaces[x])
 for(let x=8;x<10;x++)assert.equal(at(x,0).water,true,surfaces[x])
})

test('选区下方的保护区会阻断工程填土，深处原本实心的受保护土层不误拦',async()=>{
 const project=fresh(),area={...box(0,15,0,15),minY:95}
 project.objects.push(terrain(0,64,0,16,16,100))
 project.zones.push(
  {...box(0,0,0,15),minY:75,maxY:80,id:'gap',name:'保留架空层'},
  {...box(1,1,0,15),minY:50,maxY:60,id:'deep',name:'保留地下层'}
 )
 const ctx=planningContext({project}),survey=await surveySite(ctx,params(ctx,area))
 assert.match(survey.at(0,4).blocked,/保护区/)
 assert.equal(survey.at(1,4).blocked,undefined)
 assert.equal(survey.stats.available,240)
})

test('关联底图的深挖地形精读降标高后的支撑，人工层和空洞不能被高度图掩盖',async()=>{
 const ctx=linked(c=>{
  if(c.cx!==-4||c.cz!==-1)return
  put(c,-64,49,-16,'minecraft:air')
  put(c,-63,52,-16,'minecraft:bricks')
  put(c,-62,65,-16,'minecraft:oak_leaves[persistent=true]',true)
 })
 ctx.project.objects.push(terrain(-64,64,-16,16,16,50,'minecraft:moss_block'))
 const site=planningContext({project:ctx.project,world:ctx.world,readChunks:ctx.readChunks})
 const survey=await surveySite(site,params(site,box(-64,-49,-16,-1)))
 assert.match(survey.at(-64,-16).blocked,/支撑/)
 assert.match(survey.at(-63,-16).blocked,/支撑/)
 assert.match(survey.at(-62,-16).blocked,/植被/)
 assert.equal(survey.at(-61,-16).y,50)
 assert.equal(survey.at(-61,-16).blocked,undefined)
 assert.equal(survey.stats.available,253)
})
