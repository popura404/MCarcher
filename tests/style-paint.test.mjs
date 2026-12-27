import test from 'node:test'
import assert from 'node:assert/strict'
import {bundle} from './bundle.mjs'

const {paintStyle,styleMaterialIssues,readStyleDraft,makeBuilding,makeRoad,buildingPlan,floorLayout,
 fresh,initialView,parseProject,serialize,valid,design,bounds,proposal,auditBuilding,applyRecipe,baseBlocks}=bundle(`
 export {paintStyle,styleMaterialIssues} from './src/styles/paint'
 export {readStyleDraft} from './src/styles/data'
 export {makeBuilding,makeRoad,buildingPlan} from './engine/index.ts'
 export {floorLayout} from './engine/buildings.ts'
 export {fresh,initialView,parseProject,serialize,valid,design,bounds} from './src/model'
 export {proposal} from './src/planner'
 export {auditBuilding} from './src/building-audit'
 export {applyRecipe} from './src/architecture'
 export {baseBlocks} from './src/registry'
`)

const paint=(building,road)=>({id:'demo',name:'灰砖',revision:1,appliesTo:['residential','warehouse','shop','road'],building,road})
const scene=(...objects)=>({...fresh(),objects})
const building={wall:'minecraft:bricks',roof:'minecraft:smooth_stone',glass:'minecraft:cyan_stained_glass',
 trim:'minecraft:cut_sandstone',partition:'minecraft:white_terracotta',floor:'minecraft:polished_andesite',
 facade:'ribbon',finish:'industrial'}
const road={material:'minecraft:gray_concrete',markingMaterial:'minecraft:white_concrete',
 sidewalkMaterial:'minecraft:stone_bricks',lampMaterial:'minecraft:glowstone',
 poleMaterial:'minecraft:stripped_dark_oak_log[axis=y]',plinthMaterial:'minecraft:polished_blackstone'}
const recolor=(item,finish)=>paintStyle(item,paint({finish}))
const save=p=>serialize(p,initialView())

function cells(item,clip){
 const data=new Map()
 design([item],(x,y,z,state)=>data.set([x,y,z].join(),state),clip)
 return data
}
function sameLayout(before,after){
 assert.deepEqual(buildingPlan(after),buildingPlan(before))
 assert.deepEqual(bounds(before),bounds(after))
 for(let i=0;i<before.floors;i++)assert.deepEqual(floorLayout(before,i),floorLayout(after,i))
 const src=cells(before),dst=cells(after)
 assert.equal(src.size,dst.size)
 let differences=0
 for(const [pos,a] of src){
  const b=dst.get(pos)
  assert.ok(b)
  if(a===b)continue
  differences++
  assert.notEqual(a,'minecraft:air',pos+' 新增了陈设')
  assert.notEqual(b,'minecraft:air',pos+' 丢失了陈设')
  assert.ok(!a.includes('_door[')&&!b.includes('_door['),pos+' 改动了门')
  if(a.includes('_stairs['))assert.equal(a.split('[')[1],b.split('[')[1],pos+' 椅子或楼梯转向改变')
 }
 return differences
}

test('风格仅覆盖显式白名单，保留逐层用途、手工陈设、楼层结构和全部入口',()=>{
 const b=makeBuilding('home',-30,68,12,{style:'residential',rotation:270,width:25,depth:21,floors:5,
  crown:'garden',bay:6,use:'apartment',finish:'warm',doorOffset:3,
  floorPlans:{0:{use:'lobby',furnished:false,details:[[2,1,1,3,2,1,'minecraft:gold_block']]},
   1:{floor:'minecraft:birch_planks',facade:'frame',finish:'cool',partitionOffset:1,doorOffset:1}}})
 valid(b)
 const before=structuredClone(b)
 const injection={x:999,id:'rewrite',name:'覆盖',autoLayout:'classic',style:'warehouse',width:99,rotation:0,floors:1,
  bay:5,use:'office',split:false,doorOffset:0,crown:'plant',floorPlans:{},assembly:{},locked:true}
 const result=paintStyle(b,paint({...building,...injection}))
 assert.deepEqual(result,{...before,...building})
 assert.equal(result.floorPlans,b.floorPlans)
 assert.equal(paintStyle(result,paint(building)),result)
 assert.deepEqual(b,before)
 assert.deepEqual(buildingPlan(b),buildingPlan(result))
 assert.deepEqual(floorLayout(b,1),floorLayout(result,1))
 const gold=o=>[...cells(o)].filter(([,s])=>s==='minecraft:gold_block')
 assert.equal(gold(b).length,4)
 assert.deepEqual(gold(result),gold(b))
 assert.equal(auditBuilding(result).reachableFloors,b.floors)
 const only={...paint(building),appliesTo:['shop']}
 assert.equal(paintStyle(b,only),b)
 assert.equal(paintStyle(b,paint(undefined,road)),b)
 assert.throws(()=>readStyleDraft({name:'测试',appliesTo:['residential'],building:{autoLayout:'program'}}),/autoLayout/)
})

