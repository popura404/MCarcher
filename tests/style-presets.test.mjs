import test from 'node:test'
import assert from 'node:assert/strict'
import {bundle} from './bundle.mjs'

const {fresh,initialView,serialize,parseProject,archiveDelta,archiveSnapshot,makeBuilding,makeRoad,
 newAssembly,derivedPrefabs,editStyle,listStyles,extractStyle,resolveStyle,stateResolver,blockIndex,STYLE_LIMIT}=bundle(`
 export {fresh,initialView,serialize,parseProject} from './src/model'
 export {archiveDelta,archiveSnapshot} from './src/archive'
 export {newAssembly,derivedPrefabs} from './src/assembly-data'
 export {makeBuilding,makeRoad} from './engine/index.ts'
 export {editStyle,listStyles,extractStyle,resolveStyle} from './src/styles/presets'
 export {STYLE_LIMIT} from './src/styles/data'
 export {stateResolver,blockIndex} from './src/registry'
`)
const save=p=>serialize(p,initialView())
const draft=()=>({name:'街口红砖',appliesTo:['shop','residential'],building:{wall:'bricks',facade:'masonry'}})
const create=(p=fresh(),input=draft())=>editStyle(p,{action:'create',draft:input})
const ref=({id,revision})=>({id,revision})
const road=()=>makeRoad('old-road',[{x:-48,y:64,z:0},{x:40,y:66,z:0}],{width:9,sidewalk:3,lamps:false,lampSpacing:21})

test('两套内置风格为原版 1.20.1 材质，引用和编辑表单不能改写示例',()=>{
 const p=fresh(),styles=listStyles(p),resolver=stateResolver(),blocks=blockIndex()
 assert.deepEqual(styles.map(s=>s.id),['industrial-90s','residential-00s'])
 assert.deepEqual(styles.map(s=>s.name),['九十年代工业区','千禧年住宅区'])
 assert.deepEqual(styles.map(s=>s.building.facade),['masonry','frame'])
 for(const style of styles){
  assert.equal(style.revision,1)
  assert.deepEqual(new Set(style.appliesTo),new Set(['warehouse','shop','residential','road']))
  const {facade,finish,...materials}=style.building
  assert.equal(Object.keys(materials).length,6)
  assert.equal(Object.keys(style.road).length,6)
  for(const state of [...Object.values(materials),...Object.values(style.road)]){
   const id=resolver(state).split('[')[0]
   assert.ok(blocks.has(id),state)
   assert.equal(blocks.get(id).blockEntity,false)
  }
  for(const action of ['rename','update','delete'])
   assert.throws(()=>editStyle(p,{action,ref:ref(style),name:'改名',draft:draft()}),/内置风格/)
 }
 const copied=editStyle(p,{action:'copy',ref:ref(styles[0]),name:'九十年代 · 货场'})
 assert.equal(copied.stylePresets.length,1)
 assert.notEqual(copied.stylePresets[0].id,styles[0].id)
 assert.deepEqual(copied.stylePresets[0].building,styles[0].building)
 styles[0].building.wall='minecraft:sand'
 styles[0].appliesTo.pop()
 resolveStyle(p,ref(styles[1])).road.material='minecraft:bricks'
 assert.equal(listStyles(p)[0].building.wall,'minecraft:bricks')
 assert.equal(listStyles(p)[0].appliesTo.length,4)
 assert.equal(listStyles(p)[1].road.material,'minecraft:black_concrete')
 assert.ok(!Object.hasOwn(p,'stylePresets'))
})

test('创建、复制、改名、更新、删除只更换预设快照，拒绝过期修订和跨工程引用',()=>{
 const base={...fresh(),objects:[road()]},input=draft(),p=create(base,input),first=p.stylePresets[0]
 assert.equal(first.revision,1)
 assert.equal(first.building.wall,'minecraft:bricks')
 assert.equal(editStyle(p,{action:'update',ref:ref(first),draft:input}),p)
 input.building.wall='minecraft:diamond_block'
 input.appliesTo.push('warehouse')
 const resolved=resolveStyle(p,ref(first))
 resolved.building.wall='minecraft:gold_block'
 listStyles(p).at(-1).appliesTo.length=0
 assert.equal(first.building.wall,'minecraft:bricks')
 assert.deepEqual(first.appliesTo,['shop','residential'])
 assert.throws(()=>resolveStyle(fresh(),ref(first)),/当前工程/)
 const b=editStyle(p,{action:'rename',ref:ref(first),name:'  市场西街  '}),second=b.stylePresets[0]
 assert.equal(second.name,'市场西街')
 assert.equal(second.revision,2)
 assert.equal(second.id,first.id)
 assert.equal(editStyle(b,{action:'rename',ref:ref(second),name:'市场西街'}),b)
 for(const action of ['copy','rename','update','delete'])
  assert.throws(()=>editStyle(b,{action,ref:ref(first),name:'旧方案',draft:draft()}),/修订号/)
 const c=editStyle(b,{action:'copy',ref:ref(second),name:'副本'}),copy=c.stylePresets[1]
 assert.equal(copy.revision,1)
 assert.notEqual(copy.id,second.id)
 assert.notEqual(copy.building,second.building)
 const d=editStyle(c,{action:'update',ref:ref(second),draft:input})
 assert.equal(d.stylePresets[0].id,first.id)
 assert.equal(d.stylePresets[0].revision,3)
 assert.equal(d.stylePresets[0].building.wall,'minecraft:diamond_block')
 assert.equal(d.stylePresets[1].building.wall,'minecraft:bricks')
 const e=editStyle(d,{action:'delete',ref:ref(d.stylePresets[0])})
 assert.throws(()=>resolveStyle(e,ref(d.stylePresets[0])),/已删除/)
 assert.deepEqual(e.stylePresets,[copy])
 const empty=editStyle(e,{action:'delete',ref:ref(copy)})
 assert.deepEqual(empty,base)
 for(const project of [p,b,c,d,e,empty])assert.equal(project.objects,base.objects)
 assert.equal(first.name,'街口红砖')
})

