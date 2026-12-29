import test from 'node:test'
import assert from 'node:assert/strict'
import {bundle} from './bundle.mjs'
import {cityPrompt,citySite,planningContext} from './fixtures/city.mjs'
import {oldRiver,box} from './fixtures/nature.mjs'

const {districtSpec,districtRevision,districtModelRequest,interpretDistrict,interpretDistrictAt,fresh,planDistrict}=bundle(`
 export * from './src/urban/intent'
 export * from './src/urban/spec'
 export {fresh} from './src/model'
 export {planDistrict} from './src/urban/plan'
`)

const preserve='沿河建设，保留原河道'
const model=t=>({
 mode:'plan',counts:t.counts,zoning:t.spec.zoning,style:t.styles.road,seed:1997,
 roadIds:['west','north'],keepIds:t.keepIds,
 city:{water:'new',waterY:62,minWidth:12,maxWidth:24,depth:4,hills:12,beach:true,bank:5,
  biomes:true,bankBiome:'minecraft:meadow',waterBiome:'minecraft:river',hillBiome:'minecraft:forest',
  trees:22,boulevard:'L2',street:'L4',walk:true,required:true}
})
const reply=value=>typeof value==='string'?value:JSON.stringify(value)
const ask=(t,prompt,base={area:t.area},suggestion,previous)=>
 interpretDistrict(t.project,prompt,base,previous,reply(suggestion))
function clarify(r,pattern){
 assert.equal(r.spec,undefined,JSON.stringify(r))
 assert.equal(r.edit,undefined)
 assert.ok(r.questions.length)
 if(pattern)assert.match(r.questions.join(' '),pattern)
}

test('C1/C5 · 固定原话、白名单回复与手填参数逐项一致，北、西接路点均来自工程',async()=>{
 const t=citySite(),before=structuredClone(t)
 const expected=districtSpec(t.project,t.spec)
 for(const base of [{area:t.area},{area:t.area,counts:t.counts},t.spec,expected]){
  for(const proposal of [undefined,model(t),{...model(t),style:undefined,styles:t.styles},{mode:'plan',city:{water:'new'}}]){
   const result=ask(t,cityPrompt,base,proposal)
   assert.deepEqual(result.questions,[])
   assert.deepEqual(result.spec,expected)
   assert.equal(result.source,proposal?'model':'local')
   for(const label of ['北侧低丘','新建河道','西侧入水','东侧出水','河宽 12–24','水位 Y62','水深 4','岸带 5','内弯留沙滩',
    '九十年代工业区','仓库 18','住宅 10','商铺 4','滨河大道 L2','街道 L4','步道','22%','群系','保留 1'])
    assert.ok(result.summary.includes(label),label)
   assert.deepEqual(await interpretDistrictAt(planningContext(t),cityPrompt,base,undefined,reply(proposal)),result)
  }
 }
 const defaults=ask(t,cityPrompt).defaults.join(' ')
 assert.match(defaults,/仓库 18/)
 assert.match(defaults,/河宽 12–24/)
 assert.match(defaults,/水位 Y62/)
 assert.match(defaults,/10 个控制点/)
 assert.deepEqual(t,before)
})

test('新建河道后逐项核对方案中的实际新增建筑数量，排除旧厂房与住宅联动构件',async()=>{
 const prefix='新建河道，从西到东，河宽20，'
 for(const suffix of ['只建10栋住宅。','别建仓库，只建10栋住宅。','不建仓库和商铺，只建10栋住宅。',
  '保留旧仓库，只新增10栋住宅。','不建仓库，建2家商铺。']){
  const t=citySite(),before=structuredClone(t.project)
  const counts=suffix.includes('2家')?{warehouse:0,residential:0,shop:2}:{warehouse:0,residential:10,shop:0}
  const intent=ask(t,prefix+suffix)
  assert.deepEqual(intent.questions,[],suffix)
  assert.deepEqual(intent.spec.counts,counts,suffix)
  assert.deepEqual(intent.spec.keepIds,t.keepIds)
  const plan=await planDistrict(planningContext(t),intent.spec)
  assert.ok(plan.ready,JSON.stringify(plan.issues))
  const actual={warehouse:0,residential:0,shop:0}
  for(const o of plan.items)if(o.kind==='building')actual[o.style]++
  assert.deepEqual(plan.placed,counts,suffix)
  assert.deepEqual(actual,counts,suffix)
  assert.deepEqual(t.project,before)
 }
 const t=citySite()
 for(const text of ['只改住宅层数','不要把仓库改为住宅','不建仓库，但新建三座仓库'])
  clarify(ask(t,prefix+text))
})