test('道路仅换路面、人行道、标线和灯具材质，路线、宽度、灯位及开关不变',()=>{
 const r=makeRoad('road',[{x:-25,y:64,z:10},{x:28,y:67,z:10},{x:28,y:67,z:-35}],
  {width:6,sidewalk:3,markings:true,lamps:true,lampSpacing:9,clearance:3,foundation:2})
 const changed=paintStyle(r,paint(building,{...road,points:[],width:9,sidewalk:0,markings:false,lamps:false,
  lampSpacing:3,clearance:1,foundation:0}))
 assert.deepEqual(changed,{...r,...road})
 assert.equal(changed.points,r.points)
 assert.equal(paintStyle(changed,paint(undefined,road)),changed)
 assert.equal(paintStyle(r,{...paint(undefined,road),appliesTo:['shop']}),r)
 const before=cells(r),after=cells(changed)
 assert.deepEqual([...before.keys()],[...after.keys()])
 for(const [k,v] of before)assert.equal(v==='minecraft:air',after.get(k)==='minecraft:air')
 for(const v of Object.values(road))assert.ok([...after.values()].includes(v),v)
})

test('旧工程默认内饰改色不重排，旋转、分块渲染和重新读取一致',()=>{
 for(const style of ['residential','shop','warehouse']){
  for(const rotation of [0,90,180,270]){
   const b=makeBuilding('classic',-15,64,-12,{style,floors:3,width:35,depth:23,rotation})
   const old=save(scene(b)),base=parseProject(old).objects[0]
   assert.ok(!Object.hasOwn(base,'autoLayout'))
   const cool=recolor(base,'cool'),industrial=recolor(cool,'industrial')
   assert.equal(cool.autoLayout,'classic')
   assert.equal(industrial.autoLayout,'classic')
   assert.ok(sameLayout(base,industrial)>0)
   const raw=save(scene(industrial)),project=parseProject(raw)
   assert.equal(project.format,'mc-map-studio-1')
   assert.deepEqual(project.objects[0],industrial)
   assert.deepEqual(cells(project.objects[0]),cells(industrial))
   const clip={minX:-10,maxX:2,minY:68,maxY:74,minZ:-8,maxZ:4}
   const all=cells(industrial)
   for(const [key,state] of cells(project.objects[0],clip))assert.equal(state,all.get(key))
   const back=recolor(industrial,'auto')
   assert.ok(!Object.hasOwn(back,'autoLayout'))
   assert.deepEqual(cells(back),cells(base))
   assert.equal(save(scene(base)),old)
  }
 }
})

test('已生成的功能房间切回默认色仍使用原布局，单层配色继续优先',()=>{
 const b=makeBuilding('office',0,64,0,{style:'residential',use:'auto',finish:'industrial',width:21,depth:25,
  floors:4,floorPlans:{1:{finish:'cool'},2:{finish:'auto'},3:{use:'library',finish:'warm'}}})
 const next=recolor(b,'auto')
 assert.equal(next.autoLayout,'program')
 assert.equal(next.floorPlans,b.floorPlans)
 assert.ok(sameLayout(b,next)>0)
 const upper={...bounds(b),minY:b.y+5}
 assert.deepEqual(cells(b,upper),cells(next,upper))
 const back=recolor(next,'industrial')
 assert.deepEqual(back,b)
 assert.deepEqual(cells(back),cells(b))
 const mixed=makeBuilding('mixed',0,64,0,{...b,use:'meeting',floorPlans:{1:{use:'auto'}}})
 const changed=recolor(mixed,'auto')
 assert.equal(changed.autoLayout,'program')
 sameLayout(mixed,changed)
 const fullyExplicit=makeBuilding('manual',0,64,0,{...b,use:'meeting',floorPlans:{1:{finish:'warm'}}})
 assert.ok(!Object.hasOwn(recolor(fullyExplicit,'auto'),'autoLayout'))
})

test('联动住宅风格保持承接关系和 v2 工程兼容，直接手动改用途或配色恢复原有模式',()=>{
 const add={type:'building.add',style:'residential',x:10,y:64,z:5,floors:4,width:25,depth:13,assembly:{recipe:'cn-residence',version:1}}
 const [root,...parts]=proposal(JSON.stringify({operations:[add]}),fresh()).objects
 const next=paintStyle(root,paint(building))
 assert.equal(root.assembly,next.assembly)
 for(const p of parts)assert.equal(paintStyle(p,paint(building,road)),p)
 const p=parseProject(save(scene(next,...parts)))
 assert.equal(p.format,'mc-map-studio-2')
 assert.deepEqual(p.objects[0].assembly,root.assembly)
 assert.equal(p.objects[0].autoLayout,'classic')
 const edit=set=>proposal(JSON.stringify({operations:[{type:'edit',id:next.id,set}]}),p).objects[0]
 assert.equal(edit({roof:'bricks'}).autoLayout,'classic')
 assert.equal(edit({finish:'cool'}).autoLayout,undefined)
 assert.equal(edit({use:'retail'}).autoLayout,undefined)
 assert.equal(applyRecipe(next,'garden').autoLayout,undefined)
 assert.throws(()=>edit({autoLayout:'program'}),/autoLayout/)
 const json=JSON.parse(save(p))
 json.objects[0].autoLayout='broken'
 assert.throws(()=>parseProject(JSON.stringify(json)),/自动陈设/)
})

