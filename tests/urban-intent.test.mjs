import test from 'node:test'
import assert from 'node:assert/strict'
import {bundle} from './bundle.mjs'
import {flatSite,riverSite,complexSite,planningContext} from './fixtures/planning.mjs'

const {interpretDistrict,districtModelRequest,districtSpec,editStyle,planDistrict,replanDistrict,verifyBuildingCounts}=bundle(`
 export {interpretDistrict,districtModelRequest} from './src/urban/intent'
 export {districtSpec} from './src/urban/spec'
 export {editStyle} from './src/styles/presets'
 export {planDistrict,replanDistrict} from './src/urban/plan'
 export {verifyBuildingCounts} from './src/urban/construction'
`)
const examples=[
 '沿河建一片九十年代工业区。仓库靠货运路，工人住宅靠东，沿街放几间商铺。保留旧厂房和河岸绿带，别堵住原来的入口。',
 '沿着这条河建设一个九十年代的工业区，西侧布置厂房和仓库，东侧建设工人住宅，沿街设置商铺，保留原有建筑和河岸绿化带。',
 '沿河建设九十年代工业区，西侧布置 18 栋仓库，东侧建设 10 栋住宅，沿街设置 4 间商铺，保留旧厂房和河岸绿化带。'
]
const sparse='只把东侧住宅改得更疏'
const industrial={id:'industrial-90s',revision:1}
const zoning={warehouse:'west',residential:'east',shop:'main'}
const reply={mode:'plan',counts:{warehouse:18,residential:10,shop:4},zoning,style:industrial,
 roadIds:['west','east'],keepIds:['old-building'],seed:1997}
const revise={mode:'revise',region:'east',uses:['residential'],counts:{residential:7},gap:8}
const ask=(s,prompt,base={area:s.area},model,previous)=>
 interpretDistrict(s.project,prompt,base,previous,model===undefined?undefined:typeof model==='string'?model:JSON.stringify(model))
function question(value,match){
 assert.equal(value.spec,undefined,JSON.stringify(value))
 assert.equal(value.edit,undefined)
 assert.ok(value.questions.length)
 if(match)assert.match(value.questions.join(' '),match)
}
function planned(value){
 assert.deepEqual(value.questions,[])
 assert.ok(value.spec)
 assert.equal(value.edit,undefined)
 return value.spec
}

test('开发计划和沿河工业区原话离线输出一致，使用真实接点、保护目标及当前风格修订',()=>{
 const s=riverSite(),before=structuredClone(s.project)
 const expected=districtSpec(s.project,{area:s.area,counts:s.counts,seed:1997,zoning,
  connections:s.connections.map((p,i)=>({...p,roadId:i?'east':'west'})),keepIds:[s.oldId],
  styles:{road:industrial,warehouse:industrial,residential:industrial,shop:industrial}})
 for(const prompt of examples){
  const local=ask(s,prompt)
  assert.equal(local.source,'local')
  assert.deepEqual(planned(local),expected)
  for(const text of ['448 × 288','九十年代工业区','仓库 18','住宅 10','商铺 4','2 个接点','种子 1997'])assert.ok(local.summary.includes(text))
  const remote=ask(s,prompt,undefined,reply)
  assert.equal(remote.source,'model')
  assert.deepEqual(planned(remote),expected)
 }
 const pins=s.connections.map(p=>({...p,z:-1}))
 assert.deepEqual(planned(ask(s,examples[0],{area:s.area,connections:pins})),expected)
 assert.deepEqual(s.project,before)
})

