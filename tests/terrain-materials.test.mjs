import test from 'node:test'
import assert from 'node:assert/strict'
import {bundle} from './bundle.mjs'
import {planningContext} from './fixtures/planning.mjs'
import {temporary} from '../world/test/fixtures.cjs'
import {openWorld,blockAt} from '../world/index.cjs'
import {createFlatWorld} from '../world/new-world.cjs'
import {axisState,fixtureBeam,fixtureCatalog,makeValley,valleyArea} from './fixtures/terrain-sources.mjs'

const {
 fresh,initialView,serialize,parseProject,design,baseBlocks,baseBiomes,loadCatalog,loadBiomeCatalog,biomeIndex,
 materialResolver,validateMix,parseRecipe,defaultRecipe,mapRecipe,compileRecipe,copyRecipe,reviseRecipe,
 matches,pickMaterial,createGrid,previewNature,natureProject,acceptNature,validateSource,extractRecipe,
 registerCondition,conditionDefinitions,registerSource,sourceDefinitions,inspectColumn,readGrid,
 compile,compileWorld,surveySite,districtSpec,DistrictGrid,walkers,shoreDistances,TerrainReviews
}=bundle(`
 export * from './src/registry'
 export * from './src/model'
 export * from './src/terrain/properties'
 export * from './src/terrain/recipes'
 export * from './src/terrain/sources'
 export * from './src/terrain/plan'
 export {readGrid} from './src/terrain/inspect'
 export {createGrid} from './src/terrain/grid'
 export {shoreDistances} from './src/terrain/factors'
 export {surveySite} from './src/urban/survey'
 export {districtSpec} from './src/urban/spec'
 export {DistrictGrid} from './src/district-sample'
 export {walkers} from './src/district-walk'
 export {compile,compileWorld} from './src/compile-worker'
 export {TerrainReviews} from './mcp/terrain'
`)
const full=fixtureCatalog(baseBlocks,baseBiomes)
const rawCatalog=()=>({format:'mc-map-catalog-1',dataVersion:3465,biomes:baseBiomes,blocks:[fixtureBeam]})
const one=state=>[{state,weight:1}]
const area={minX:-16,maxX:15,minZ:-16,maxZ:15,minY:50,maxY:80}
const width=32,depth=32
const fixed=(material,y=65,baseY=60)=>({
 kind:'heightmap',baseY,field:{x:-16,z:-16,width,depth,min:y,max:y,invert:false,sourceWidth:1,sourceDepth:1,heights:new Uint16Array([0])},
 recipe:{format:'mc-terrain-recipe-1',name:'单层支撑',id:'ground',revision:1,seed:1997,
  layers:[{id:'test',role:'rock',material:one(material),thickness:'base'}]}
})
const context=project=>planningContext({project})
const reopen=p=>parseProject(serialize(p,initialView()))
const survey=async p=>surveySite(context(p),districtSpec(p,{area,counts:{},connections:[],waterBuffer:0}))
const project=(blocks=[...baseBlocks,fixtureBeam])=>({...fresh(),catalog:{blocks,names:{},biomes:baseBiomes}})

