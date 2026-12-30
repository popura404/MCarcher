import assert from 'node:assert/strict'
import test from 'node:test'
import {check as validate} from '../mcp/protocol.cjs'
import {tools} from '../mcp/tools.cjs'
import {tools as editorTools} from '../mcp/editor-tools.cjs'
import {bundle} from './bundle.mjs'
import {context,estateSite} from './fixtures/estate.mjs'
import {parkSite} from './fixtures/park.mjs'
import {infillSite} from './fixtures/infill.mjs'

const {setPacks,validateManifest,validateGeneratorDefaults,listGenerators,resolveGenerator,districtSpec,generatorSnapshot,
 planDistrict,replanDistrict,districtProject,initialView,serialize,parseProject,treeSpecies}=bundle(`
 export {setPacks,validateManifest,validateGeneratorDefaults,listGenerators,resolveGenerator} from './world/packs.cjs'
 export {districtSpec} from './src/urban/spec'
 export {generatorSnapshot} from './src/estate/generators'
 export {planDistrict,replanDistrict} from './src/urban/plan'
 export {districtProject} from './src/urban/stage'
 export {initialView,serialize,parseProject} from './src/model'
 export {treeSpecies} from './src/streets/tree'
`)

const entry=(type,defaults)=>({type,id:type.toLowerCase(),version:1,defaults})
const generators=[
 entry('estate',{era:'nineties',estate:{building:{floors:6}}}),
 entry('wall',{estate:{wall:{style:'rail',height:4,postEvery:9}}}),
 entry('walkway',{estate:{walk:{surface:'stone',mainWidth:5,branchWidth:4}}}),
 entry('planting',{planting:{palette:'banyan',spacing:7,density:100,setback:1,heightRange:[5,14],crownRadius:5,
  avoidWindows:true,windowSight:true,allowCanopyOverWalk:false,coveragePercent:0}}),
 entry('streetFurniture',{streetFurniture:{streetscape:'shelter',furniture:false}}),
 entry('districtStyle',{fill:{era:'garden',planting:true}})
]
const manifest={format:'mcarcher-pack-2',id:'sample-planning',title:'分项规划',version:'2.1',generators}
const pack={manifest,origin:'local',digest:'b'.repeat(64),files:{},enabled:true}
const ref=g=>manifest.id+'/'+g.id+'@1'
const check=(...generators)=>validateManifest({...manifest,generators},{})

test('D01 · 同一参数包可独立引用六类生成器，快照隔离参数与版本',t=>{
 t.after(()=>setPacks([]))
 setPacks([pack])
 const list=listGenerators()
 assert.deepEqual(list.map(g=>g.type),generators.map(g=>g.type))
 for(const g of generators){
  validateGeneratorDefaults(g.defaults,g.type)
  const saved=resolveGenerator(ref(g))
  assert.deepEqual(saved,{...g,ref:ref(g),packId:manifest.id,packVersion:manifest.version,digest:pack.digest})
  const snapshot=generatorSnapshot(ref(g))
  assert.deepEqual(resolveGenerator(ref(g),snapshot),saved)
  assert.throws(()=>resolveGenerator(ref(g),[{...pack,enabled:false}]),/启用/)
 }
 list[3].defaults.planting.heightRange[0]=9
 assert.equal(resolveGenerator(ref(generators[3])).defaults.planting.heightRange[0],5)
 assert.throws(()=>validateManifest({...manifest,format:'mcarcher-pack-1'},{}))
 assert.throws(()=>check(generators[1],{...generators[2],id:generators[1].id}),/重复/)
})

test('D01 · 生成器拒绝跨域数据、位置、执行字段和未核准的选项',()=>{
 for(const g of generators){
  for(const bad of [null,{},[],{path:'sample.js'},{script:'sample.js'},{x:1,z:1},{roadId:'main'}])
   assert.throws(()=>check({...g,defaults:bad}))
  for(const bad of [{type:'constructor'},{type:'__proto__'},{type:['planting']},{version:2},{command:'start'}])
   assert.throws(()=>check({...g,...bad}))
  for(const other of generators){
   if(other===g||g.type==='estate'&&['wall','walkway'].includes(other.type))continue
   assert.throws(()=>check({...g,defaults:other.defaults}))
   assert.throws(()=>check({...g,defaults:{...g.defaults,...other.defaults}}))
  }
 }
 for(const bad of [{mainWidth:3,branchWidth:4},{branchWidth:4},{mainWidth:4},{path:'data'},{surface:'unknown'}])
  assert.throws(()=>check(entry('walkway',{estate:{walk:bad}})))
 for(const bad of [{style:'glass'},{thickness:4},{height:1},{postEvery:13},{x:0}])
  assert.throws(()=>check(entry('wall',{estate:{wall:bad}})))
 for(const bad of [null,{},[],{palette:'stone'},{density:101},{spacing:15},{setback:0},{coveragePercent:0.5},
  {crownRadius:6},{windowSight:1},{windowSight:true,avoidWindows:false},{allowCanopyOverWalk:'yes'},
  {minimumTrees:0},{clearWidth:2},{seed:17},{roadId:'main'},{promenade:true},
  ...[[4,5],[5,15],[9,8],[5],[5,7,9],['5',9],Array(2),null].map(heightRange=>({heightRange}))])
  assert.throws(()=>check(entry('planting',{planting:bad})))
 for(const bad of [{furniture:0},{streetscape:'unknown'},{railing:true},{path:'a'}])
  assert.throws(()=>check(entry('streetFurniture',{streetFurniture:bad})))
 for(const bad of [{era:'unknown'},{planting:1},{planting:{density:50}},{roadId:'main'},{maxEstates:3}])
  assert.throws(()=>check(entry('districtStyle',{fill:bad})))
 for(const g of generators.slice(3))assert.throws(()=>validateGeneratorDefaults(g.defaults))
})