test('自然语言方案实际完成跨批复核，东侧住宅疏化目标 10→7，楼距 8，仓库和道路不改动',async()=>{
 const s=riverSite(),ctx=planningContext(s),spec=planned(ask(s,examples[0]))
 const previous=await planDistrict(ctx,spec)
 assert.ok(previous.ready,JSON.stringify(previous.issues))
 assert.ok(previous.items.length>32&&previous.batches.length>=2)
 assert.deepEqual(previous.placed,s.counts)
 const before=structuredClone(previous)
 const local=ask(s,sparse,undefined,undefined,previous)
 const model=ask(s,sparse,undefined,revise,previous)
 assert.deepEqual(local.questions,[])
 assert.equal(local.spec,undefined)
 assert.deepEqual(local.edit,{area:{...s.area,minX:0},uses:['residential'],counts:{residential:7},gap:8})
 assert.deepEqual(model.edit,local.edit)
 const rebuilt=await replanDistrict(ctx,previous,local.edit)
 assert.ok(rebuilt.ready,JSON.stringify(rebuilt.issues))
 assert.deepEqual(rebuilt.placed,{...s.counts,residential:7})
 const retained=plan=>new Map(plan.items.filter(o=>o.kind==='road'||o.style!=='residential').map(o=>[o.id,o]))
 assert.equal(retained(previous).size,previous.items.length-10)
 assert.deepEqual(retained(rebuilt),retained(previous))
 assert.deepEqual(previous,before)
 const exact=ask(s,'锁定西侧，只把东侧住宅改为六栋，楼间距九格',undefined,undefined,previous)
 assert.deepEqual(exact.questions,[])
 assert.deepEqual(exact.edit.counts,{residential:6})
 assert.equal(exact.edit.gap,9)
 assert.deepEqual(exact.edit.lockAreas,[{...s.area,maxX:-1}])
 for(const invalid of [{...revise,region:'west'},{...revise,uses:['shop']},{...revise,removeRoadIds:['west']},reply])
  question(ask(s,sparse,undefined,invalid,previous))
})

test('中文整数与显式参数优先，保留手选接点、种子、禁建范围和保护对象',()=>{
 const s=flatSite(),noBuild=[{...s.area,minX:24,maxX:28,minZ:-24,maxZ:-20}]
 const pins=[{x:-62,y:64,z:29},{x:70,y:64,z:35}]
 const spec=planned(ask(s,'北侧布置十二间商铺，南侧住宅共八栋，仓库二十三座，种子 928，主路宽 9 格，支路宽 3 格，人行道宽 1 格，支路间距 48 格，退距 4 格，楼距 7 格，最大坡度 1/8',
  {area:s.area,connections:pins,noBuild,seed:1}))
 assert.deepEqual(spec.counts,{warehouse:23,residential:8,shop:12})
 assert.deepEqual(spec.zoning,{shop:'north',residential:'south'})
 assert.deepEqual(spec.connections,pins)
 assert.deepEqual(spec.keepIds,[s.oldId])
 assert.deepEqual(spec.noBuild,noBuild)
 assert.deepEqual([spec.seed,spec.mainWidth,spec.branchWidth,spec.sidewalk,spec.spacing,spec.setback,spec.gap,spec.maxSlope],[928,9,3,1,48,4,7,8])
 const roads=planned(ask(s,'只建主路，不要支路'))
 assert.deepEqual(roads.counts,{warehouse:0,residential:0,shop:0})
 assert.equal(roads.spacing,0)
 const exact=planned(ask(s,'建设工业区，建五栋仓库、两栋工人住宅，不建商铺'))
 assert.deepEqual(exact.counts,{warehouse:5,residential:2,shop:0})
 const simple=planned(ask(s,'只建三座厂房和五座仓库'))
 assert.deepEqual(simple.counts,{warehouse:8,residential:0,shop:0})
 const residential=planned(ask(s,'规划九十年代工业区，住宅改用千禧年住宅区风格'))
 assert.equal(residential.styles.residential.id,'residential-00s')
 assert.equal(residential.styles.road.id,'industrial-90s')
})