test('T4 遍历 1,003 个原版 ID、实际枚举属性、默认补全、方块实体拦截和精确 Forge 性质',()=>{
 assert.equal(baseBlocks.length,1003)
 const catalog=loadCatalog(full),blocks=[...catalog.values()],resolve=materialResolver(blocks)
 assert.deepEqual(catalog.get(fixtureBeam.id),fixtureBeam)
 assert.deepEqual([...loadBiomeCatalog(full)].sort(),[...baseBiomes].sort())
 assert.equal(biomeIndex().size,64)
 assert.equal(loadBiomeCatalog({...full,biomes:undefined}),undefined)
 let n=0
 for(const block of baseBlocks){
  const state=resolve(block.id)
  assert.equal(state.registered,true,block.id)
  assert.equal(state.state,block.defaultState)
  assert.ok(catalog.has(block.id))
  if(block.blockEntity){assert.equal(state.paintable,false);assert.equal(state.blockEntity,true)}
  for(const [k,choices] of Object.entries(block.properties))for(const v of choices){
   const exact=resolve(block.id+'['+k+'='+v+']')
   assert.ok(exact.state.includes(k+'='+v))
   n++
  }
 }
 assert.ok(n>2000)
 for(const axis of ['x','y','z']){
  const m=resolve(axisState(axis))
  assert.equal(m.state,axisState(axis))
  assert.equal(m.verified,true)
  assert.equal(m.support,true)
  assert.equal(m.blockEntity,false)
 }
 assert.throws(()=>resolve('mapstudio:fixture_beam[axis=q]'),/属性/)
 assert.equal(resolve('minecraft:oak_leaves[waterlogged=true]').water,true)
 assert.equal(resolve('minecraft:oak_leaves[waterlogged=false]').water,false)
 assert.equal(resolve('other:beam[not_waterlogged=true]').water,false)
 assert.equal(resolve('other:beam[waterlogged=trueish]').water,false)
 assert.throws(()=>validateMix(one('minecraft:chest'),blocks),/方块实体/)
 assert.throws(()=>validateMix(one('other:beam'),blocks),/缺失/)
 for(const list of [[],['minecraft:plains','minecraft:plains'],['mod:../test'],['NoNamespace']])
  assert.throws(()=>loadCatalog({...rawCatalog(),biomes:list}),/群系/)
 const changed=structuredClone(fixtureBeam)
 changed.physics[axisState('z')].support=false
 assert.equal(materialResolver([changed])(axisState('z')).support,false)
 for(const physics of [
  {['mapstudio:fixture_beam[axis=q]']:fixtureBeam.physics[axisState('y')]},
  {['mapstudio:fixture_beam']:fixtureBeam.physics[axisState('y')]},
  {[axisState('x')]:{support:true}},
  {[axisState('x')]:{...fixtureBeam.physics[axisState('x')],extra:true}}
 ])assert.throws(()=>loadCatalog({...rawCatalog(),blocks:[{...fixtureBeam,physics}]}),/状态|性质/)
 const restrictions={[axisState('x')]:{paintable:false,support:false}}
 assert.equal(materialResolver(blocks,restrictions)(axisState('x')).support,false)
 assert.equal(materialResolver(blocks,restrictions)(axisState('x')).paintable,false)
})