test('D01 · 单选围墙或步道保持其他小区参数，手填项优先，绿化与街区生成器不可用于小区',t=>{
 t.after(()=>setPacks([]))
 setPacks([pack])
 const {project,spec}=estateSite(5)
 const raw={...spec.estate,era:'renewal',crowding:71,building:{floors:8}}
 const read=(g,fields={})=>districtSpec(project,{...spec,estate:{...raw,...fields,...(g?{generator:{ref:ref(g)}}:{})}})
 const original=read()
 for(const [g,key,manual] of [[generators[1],'wall',{height:5}],[generators[2],'walk',{surface:'brick'}]]){
  const c=read(g,{[key]:manual})
  assert.deepEqual(c.counts,original.counts)
  assert.deepEqual(c.estate,{...original.estate,[key]:{...original.estate[key],...g.defaults.estate[key],...manual},
   generator:{ref:ref(g),version:manifest.version,digest:pack.digest}})
 }
 for(const other of generators.slice(3))assert.throws(()=>read(other),/小区.*围墙.*步道/)
})

const [,,,planting,facilities,style]=generators
const request=(g,spec)=>({...spec,parameterPack:{ref:ref(g)}})
const pin=g=>({ref:ref(g),version:manifest.version,digest:pack.digest})
const streetArea={minX:-72,maxX:72,minZ:19,maxZ:79,minY:64,maxY:95}
const available=t=>{setPacks([pack]);t.after(()=>setPacks([]))}
const save=p=>serialize(p,initialView())
const run=(p,spec)=>planDistrict(context(p),spec)
const ready=c=>assert.ok(c.ready,JSON.stringify(c.issues))
const invalidPacks=[[],[{...pack,enabled:false}],[{...pack,digest:'c'.repeat(64)}],
 [{...pack,manifest:{...manifest,version:'2.2'}}]]
function bothSchemas(spec){
 const seed={revision:'r'}
 validate({...seed,...spec},tools.find(t=>t.name==='plan_district').inputSchema)
 validate({...seed,title:'分项参数',spec},editorTools.find(t=>t.name==='submit_district').inputSchema)
}

test('参数包 · 两端支持按引用或完整版本提交，目标类型、现场限制与展开优先级一致',t=>{
 available(t)
 const {project,road}=estateSite(),park=parkSite(),site=infillSite()
 const street={area:streetArea,street:{roadId:road.id,setback:7,density:75}}
 const landscape={area:park.area,landscape:park.landscape}
 const fill={area:site.area,fill:{roadId:site.fill.roadId}}
 for(const [g,raw,p] of [[planting,street,project],[facilities,street,project],[planting,landscape,park.project],[style,fill,site.project]]){
  const spec=request(g,raw),expanded=districtSpec(p,spec)
  bothSchemas(spec)
  bothSchemas({...spec,parameterPack:pin(g)})
  assert.deepEqual(expanded.parameterPack,pin(g))
  assert.deepEqual(districtSpec(p,expanded),expanded)
  for(const extra of [{digest:pack.digest},{version:manifest.version},{digest:'f'.repeat(64),version:'old'}])
   assert.throws(()=>districtSpec(p,{...spec,parameterPack:{...spec.parameterPack,...extra}}),/版本|摘要/)
  for(const bad of [{},{ref:1},{ref:ref(g),defaults:g.defaults},{ref:ref(g),path:'pack'}]){
   const input={...spec,parameterPack:bad}
   assert.throws(()=>validate({revision:'r',...input},tools.find(t=>t.name==='plan_district').inputSchema))
   assert.throws(()=>validate({revision:'r',title:'分项参数',spec:input},editorTools.find(t=>t.name==='submit_district').inputSchema))
   assert.throws(()=>districtSpec(p,input))
  }
 }
 const s=districtSpec(project,request(planting,street)).street
 assert.deepEqual([s.palette,s.spacing,s.setback,s.density,s.windowSight,s.heightRange],['banyan',7,7,75,true,[5,14]])
 assert.throws(()=>districtSpec(project,request(planting,{area:streetArea,street:{roadId:road.id}})),/退让/)
 const f=districtSpec(site.project,request(style,fill)).fill
 assert.deepEqual([f.era,f.planting],['garden',true])
 const manual=districtSpec(site.project,request(style,{...fill,fill:{...fill.fill,era:'renewal',planting:false}}))
 assert.equal(manual.fill.era,'renewal')
 assert.ok(!manual.fill.planting)
 assert.deepEqual(districtSpec(site.project,manual),manual)
 for(const [g,raw,p] of [[generators[0],street,project],[generators[1],street,project],[generators[2],landscape,park.project],
  [facilities,landscape,park.project],[style,street,project],[planting,fill,site.project],
  [facilities,{...street,street:{...street.street,paving:'bricks',pavingOnly:true}},project],
  [planting,{...street,tree:{id:'target',palette:'flame'}},project],[style,{...fill,fill:{from:'old',mode:'replay'}},site.project]])
  assert.throws(()=>districtSpec(p,request(g,raw)),/生成器|参数包/)
})