test('提取建筑读取标准层外观和室内配色，逐层覆盖与手工摆件不进入预设',()=>{
 const home=makeBuilding('home',19,64,-31,{style:'residential',floors:5,finish:'warm',rotation:270,
  doorOffset:2,floorPlans:{0:{use:'retail',facade:'loggia',finish:'industrial',partition:'minecraft:glass',
   floor:'minecraft:bricks',details:[[4,1,4,4,1,4,'minecraft:gold_block']]}}})
 const saved=structuredClone(home)
 assert.deepEqual(extractStyle(home,'职工楼'),{
  name:'职工楼',appliesTo:['residential'],building:{
   wall:home.wall,glass:home.glass,roof:home.roof,trim:'minecraft:gray_concrete',
   floor:home.floor,partition:'minecraft:white_terracotta',facade:'classic',finish:'warm'
  }
 })
 assert.deepEqual(home,saved)
 const basic=makeBuilding('mill',0,64,0)
 assert.equal(extractStyle(basic,'仓房').building.partition,basic.wall)
 assert.equal(extractStyle({...basic,autoLayout:'program'},'旧仓房').building.partition,'minecraft:polished_andesite')
 const custom={...home,partition:'minecraft:oak_planks',facade:'ribbon',trim:'stone'}
 const palette=extractStyle(custom,'灰带窗').building
 assert.equal(palette.partition,custom.partition)
 assert.equal(palette.facade,custom.facade)
 assert.equal(palette.trim,'minecraft:stone')
})

test('道路提取包含禁用路灯时的默认灯具配色，不写路线、宽度、灯距或开关',()=>{
 const old=road()
 const a=extractStyle(old,'街灯')
 assert.deepEqual(a,{name:'街灯',appliesTo:['road'],road:{
  material:old.material,sidewalkMaterial:old.sidewalkMaterial,markingMaterial:old.markingMaterial,
  lampMaterial:'minecraft:sea_lantern',poleMaterial:'minecraft:polished_basalt[axis=y]',plinthMaterial:'minecraft:polished_andesite'
 }})
 const next=extractStyle({...old,poleMaterial:'steel:column[weathered=false,axis=y]'},'钢立柱')
 assert.equal(next.road.poleMaterial,'steel:column[axis=y,weathered=false]')
 for(const kind of ['terrain','prefab'])assert.throws(()=>extractStyle({kind},'投影'),/建筑主体或道路/)
})

test('v1 没有风格字段的历史工程不会回填示例，仅改风格也能增量保存、撤销与重做',()=>{
 const p={...fresh(),objects:[road()]},old=save(p),a=create(p)
 const b=editStyle(a,{action:'rename',ref:ref(a.stylePresets[0]),name:'红砖街角'})
 const c=editStyle(b,{action:'delete',ref:ref(b.stylePresets[0])})
 assert.ok(!old.includes('stylePresets'))
 assert.equal(save(parseProject(old)),old)
 assert.equal(save(c),old)
 let snap,last
 for(const next of [p,a,b,c,b,a,p,a,b,c]){
  const delta=structuredClone(archiveDelta(last,next))
  if(last){
   assert.ok(Object.hasOwn(delta.changes,'stylePresets'))
   assert.deepEqual(delta.patch.ops,[])
  }
  const previous=snap
  snap=archiveSnapshot(snap,delta)
  if(last)assert.equal(snap.objects,previous.objects)
  const file=save(snap),opened=parseProject(file)
  assert.deepEqual(JSON.parse(file),JSON.parse(save(next)))
  assert.equal(opened.format,'mc-map-studio-1')
  assert.deepEqual(opened.stylePresets,next.stylePresets)
  assert.equal(Object.hasOwn(snap,'stylePresets'),Object.hasOwn(next,'stylePresets'))
  assert.equal(Object.hasOwn(opened,'stylePresets'),Object.hasOwn(next,'stylePresets'))
  assert.ok(!Object.hasOwn(archiveDelta(next,{...next,name:'仅改名'}).changes,'stylePresets'))
  last=next
 }
})