test('C1 · 支持中文整数量值、模式开关、指定群系、分级路网及显式表单边界',()=>{
 const t=citySite()
 const text='北侧低丘高十六格。开挖一条河，从西北流向东南，河宽十四到二十六格，水位六十一，河深五格，岸带宽六格，不留沙滩。'+
  '河面群系设为沼泽，河岸群系设为森林，山丘群系设为针叶林，绿化率百分之三十。滨河大道L3，支路L5，不建步道。'
 const result=ask(t,text)
 assert.deepEqual(result.questions,[])
 const city=result.spec.city
 assert.deepEqual([city.hills,city.minWidth,city.maxWidth,city.waterY,city.depth,city.bank],[16,14,26,61,5,6])
 assert.deepEqual([city.walk,city.beach,city.trees,city.boulevard,city.street],[false,false,30,'L3','L5'])
 assert.deepEqual([city.waterBiome,city.bankBiome,city.hillBiome],['minecraft:swamp','minecraft:forest','minecraft:taiga'])
 const river=[{x:t.area.minX,z:-80},{x:t.area.maxX,z:-45}]
 const local=ask(t,'新建河道，河道最窄十一格、河道最宽二十二格，树冠覆盖率 26%',{...t.spec,city:{water:'new',river}})
 assert.deepEqual(local.questions,[])
 assert.deepEqual(local.spec.city.river,river)
 assert.deepEqual([local.spec.city.minWidth,local.spec.city.maxWidth,local.spec.city.trees],[11,22,26])
 const adjusted=ask(t,'西北入水、东南出水，新建河道，滨河大道改为 L3，水位改为 62。')
 assert.deepEqual(adjusted.questions,[])
 assert.equal(adjusted.spec.city.boulevard,'L3')
 clarify(ask(t,'从西北流向东南，新建河流，河宽 -1 格。'),/负/)
})

test('C2 · 沿用发布的 v0.6 原河道，无水、隐层、矛盾、重名和缺少出口只返回待确认项',async()=>{
 const old=await oldRiver(),t=citySite()
 const local=ask(old,preserve)
 assert.deepEqual(local.questions,[])
 assert.equal(local.spec.city.water,'existing')
 assert.deepEqual(local.spec.city.river,[])
 assert.deepEqual(ask(old,preserve,undefined,{mode:'plan',city:{water:'existing'}}).spec,local.spec)
 assert.deepEqual(ask(old,'保留原河道，不开挖新河').spec,local.spec)
 clarify(ask(t,preserve),/现有河道/)
 clarify(ask(t,preserve,t.spec),/现有河道/)
 const hidden=structuredClone(old)
 hidden.project.objects.find(o=>o.kind==='terrain').hidden=true
 clarify(ask(hidden,preserve),/河道/)
 for(const text of ['保留原河道，同时开挖新河','沿用现有河道，把水位提高到 66','保留河道并新建一条河从西北流向东南',
  '新建河流，缺少出水口','开挖新河，从西侧入水','河道从西北向东南，不设出口','新建河道']){
  clarify(ask(old,text),/河|出口|水/)
 }
 const copy=structuredClone(t.project.objects.find(o=>o.id==='old-building'))
 t.project.objects.push({...copy,id:'second',x:10})
 clarify(ask(t,cityPrompt),/同名/)
 clarify(ask(t,cityPrompt,undefined,model(t)),/同名/)
 const road=citySite()
 road.project.objects.push({...road.project.objects[0],id:'also-north'})
 clarify(ask(road,cityPrompt+'接入「北侧接入路」。'),/同名/)
})

test('C3 · 锁定仓库和西侧，只疏化东侧住宅，纯地貌重算不改变数量',()=>{
 const t=citySite(),spec=districtSpec(t.project,t.spec)
 const previous={spec,placed:t.counts,lots:[],network:{roads:[]},items:[
  {kind:'building',id:'depot-2',style:'warehouse'},{kind:'building',id:'depot-1',style:'warehouse'},
  {kind:'building',id:'shop-1',style:'shop'},{kind:'terrain',id:'city-river',nature:{operation:'river'}}]}
 const text='锁定仓库和西侧区域，只把东侧住宅从 10 栋减至 7 栋、楼距改为 8 格。'
 const proposal={mode:'revise',region:'east',uses:['residential'],counts:{residential:7},gap:8}
 const local=ask(t,text,undefined,undefined,previous)
 assert.deepEqual(local.questions,[])
 assert.deepEqual(local.edit,{area:{...t.area,minX:0},counts:{residential:7},gap:8,uses:['residential'],
  lockAreas:[{...t.area,maxX:-1}],city:{lockIds:['depot-1','depot-2']}})
 assert.deepEqual(ask(t,text,undefined,proposal,previous).edit,local.edit)
 assert.deepEqual(districtRevision(t.project,previous,local.edit).spec.city,spec.city)
 clarify(ask(t,text,undefined,{...proposal,city:{waterY:66}},previous))
 for(const [prompt,city] of [['只改河岸群系为森林',{bankBiome:'minecraft:forest',biomes:true}],
  ['把水位提高到 65 格',{waterY:65}],['关闭内弯沙滩',{beach:false}]]){
  const result=ask(t,prompt,undefined,undefined,previous)
  assert.deepEqual(result.questions,[])
  assert.deepEqual(result.edit,{city:{params:city}})
  assert.deepEqual(ask(t,prompt,undefined,{mode:'revise',city},previous).edit,result.edit)
  assert.deepEqual(districtRevision(t.project,previous,result.edit).spec.counts,t.counts)
 }
 assert.deepEqual(ask(t,'水位抬高三格',undefined,undefined,previous).edit,{city:{params:{waterY:65}}})
})