for(const mode of ['street','landscape'])
test('参数包 · '+mode+' 重算保留来源，过期候选拦截，单树换种与只换铺面不改来源',async t=>{
 available(t)
 const street=mode==='street',site=street?estateSite():parkSite(),{project}=site
 const area=street?streetArea:site.area,g=street?facilities:planting
 const raw=street?{roadId:site.road.id,density:100,palette:'camphor'}:
  {...site.landscape,coveragePercent:35,heightRange:[8,10],crownRadius:2}
 const spec=request(g,{area,[mode]:raw}),ctx=context(project),before=save(project)
 const c=await planDistrict(ctx,spec)
 ready(c)
 if(street)assert.deepEqual([c.spec.street.streetscape,c.spec.street.furniture],['shelter',false])
 else assert.deepEqual([c.spec.landscape.windowSight,c.spec.landscape.coveragePercent],[true,35])
 const edit={[mode]:{density:80}},revised=await replanDistrict(ctx,c,edit)
 ready(revised)
 assert.deepEqual(revised.spec.parameterPack,pin(g))
 assert.equal(revised.spec[mode].density,80)
 const records=street?'streets':'landscapes',saved=save(districtProject(project,revised))
 const record=parseProject(saved)[records][0]
 assert.deepEqual(record.parameterPack,pin(g))
 assert.equal(record.spec.density,80)
 assert.ok(!saved.includes('"generators"')&&!saved.includes('"documents"'))
 for(const packs of invalidPacks){
  setPacks(packs)
  assert.equal(save(parseProject(saved)),saved)
  assert.throws(()=>districtProject(project,c),/生成器|参数包|版本/)
  assert.throws(()=>districtProject(project,revised),/生成器|参数包|版本/)
  await assert.rejects(replanDistrict(ctx,c,edit),/生成器|参数包|版本/)
  assert.equal(save(project),before)
 }
 setPacks([pack])
 const p=parseProject(saved),id=record.links.find(l=>l.key.startsWith('tree-')).id
 const old=treeSpecies(p.objects.find(o=>o.id===id)),palette=old==='flame'?'banyan':'flame'
 const single=await run(p,{area,[mode]:record.spec,tree:{id,palette}})
 ready(single)
 const after=parseProject(save(districtProject(p,single)))
 assert.deepEqual(after[records][0],record)
 if(street){
  const paving=await run(after,{area,street:{roadId:raw.roadId,paving:'bricks',pavingOnly:true}})
  ready(paving)
  assert.deepEqual(parseProject(save(districtProject(after,paving))).streets[0],record)
 }
 const broken=JSON.parse(saved)
 delete broken[records][0].parameterPack.digest
 assert.throws(()=>parseProject(JSON.stringify(broken)))
})

test('参数包 · 整片风格随填充保存，缺包可重开并按展开设置只读重放，旧候选失效',async t=>{
 available(t)
 const {project,area,fill}=infillSite()
 const spec=request(style,{area,fill:{roadId:fill.roadId,maxEstates:1,maxFrontages:0,homesPerEstate:4}})
 const c=await run(project,spec)
 ready(c)
 assert.equal(c.spec.fill.era,'garden')
 assert.equal(c.spec.fill.planting,true)
 const data=save(districtProject(project,c))
 for(const packs of invalidPacks){
  setPacks(packs)
  assert.throws(()=>districtProject(project,c),/生成器|参数包|版本/)
  assert.equal(save(parseProject(data)),data)
 }
 setPacks([])
 const p=parseProject(data),[r]=p.fills
 assert.deepEqual(r.parameterPack,pin(style))
 assert.deepEqual(r.fill,c.spec.fill)
 const replay=await run(p,{area,fill:{from:r.ids[0],mode:'replay'}})
 ready(replay)
 assert.deepEqual(replay.fill.estimate,c.fill.estimate)
 assert.throws(()=>districtProject(p,replay),/重放|只读/)
 assert.equal(save(p),data)
 const broken=JSON.parse(data)
 broken.fills[0].parameterPack.ref='bad'
 assert.throws(()=>parseProject(JSON.stringify(broken)))
})