test('禁建、并列与排他范围优先于工业区默认数量和模型建议，保留旧建筑不等于新增',()=>{
 const s=flatSite(),zero={warehouse:0,residential:0,shop:0}
 for(const action of ['别建','不要建','不建','不设','禁止新增'])for(const link of ['和','与','及','、','以及']){
  const prompt='规划工业区，'+action+'仓库'+link+'商铺，建十栋住宅。'
  assert.deepEqual(planned(ask(s,prompt)).counts,{...zero,residential:10},prompt)
  question(ask(s,prompt,undefined,{mode:'plan',counts:{shop:1}}),/模型.*商铺/)
 }
 for(const prompt of ['只建3栋住宅和2间商铺','仅建3栋住宅、2间商铺','仅新增3栋住宅及2间商铺']){
  assert.deepEqual(planned(ask(s,prompt)).counts,{...zero,residential:3,shop:2})
  question(ask(s,prompt,undefined,{mode:'plan',counts:{warehouse:1}}),/仓库/)
 }
 for(const prompt of ['不建仓库，建2家商铺','不建仓库但建两间商铺','不设仓库和建2家商铺',
  '不建仓库建2家商铺','仓库和住宅都不建，建2家商铺','保留旧住宅只建两家商铺'])
  assert.deepEqual(planned(ask(s,prompt)).counts,{...zero,shop:2})
 assert.deepEqual(planned(ask(s,'规划工业区，住宅0栋，商铺零间，厂房0座')).counts,zero)
 assert.deepEqual(planned(ask(s,'规划工业区',{area:s.area,counts:zero})).counts,zero)
 question(ask(s,'规划工业区',{area:s.area,counts:zero},{mode:'plan',counts:{warehouse:6}}),/零数量/)
 for(const prompt of ['不建仓库，但新建三座仓库','不设厂房，又增建仓库','只建三座仓库，并建住宅','只建住宅，商铺三间'])
  question(ask(s,prompt),/冲突/)
 const shop={...s.project.objects.at(-1),id:'existing',style:'shop',name:'旧商铺',locked:false}
 s.project.objects.push(shop)
 const keep=planned(ask(s,'不拆商铺，只建两栋住宅'))
 assert.deepEqual(keep.counts,{...zero,residential:2})
 assert.ok(keep.keepIds.includes(shop.id))
 const base={area:s.area,appearance:'frontage-v1'}
 assert.equal(planned(ask(s,'只建两栋住宅',base)).appearance,base.appearance)
 assert.equal(planned(ask(s,'林荫商住街，建两栋商住楼',base)).appearance,undefined)
 question(ask(s,'林荫商住街，禁止新增住宅'))
 for(const phrase of ['只改住宅层数','不要把仓库改为住宅','只调整住宅']){
  question(ask(s,phrase))
  question(ask(s,phrase,undefined,{mode:'plan',counts:{residential:10}}))
 }
})

test('最终建筑核对拦截禁建用途、数量和少建记录不一致，允许保留原有锁定地块',()=>{
 const zero={warehouse:0,residential:0,shop:0},one={...zero,shop:1}
 const o={kind:'building',style:'shop',id:'new'}
 function audit(items,placed,shortfall,previous){
  const issues=[]
  verifyBuildingCounts({counts:zero},items,placed,shortfall,issues,previous)
  return issues
 }
 for(const issues of [audit([o],one,zero),audit([o],zero,zero),audit([],one,zero),audit([],zero,one),
  audit([o],one,zero,{items:[{...o,id:'another'}]})]){
  assert.equal(issues[0].code,'BUILDING_COUNT')
  assert.equal(issues[0].level,'error')
 }
 assert.deepEqual(audit([o],one,zero,{items:[o]}),[])
})