test('带联动的 v2 工程保存风格仍校验部件，未安装的模组状态可原样重开和修订',()=>{
 let serial=0
 const assembly=newAssembly({recipe:'cn-residence',version:1},()=>'part'+(++serial))
 const home=makeBuilding('unit',0,64,0,{style:'residential',width:25,depth:13,floors:6,assembly})
 const children=derivedPrefabs(home,{cells:0,volume:0,writes:0})
 const base={...fresh(),objects:[home,...children]}
 const first=save(base)
 assert.equal(JSON.parse(first).format,'mc-map-studio-2')
 assert.ok(!Object.hasOwn(parseProject(first),'stylePresets'))
 const p=create(base,{name:'旧城面砖',appliesTo:['residential'],building:{wall:'absent:tile[rot=2,axis=z]'}})
 const snap=archiveSnapshot(undefined,structuredClone(archiveDelta(undefined,base)))
 const wire=structuredClone(archiveDelta(base,p)),now=archiveSnapshot(snap,wire)
 assert.equal(now.objects,snap.objects)
 const saved=save(now),opened=parseProject(saved)
 assert.equal(opened.format,'mc-map-studio-2')
 assert.deepEqual(opened.objects,parseProject(first).objects)
 assert.equal(opened.stylePresets[0].building.wall,'absent:tile[axis=z,rot=2]')
 assert.equal(save(opened),saved)
 const fixed=editStyle(opened,{action:'update',ref:ref(opened.stylePresets[0]),draft:draft()})
 assert.equal(fixed.stylePresets[0].revision,2)
 assert.equal(fixed.stylePresets[0].building.wall,'minecraft:bricks')
 const broken=JSON.parse(saved)
 broken.objects[1].x++
 assert.throws(()=>parseProject(JSON.stringify(broken)),/联动/)
})

test('风格字段仅允许外观参数，拒绝无效名称、空适用范围、坏枚举及恶意方块状态',()=>{
 const p=fresh(),before=save(p)
 for(const bad of [
  {id:'overwrite'},{revision:99},{name:''},{name:'   '},{name:'一'.repeat(81)},{name:'旧\n街'},
  {appliesTo:[]},{appliesTo:['shop','shop']},{appliesTo:['terrain']},{appliesTo:['road']},
  {building:{}},{building:{finish:'blue'}},{building:{facade:'square'}},
  {building:{style:'warehouse'}},{building:{floorPlans:{}}},{building:{width:31}},
  {building:{assembly:{}}},{building:{autoLayout:'classic'}},{road:{points:[]}},{road:{lamps:true}},
  {road:{material:34}},{road:{material:'bad:id[axis=x,axis=y]'}},{road:{poleMaterial:'steel:beam[]'}},
  ...[null,42,{},'minecraft:void_air','air','cave_air[lit=true]','INVALID','./foo bar','stone[',
    'stone[facing]','stone[a=1,b]','mod:'+'x'.repeat(253)].map(wall=>({building:{wall}}))
 ])assert.throws(()=>create(p,{...draft(),...bad}),Error,JSON.stringify(bad))
 assert.equal(save(p),before)
})

test('损坏的风格列表、重复或保留编号、修订溢出在读写时都会被拦截',()=>{
 const raw=JSON.parse(save(fresh())),good=create().stylePresets[0]
 const excessive=Array.from({length:STYLE_LIMIT+1},(_,i)=>({...good,id:'p'+i}))
 for(const stylePresets of [
  null,{},[null],[good,good],excessive,
  ...[{id:'industrial-90s'},{id:'residential-00s'},{id:'../bad'},{id:''},{revision:0},
    {revision:1.1},{revision:Number.MAX_SAFE_INTEGER+1},{revision:'1'},{building:{doorOffset:4}},
    {road:{markingMaterial:'unknown:[]'}}].map(overrides=>[{...good,...overrides}])
 ]){
  assert.throws(()=>parseProject(JSON.stringify({...raw,stylePresets})))
  assert.throws(()=>save({...fresh(),stylePresets}))
 }
 const max={...good,revision:Number.MAX_SAFE_INTEGER}
 assert.throws(()=>editStyle({...fresh(),stylePresets:[max]},{action:'rename',ref:ref(max),name:'下一版'}),/修订号/)
 assert.throws(()=>create({...fresh(),stylePresets:excessive.slice(1)}),/最多/)
 for(const invalid of [null,{}, {id:good.id,revision:0}])assert.throws(()=>resolveStyle(fresh(),invalid),/风格/)
})