test('T4 只导入测试目录，三种轴向在材料层、增量包、完整世界和重新打开后一致，目录移除保留原 ID',async t=>{
 const temp=await temporary()
 t.after(()=>temp.cleanup())
 const blocks=[...loadCatalog(full).values()],p=project(blocks),src=context(p)
 const spec=fixed('mapstudio:fixture_beam')
 spec.zone={width,depth,heights:Uint16Array.from({length:width*depth},(_,i)=>i%width%3)}
 spec.recipe.layers[0].rules=[
  {id:'along-x',priority:4,when:{zone:[0]},material:one(axisState('x'))},
  {id:'along-z',priority:4,when:{zone:[2]},material:one(axisState('z'))}
 ]
 const c=await previewNature(src,{area,spec})
 assert.ok(c.ready,JSON.stringify(c.stats.problems))
 const accepted=await acceptNature(src,c)
 const saved=reopen(accepted),expected=x=>axisState(['x','y','z'][(x+16)%3])
 for(const q of [accepted,saved]){
  const grid=createGrid(q,area)
  for(let x=-16;x<=15;x++)assert.equal(grid.block(x,65,0),expected(x))
 }
 const output=await compileWorld({items:saved.objects,zones:[],catalog:blocks,name:'axis',flat:64})
 assert.deepEqual(output.problems,[])
 assert.deepEqual(output.modIds,['mapstudio:fixture_beam'])
 const created=await createFlatWorld({parent:temp.dir,folder:'axis',name:'axis',ground:64,
  modBlocks:blocks,patch:output.patches,spawn:{x:20,z:0}})
 const world=await openWorld(created.path)
 try{
  for(let cx=-1;cx<=0;cx++)for(let cz=-1;cz<=0;cz++){
   const chunk=await world.getChunk(cx,cz,true)
   for(let x=cx*16;x<cx*16+16;x++)for(let z=cz*16;z<cz*16+16;z++)for(let y=60;y<=65;y++)
    assert.equal(blockAt(chunk,x,y,z),expected(x),[x,y,z].join())
  }
 }finally{await world.close()}
 const baseline=await createFlatWorld({parent:temp.dir,folder:'base',name:'base',ground:64,spawn:{x:0,z:0},spawnRadius:1,
  patch:{format:'mc-map-patch-1',dimension:'minecraft:overworld',dataVersion:3465,palette:['minecraft:stone'],changes:[[0,60,0,0,-1]]}})
 const original=await openWorld(baseline.path)
 try{
  const report=await compile({op:'patch',items:saved.objects,zones:[],catalog:blocks,old:[],world:original.info,name:'axis'},
   coords=>original.getChunks(coords,true))
  assert.deepEqual(report.problems,[])
  const patch=JSON.parse(report.text)
  assert.equal(patch.format,'mc-map-patch-1')
  assert.equal(patch.changes.length,width*depth*6)
  for(const [x,y,z,after,before] of patch.changes){
   assert.equal(patch.palette[after],expected(x))
   assert.ok(patch.palette[before].startsWith('minecraft:'))
  }
 }finally{await original.close()}
 const detached=reopen({...saved,catalog:undefined})
 const absent=await compileWorld({items:detached.objects,zones:[],name:'absent',flat:64})
 assert.equal(absent.problems.length,1)
 assert.equal(absent.problems[0].count,width*depth*6)
 assert.equal(createGrid(detached,area).block(-16,65,0),axisState('x'))
 await assert.rejects(createFlatWorld({dryRun:true,name:'absent',ground:64,patch:absent.patches}),/注册|模组|目录/)
 const bad=fixed('minecraft:chest')
 const rejected=await previewNature(src,{area,spec:bad})
 assert.equal(rejected.ready,false)
 assert.match(JSON.stringify(rejected.stats.problems),/方块实体/)
 await assert.rejects(previewNature(src,{area,spec:fixed('mapstudio:fixture_beam[axis=q]')}),/属性/)
 assert.equal(p.objects.length,0)
})