test('材料检查覆盖省略属性、合法模组、原版默认值和受限 Forge 目录',()=>{
 const mod={id:'foundry:panel',defaultState:'foundry:panel[finish=matte,waterlogged=false]',
  properties:{finish:['matte','glossy'],waterlogged:['true','false']},blockEntity:false}
 const preset=paint({...building,wall:'foundry:panel[finish=glossy]'},road)
 const aliasOnly={...fresh(),catalog:{blocks:[],names:{[mod.id]:'机房墙板'},aliases:[mod.id],hints:{[mod.id]:mod.defaultState}}}
 const missing=styleMaterialIssues(aliasOnly,preset)
 assert.deepEqual(missing.map(i=>[i.code,i.field,i.state]),[['missing','wall','foundry:panel[finish=glossy]']])
 assert.match(missing[0].message,/外墙.*foundry:panel/)
 const registered={...fresh(),catalog:{blocks:[...baseBlocks,mod],names:{}}}
 assert.deepEqual(styleMaterialIssues(registered,preset),[])
 const restricted={...fresh(),catalog:{blocks:[mod],names:{}}}
 assert.equal(styleMaterialIssues(restricted,paint({floor:'stone'}))[0].code,'missing')
 const invalid=styleMaterialIssues(registered,paint({
  roof:'foundry:panel[finish=red]',wall:'foundry:panel[wet=true]',floor:'foundry:panel[waterlogged=true]'
 },{poleMaterial:'minecraft:oak_log[axis=x,axis=y]',markingMaterial:'gray_concrete[]'}))
 assert.deepEqual(Object.fromEntries(invalid.map(i=>[i.field,i.code])),{
  roof:'invalid',wall:'invalid',floor:'unsafe',poleMaterial:'invalid',markingMaterial:'invalid'
 })
 assert.deepEqual(styleMaterialIssues(fresh(),paint({
  wall:'stone',floor:'smooth_stone_slab[type=double]',glass:'glass_pane',roof:'smooth_quartz',trim:'stripped_spruce_log[axis=z]'
 },{lampMaterial:'lantern[hanging=false]',poleMaterial:'oak_fence',material:'stone_bricks',
  sidewalkMaterial:'smooth_stone',markingMaterial:'sea_lantern',plinthMaterial:'polished_andesite'})),[])
})

test('所有风格材质字段分别阻止缺失、错误状态、方块实体、重力方块和通行风险',()=>{
 const issues=styleMaterialIssues(fresh(),paint({
  wall:'minecraft:air',glass:'minecraft:iron_door',roof:'minecraft:yellow_concrete_powder',
  trim:'forge_mod:missing',floor:'minecraft:oak_slab',partition:'minecraft:chest'
 },{
  material:'minecraft:lava',sidewalkMaterial:'minecraft:water',markingMaterial:'minecraft:oak_stairs',
  lampMaterial:'minecraft:lantern[hanging=true]',poleMaterial:'minecraft:oak_log[axis=unknown]',plinthMaterial:'minecraft:sand'
 }))
 assert.equal(issues.length,12)
 assert.deepEqual(issues.filter(i=>i.code==='missing').map(i=>i.field),['trim'])
 assert.deepEqual(issues.filter(i=>i.code==='invalid').map(i=>i.field),['poleMaterial'])
 assert.equal(issues.filter(i=>i.code==='unsafe').length,10)
 assert.equal(new Set(issues.map(i=>i.field)).size,12)
 const fake={...fresh(),catalog:{blocks:[{id:'minecraft:chest',defaultState:'minecraft:chest',properties:{},blockEntity:false}],names:{}}}
 assert.equal(styleMaterialIssues(fake,paint({wall:'chest'}))[0].code,'unsafe')
 for(const state of ['air','cave_air','void_air','structure_void','barrier','fire','cobweb','oak_pressure_plate',
  'water[level=0]','oak_stairs[waterlogged=true]','redstone_wire','gravel','oak_door','white_carpet','magma_block']){
  const [issue]=styleMaterialIssues(fresh(),paint(undefined,{sidewalkMaterial:state}))
  assert.equal(issue?.code,'unsafe',state)
 }
})