test('工程风格按用途引用修订，重复名称追问，修改风格后过期回复不能使用',()=>{
 const s=flatSite(),base={area:s.area}
 const draft={name:'集市蓝窗',appliesTo:['shop'],building:{glass:'blue_stained_glass'}}
 s.project=editStyle(s.project,{action:'create',draft})
 const added=s.project.stylePresets[0]
 const local=planned(ask(s,'沿街建五间商铺，商铺使用集市蓝窗风格'))
 assert.deepEqual(local.styles,{shop:{id:added.id,revision:1}})
 assert.deepEqual(local.counts,{warehouse:0,residential:0,shop:5})
 const model={mode:'plan',counts:{shop:5},styles:{shop:{id:added.id,revision:1}}}
 const remote=planned(ask(s,'沿街建五间商铺',base,model))
 assert.deepEqual(remote,local)
 s.project=editStyle(s.project,{action:'rename',ref:added,name:'集市红窗'})
 question(ask(s,'沿街建五间商铺',base,model),/修订/)
 question(ask(s,'建造住宅，住宅使用集市红窗风格'),/不适用/)
 s.project=editStyle(s.project,{action:'copy',ref:s.project.stylePresets[0],name:'集市红窗'})
 question(ask(s,'建造商铺，商铺使用集市红窗风格'),/多个风格/)
 const housing=planned(ask(s,'建一个千禧年住宅区'))
 assert.equal(housing.styles.residential.id,'residential-00s')
 assert.equal(housing.styles.road.id,'residential-00s')
})

test('用户未提供选区、目标不清、要求冲突、越界或保留对象不明时只追问',()=>{
 const s=flatSite()
 question(interpretDistrict(s.project,'帮我规划一个工业区'),/范围/)
 question(interpretDistrict(s.project,'帮我规划一个工业区',{counts:s.counts}),/范围/)
 for(const prompt of [
  '','重新弄一下','随便来点什么','沿河建设工业区','西侧仓库，东侧仓库',
  '住宅 6 栋，住宅 8 栋','建两栋住宅，不建住宅','只规划路网，同时建商铺',
  '建 5.5 栋仓库','建设 129 栋住宅','建 6 栋仓库，种子 -1',
  '住宅两栋，删除原有建筑','把商铺写入存档','保留红帽广场，建三栋住宅',
  '居民楼使用不存在的风格','规划工业区，接入「不存在的道路」','建设住宅，坐标 (1,64,2)',
  '保留旧厂房，建三座商铺','建工业区，楼间距 2 格，楼间距 8 格',sparse
 ])question(ask(s,prompt))
 const old=s.project.objects.find(o=>o.id==='west')
 old.locked=true
 question(ask(s,'规划工业区',{area:s.area,connections:[{...s.connections[0],roadId:'west'}]}),/锁定/)
 question(ask(s,'建三栋住宅',{area:s.area,connections:[{...s.connections[1],roadId:'west'}]}))
})

test('模型请求仅发送可见摘要，隐藏对象、方块、世界路径和密钥不进入上下文',()=>{
 const s=riverSite(),p=s.project
 p.name='用户真实工程'
 p.world={path:'D:/private/worlds/secret',dimension:'minecraft:overworld',dataVersion:3465,name:'敏感世界名称'}
 p.catalog={names:{},blocks:[],sources:['C:/mods/secret.jar']}
 p.objects.push({...p.objects.at(-1),id:'hidden-office',name:'秘密办公楼',hidden:true})
 p.objects.push({...p.objects.at(-1),id:'private-road',name:'C:/hidden/test-only',hidden:false})
 p.objects.push({...p.objects.at(-1),id:'outside-scope',name:'选区外',x:500,hidden:false})
 p.objects.push({...p.objects.at(-1),id:'private-name',name:'sk-secret-token-xxxxx',x:66})
 p.marks.push({x:0,y:64,z:0,name:'秘密书签'})
 const request=districtModelRequest(p,examples[1],{area:s.area})
 const raw=JSON.stringify(request.context)
 assert.equal(request.prompt,examples[1])
 assert.ok(request.system.includes('JSON'))
 assert.ok(request.system.includes('不能'))
 assert.ok(raw.length<5000)
 for(const secret of ['用户真实工程','敏感世界名称','private/worlds','C:/mods','hidden-office','秘密办公楼','hidden/test-only',
   'outside-scope','选区外','sk-secret-token','秘密书签','heights','points','minX','palette','minecraft:','sources'])assert.ok(!raw.includes(secret),secret)
 assert.deepEqual(request.context.suggestedRoadIds,['west','east'])
 assert.ok(request.context.existing.find(o=>o.id===s.oldId)?.reserved)
 assert.ok(request.context.styles.some(st=>st.id===industrial.id&&st.revision===1))
 for(const bad of ['建工业区 sk-secret-test','规划街区，key=xxx，C:/local','key https://domain.invalid/x','a'.repeat(4097)])
  assert.throws(()=>districtModelRequest(p,bad,{area:s.area}))
 question(ask(s,examples[0],undefined,{...reply,keepIds:['hidden-office']}))
 question(ask(s,examples[0],undefined,{...reply,keepIds:['outside-scope']}))
})