test('T5 同一模组方块可绘制，承重未知和厚层悬空仍避让，巡检与勘测共享精确状态性质',async()=>{
 const unknown={...fixtureBeam,physics:undefined}
 for(const [name,beam,top,base,allowed] of [
  ['无承重资料',unknown,65,60,false],['有承重资料',fixtureBeam,65,60,true],['悬空厚层',fixtureBeam,75,68,false]
 ]){
  const p=project([...baseBlocks,beam])
  const c=await previewNature(context(p),{area,spec:fixed(axisState('x'),top,base)})
  assert.ok(c.ready,JSON.stringify(c.stats.problems))
  const out=natureProject(p,c),site=await survey(out)
  assert.equal(site.stats.available,allowed?1024:0,name)
  const cell=site.at(0,0)
  assert.equal(cell.y,top,name)
  if(allowed)assert.ok(cell.supportY<=64)
  else assert.match(cell.blocked,/承重|支撑/)
  const box={minX:0,maxX:0,minZ:0,maxZ:0,minY:0,maxY:2}
  const grid=new DistrictGrid(box,[beam])
  for(const y of [0,1,2])grid.cells[y]={state:y?'minecraft:air':axisState('x'),source:'design'}
  const status=walkers(grid).stand({x:0,y:1,z:0})
  if(beam===unknown)assert.equal(status.code,'UNKNOWN_COLLISION')
  else assert.equal(status.axis,3)
 }
})
test('T5 来源扩展与分布条件只能来自开发者注册，参数版本可查，禁止脚本与额外字段',async()=>{
 const clean=fresh(),source=context(clean)
 const ref={id:'fixture:columns',version:1,params:{y:66,stone:true}}
 const ext={kind:'extension',...ref}
 const reader={id:ref.id,version:1,label:'测试地层来源',
  fields:{y:{type:'integer',min:64,max:70},stone:{type:'boolean'}},
  apply:({y,stone},source,target,sink)=>{
   for(let z=target.area.minZ;z<=target.area.maxZ;z++)for(let x=target.area.minX;x<=target.area.maxX;x++)
    sink.fill(x,z,64,y,stone?'minecraft:stone':'minecraft:dirt','fixture')
  }}
 const condition={id:'fixture:mod',version:1,label:'测试条件',
  fields:{period:{type:'integer',min:1,max:48},axis:{type:'enum',values:['x','z']}},
  test:(p,params)=>p[params.axis]%params.period===0}
 const dispose=registerSource(reader),remove=registerCondition(condition)
 try{
  const host={project:clean,signal:new AbortController().signal}
  const reviews=new TerrainReviews()
  async function parity(spec,desktop){
   // Match the desktop worker's structured-clone boundary and the JSON
   // transport of the MCP review endpoint, including 16-bit input arrays.
   desktop=structuredClone(desktop)
   const wire=JSON.parse(JSON.stringify({area,spec},(_,v)=>v instanceof Uint16Array?[...v]:v))
   const preview=await reviews.preview(host,wire,()=>{})
   assert.ok(preview.ready)
   assert.deepEqual(preview.stats,desktop.stats)
   assert.deepEqual(preview.report,desktop.report)
   const {next}=await reviews.accept(host,{terrainId:preview.terrainId,confirm:true},()=>{})
   assert.deepEqual(next.objects.at(-1).nature,desktop.item.nature)
   assert.deepEqual(reopen(next).objects.at(-1).nature,desktop.item.nature)
   assert.equal(clean.objects.length,0)
  }
  assert.throws(()=>registerSource(reader),/重复/)
  const expected={...reader}
  delete expected.apply
  assert.deepEqual(sourceDefinitions().find(d=>d.id===ref.id),expected)
  assert.equal(Object.hasOwn(conditionDefinitions().find(d=>d.id===condition.id),'test'),false)
  const c=await previewNature(source,{area,spec:ext})
  assert.ok(c.ready)
  assert.equal(c.report.columns,1024)
  assert.equal(c.report.copied,3072)
  assert.equal(c.report.coverage[ref.id],1024)
  assert.equal(createGrid(natureProject(clean,c),area).column(3,0).ground,66)
  await parity(ext,c)
  const p=fixed('minecraft:stone')
  p.recipe.layers[0].rules=[{id:'vein',priority:1,when:{extensions:[{id:condition.id,version:1,params:{period:3,axis:'x'}}]},
   material:one('minecraft:granite')}]
  const v=await previewNature(source,{area,spec:p})
  assert.ok(v.ready)
  await parity(p,v)
  const grid=createGrid(natureProject(clean,v),area)
  for(let x=-16;x<=15;x++)assert.equal(grid.block(x,65,0),x%3?'minecraft:stone':'minecraft:granite')
  for(const spec of [{...ext,version:2},{...ext,params:{...ext.params,y:71}},{...ext,script:'bad'},
   {...ext,params:{...ext.params,source:'bad'}}])assert.throws(()=>validateSource(spec))
  p.recipe.layers[0].rules[0].when.extensions[0].version=3
  await assert.rejects(previewNature(source,{area,spec:p}),/版本/)
  assert.equal(clean.objects.length,0)
 }finally{dispose();remove()}
 assert.throws(()=>validateSource(ext),/来源/)
})