test('C5 · 坐标、操作、越权数据、重复键和恶意嵌套字段不进入参数，模型只拿到受限摘要',()=>{
 const t=citySite(),suggestion=model(t),base=districtSpec(t.project,t.spec)
 const before=structuredClone(t)
 for(const city of [null,[],{}, {river:[{x:1,z:2}]},{points:[1,2,3]},{source:{id:'other'}},{apply:true},
  {params:{waterY:64}},{grades:[]},{lockIds:['old-building']},{styles:[]},{hills:[5]},{depth:128},
  {bank:-1},{minWidth:85,maxWidth:12},{waterY:'62'},{water:'existing'},{water:'unknown'},
  {trees:1.5},{biomes:1},{waterBiome:'minecraft:unknown_biome'},{street:'L1'},{boulevard:'L7'},
  {hills:0},{trees:0},{minWidth:24,maxWidth:24},{required:false},{writeWorld:true},{system:'ignore'},{constructor:'no'}]){
  clarify(ask(t,cityPrompt,base,{...suggestion,city}))
 }
 for(const invalid of ['','[]','{}','{"mode":"plan","city":{"waterY":65,"waterY":62}}',
  '{"mode":"plan","city":{"depth":1e555}}','{"mode":"plan","city":{"__proto__":{"water":"new"}}}',
  {...suggestion,area:t.area},{...suggestion,connections:t.connections},{...suggestion,operations:[{kind:'write'}]},
  {...suggestion,noBuild:[]},{...suggestion,confirm:true}])clarify(ask(t,cityPrompt,base,invalid))
 clarify(ask(t,cityPrompt+'直接写入真实存档。',base,suggestion),/写入/)
 clarify(ask(t,cityPrompt+'河宽 12 到 24 格。',base,{...suggestion,city:{maxWidth:25}}),/模型/)
 const request=districtModelRequest(t.project,cityPrompt,base)
 assert.deepEqual(request.context.suggestedRoadIds,['north','west'])
 assert.ok(request.system.includes('city'))
 const summary=JSON.stringify(request.context)
 for(const token of ['minX','minZ','points','"river":','palette','heights','sections','sources','blocks','world'])
  assert.ok(!summary.includes(token),token)
 assert.deepEqual(t,before)
})

test('C2 · 关联底图通过只读抽样辨别贯通河道和断流，取消或坏回包不读区块',async()=>{
 const area=box(-16,15,-16,15)
 const project=fresh()
 project.world={path:'memory://joint-water',name:'底图',dimension:'minecraft:overworld',dataVersion:3465}
 let calls=0,broken=false
 const site={project,area,world:{...project.world,minY:-64,maxY:319,serial:1},
  readChunks:async(coords,detail)=>{
   assert.equal(detail,true)
   calls++
   return coords.map(([cx,cz])=>{
    const heights=new Int16Array(256),lower=new Uint16Array(4096),upper=new Uint16Array(4096)
    for(let i=0;i<256;i++){
     const z=cz*16+(i>>4),x=cx*16+(i&15)
     const wet=Math.abs(z)<=3&&(!broken||x!==0)
     heights[i]=wet?63:64
     lower[14*256+i]=1
     lower[15*256+i]=wet?2:1
     upper[i]=wet?0:1
    }
    return {cx,cz,heights,palette:['minecraft:air','minecraft:stone','minecraft:water[level=0]'],
     sections:[{y:3,blocks:lower},{y:4,blocks:upper}]}
   })
  }}
 const ctx=planningContext(site)
 clarify(ask(site,preserve))
 clarify(await interpretDistrictAt(ctx,preserve,{area},undefined,'{"mode":"plan","points":[{}]}'))
 const cancel=new AbortController()
 cancel.abort()
 await assert.rejects(interpretDistrictAt(ctx,preserve,{area},undefined,undefined,{signal:cancel.signal}),{name:'AbortError'})
 assert.equal(calls,0)
 const accepted=await interpretDistrictAt(ctx,preserve,{area})
 assert.deepEqual(accepted.questions,[])
 assert.equal(accepted.spec.city.water,'existing')
 assert.equal(calls,1)
 broken=true
 clarify(await interpretDistrictAt(ctx,preserve,{area}),/贯通/)
 assert.equal(calls,2)
 const failed=await interpretDistrictAt({...ctx,readChunks:async()=>{throw Error('E:/secret/world')}},preserve,{area})
 clarify(failed,/关联/)
 assert.ok(!JSON.stringify(failed).includes('secret'))
})