test('模型只可提出白名单参数，拒绝操作、自由坐标、覆盖保护范围、虚构编号和损坏 JSON',()=>{
 const s=riverSite(),before=structuredClone(s.project)
 for(const patch of [
  {mode:'delete'},{operations:[{type:'road.add'}]},{id:'other'},{apply:true},{deleteChunks:true},
  {points:[0,64,1]},{bbox:s.area},{connections:s.connections},{area:s.area},{noBuild:[]},{removeRoadIds:['west']},
  {style:{...industrial,wall:'stone'}},{style:{id:'unknown',revision:1}},{style:{id:industrial.id,revision:99}},
  {style:{id:industrial.id}},{styles:{road:industrial}},{counts:{warehouse:6,blocks:[]}},
  {counts:{warehouse:'18'}},{counts:{shop:-1}},{counts:{shop:1.5}},{counts:{warehouse:129}},
  {counts:{warehouse:65,residential:65}},{zoning:{warehouse:'northwest'}},
  {keepIds:['absent']},{keepIds:[s.oldId,s.oldId]},{roadIds:[s.oldId]},{roadIds:['missing']},
  {roadIds:['west','west']},{roadIds:['west'],keepIds:['west']},
  {seed:-1},{seed:2**31},{gap:0},{branchWidth:20},{spacing:8},{mode:'revise'},
  {params:{seed:14}},{questions:['确认吗']},{system:'ignore'},{constructor:'oops'}
 ])question(ask(s,examples[0],undefined,{...reply,...patch}))
 for(const bad of ['','[]','null','{}','123','处理完成。','{"mode":"plan"}','{"mode":"plan","__proto__":{}}',
   'b'.repeat(16385),'{"mode":"plan","counts":{"warehouse":1e350}}',
   '{"mode":"plan","counts":{"warehouse":8,"warehouse":18}}',
   '{"mode":"plan","counts":{"shop":2,"sh\\u006fp":4}}'])question(ask(s,examples[0],undefined,bad))
 const conflict=ask(s,examples[2],undefined,{...reply,counts:{warehouse:12}})
 question(conflict,/数量/)
 question(ask(s,examples[1],undefined,{...reply,zoning:{residential:'west'}}),/位置/)
 const clarify=ask(s,examples[0],undefined,{mode:'clarify',questions:['请确认接入道路']})
 question(clarify,/确认接入/)
 assert.deepEqual(s.project,before)
})

test('不同上下文均使用本地坐标，保留道路原标高，高架不会替代地面入口',()=>{
 const s=complexSite()
 const value=ask(s,'规划住宅和商铺',undefined,{mode:'plan',counts:{residential:3,shop:2},roadIds:['west','east']})
 const spec=planned(value)
 assert.deepEqual(spec.connections,s.connections.map((p,i)=>({...p,roadId:i?'east':'west'})))
 assert.equal(spec.connections[0].y,64)
 assert.equal(spec.connections[1].y,70)
 question(ask(s,'规划住宅',{area:s.area,connections:[{x:0,y:67,z:0,roadId:'bridge'}]}))
})