test('T5 组合分布与权重按全局坐标计算，优先级相同按配方顺序，拒绝循环引用、零权重和未知版本',()=>{
 const p={x:-1,z:16,elevation:65,slope:35,aspect:352,depth:0,distance:3,original:'minecraft:stone',
  biome:'minecraft:plains',zone:4,weight:.5}
 const when={elevation:[64,66],slope:[35,60],aspect:[335,15],depth:[0,2],distance:[0,6],
  biome:['minecraft:plains'],original:['minecraft:stone'],zone:[4],weight:[.4,1],noise:{scale:5,range:[0,1]}}
 assert.equal(matches(when,p,1997,'a'),true)
 for(const [name,value] of Object.entries({elevation:63,slope:34,aspect:180,depth:3,distance:7,biome:'other:arid',
  original:'minecraft:dirt',zone:undefined,weight:.3}))assert.equal(matches(when,{...p,[name]:value},1997,'a'),false,name)
 const recipe=fixed('minecraft:stone').recipe,layer=recipe.layers[0]
 layer.rules=[
  {id:'inactive',priority:20,enabled:false,when,material:one('minecraft:dirt')},
  {id:'low',priority:-1,when,material:one('minecraft:tuff')},
  {id:'first',priority:10,when,material:one('minecraft:calcite')},
  {id:'second',priority:10,when,material:one('minecraft:andesite')}
 ]
 assert.equal(compileRecipe(recipe).layers(p,54)[0].id,'first')
 const mapped=mapRecipe(recipe,{'minecraft:calcite':'minecraft:granite'})
 assert.equal(mapped.revision,2)
 assert.equal(compileRecipe(mapped).layers(p,54)[0].material[0].state,'minecraft:granite')
 assert.equal(compileRecipe(recipe).layers(p,54)[0].material[0].state,'minecraft:calcite')
 const mix=[{state:'minecraft:andesite',weight:1},{state:'minecraft:tuff',weight:1},{state:'minecraft:clay',weight:0}]
 const values=Array.from({length:512},(_,i)=>pickMaterial(mix,1997,'ore',i-256,64,0))
 assert.deepEqual(new Set(values),new Set(['minecraft:andesite','minecraft:tuff']))
 for(let i=511;i>=0;i--)assert.equal(pickMaterial(mix,1997,'ore',i-256,64,0),values[i])
 const wet=new Uint8Array(39*21)
 for(const p of [0,87,119,501,647])wet[p]=1
 const d=shoreDistances(wet,39,21)
 for(let i=0;i<d.length;i++)assert.ok(Math.abs(d[i]-Math.min(...[0,87,119,501,647].map(j=>
  Math.hypot(i%39-j%39,Math.floor(i/39)-Math.floor(j/39)))))<1e-12)
 for(const bad of [{id:'__proto__'},{format:'mc-terrain-recipe-99'},{required:['unsupported']},
  {groups:{a:{ref:'b'},b:{ref:'a'}}},{fallback:{ref:'missing'}}])assert.throws(()=>parseRecipe({...recipe,...bad}))
 for(const bad of [{thickness:0},{thickness:[4,3]},{material:[{state:'minecraft:tuff',weight:0}]},
  {when:{unknown:true}},{when:{slope:[12,3]}},{when:{biome:['other:../river']}},{material:one('minecraft:stone[axis=x]')},
  {rules:[{id:layer.id,priority:0,when:{},material:one('minecraft:dirt')}]}])
  assert.throws(()=>parseRecipe({...recipe,layers:[{...layer,...bad}]}))
})

test('T5 模组地层取样保留各轴向，地层目录变化使旧候选失效',async t=>{
 const parent=await temporary()
 t.after(()=>parent.cleanup())
 const {path}=await makeValley(parent.dir,'mod',true)
 const w=await openWorld(path)
 try{
  const p=project()
  p.world={path,dimension:w.info.dimension,dataVersion:3465,name:'mod'}
  const site=planningContext({project:p,world:w.info,readChunks:(coords,d)=>w.getChunks(coords,d)})
  const grid=await readGrid(site,valleyArea)
  const sample=extractRecipe(grid,{depth:10})
  const axes=sample.layers.flatMap(l=>l.material.map(m=>m.state)).filter(s=>s.startsWith('mapstudio:'))
  assert.deepEqual(new Set(axes),new Set(['x','y','z'].map(axisState)))
  const candidate=await previewNature(site,{area:valleyArea,independent:true,spec:{kind:'snapshot',bounds:valleyArea}})
  assert.equal(candidate.ready,true)
  p.catalog.blocks=[...baseBlocks,{...fixtureBeam,physics:undefined}]
  await assert.rejects(acceptNature(site,candidate),/变化/)
  assert.equal(p.objects.length,0)
 }finally{await w.close()}
})
