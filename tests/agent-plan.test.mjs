import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {bundle} from './bundle.mjs'

const {planText,objectPage,objectInfo,findMaterials,trial,parseSkill,fresh,baseBlocks,makeRoad,makePrefab,pt,bounds}=bundle(
 "export * from './src/agent-plan';export {parseSkill} from './src/skills';export {fresh,pt,bounds} from './src/model';"+
 "export {baseBlocks} from './src/registry';export {makeRoad,makePrefab} from './engine/index.ts'")
const readDoc=name=>parseSkill(readFileSync(new URL('../skills/'+name+'/SKILL.md',import.meta.url),'utf8'))
const roads=readDoc('yuushya-roads'),shops=readDoc('corner-shop')
const origin={x:-525,y:73,z:47}
const road=(id='road',options={})=>makeRoad(id,[pt(0,64,0),pt(20,64,0)],{name:'First Road',...options})
const edit=(id,set)=>({type:'edit',id,set})
const box=(state,x=0)=>[x,0,0,x,0,0,state]
const structure=(...boxes)=>({type:'structure.add',x:0,y:64,z:0,boxes})
const text=(...operations)=>planText({operations},[])
const stone='minecraft:stone',air='minecraft:air',asphalt='yuushya:asphalt',arrow='yuushya:road_marking_arrow_forward'
const fence='yuushya:road_fence',stripe='yuushya:white_concrete_top',other='yuushya:unregistered'
const names={[asphalt]:'沥青',[arrow]:'导向箭头',[fence]:'道路护栏',[stripe]:'白色路面',[other]:'沥青候选'}
const entry=(id,properties={})=>({id,properties,blockEntity:false,
 defaultState:id+(Object.keys(properties).length?'['+Object.entries(properties).map(([k,v])=>k+'='+v[0]).join(',')+']':'')})
const facing=['north','south','east','west'],waterlogged=['false','true']
// Small standalone registry matching the four IDs used by the repository road exercise.
function practice(){
 const blocks=[...baseBlocks,entry(asphalt),entry(arrow,{facing,waterlogged}),entry(stripe),
  entry(fence,{facing,pos:['none','left','middle','right'],waterlogged})]
 return {...fresh(),catalog:{blocks,names,hints:{[other]:other+'[wet=false]'},terms:{[asphalt]:['柏油','路面']}}}
}
function rejection(fn){
 try{fn()}catch(e){return e.message}
 assert.fail('Expected rejection')
}

test('exercise disclosure is opt-in; anchored and absolute calls are exclusive',()=>{
 const args={exercise:shops.name,origin}
 assert.equal(rejection(()=>planText(args,[roads])),rejection(()=>planText({...args,exercise:'not-there'},[roads])))
 assert.throws(()=>planText(args,[]),/分享|不存在/)
 assert.throws(()=>planText({exercise:shops.name},[shops]),/origin/)
 for(const invalid of [{},{x:1,y:64},{x:0,z:0},{...origin,x:'20'},{...origin,y:0.1},{...origin,z:NaN}])
  assert.throws(()=>planText({...args,origin:invalid},[shops]),/原点|origin/)
 assert.throws(()=>planText({},[]),/二者之一/)
 assert.throws(()=>planText({...args,operations:[]},[shops]),/二者之一/)
 assert.throws(()=>planText({operations:[],origin},[]),/绝对世界坐标/)
 const operations=[structure(box(stone))]
 assert.deepEqual(JSON.parse(planText({operations,revision:'opaque',title:'ignored'},[])),{operations})
 const guide=parseSkill('---\nname: only-guide\ndescription: 说明\n---\n仅有说明。')
 assert.throws(()=>planText({exercise:guide.name,origin},[guide]),/没有模板/)
})

test('translated vanilla shop trial returns building and canopy without mutating the project or template',()=>{
 const p=fresh(),before=structuredClone(shops)
 const input=planText({exercise:shops.name,origin},[shops])
 const {operations:[building,awning]}=JSON.parse(input)
 assert.deepEqual([building.x,building.y,building.z],[-533,73,30])
 assert.deepEqual([awning.x,awning.y,awning.z],[-529,77,45])
 assert.deepEqual(awning.boxes,JSON.parse(shops.example).operations[1].boxes)
 const report=trial(input,p,undefined,{})
 assert.equal(report.valid,true)
 assert.deepEqual(report.changed.map(d=>d.kind),['building','prefab'])
 assert.deepEqual(report.changed[1].bounds,{minX:-529,minY:77,minZ:45,maxX:-521,maxY:77,maxZ:46})
 assert.ok(report.generatedWrites>100&&report.uniqueStates>3)
 assert.equal(report.checks,undefined)
 assert.deepEqual(report.issues,[]);assert.deepEqual(report.warnings,[])
 assert.deepEqual(p,fresh());assert.deepEqual(shops,before)
})

test('registered road exercise passes all geometry checks and reveals missing names, unregistered states and broken joins',()=>{
 const p=practice()
 const input=planText({exercise:roads.name,origin},[roads])
 assert.throws(()=>trial(input,p,undefined,{},true),/未导入模组方块/)
 const missing=trial(input,fresh(),undefined,names,true)
 assert.equal(missing.valid,false)
 for(const id of [asphalt,arrow,fence,stripe])assert.ok(missing.issues.some(s=>s.includes(id)))
 const report=trial(input,p,undefined,names,true)
 assert.equal(report.valid,true);assert.deepEqual(report.issues,[])
 assert.equal(report.changed.length,3)
 assert.equal(report.generatedWrites,3750+14+12)
 assert.equal(report.checks.length,5)
 assert.ok(report.checks.every(c=>c.pass))
 assert.deepEqual(report.changed[0].bounds,{minX:-554,minY:72,minZ:42,maxX:-496,maxY:77,maxZ:52})
 const op=JSON.parse(input)
 const rails=op.operations[2].boxes
 rails[0][6]=fence+'[facing=south,pos=none]'
 const check=trial(JSON.stringify(op),p,undefined,names,true)
 assert.equal(check.valid,true)
 assert.ok(check.checks.some(s=>!s.pass&&s.detail.includes('pos=right')))
 rails[0][6]=fence+'[facing=down]'
 assert.throws(()=>trial(JSON.stringify(op),p,undefined,names),/属性|取值/)
 assert.equal(p.objects.length,0)
})

test('search separates JAR hints from registered blocks, ranks exact names and returns usable state metadata',()=>{
 const p=practice()
 const labels={[other]:'沥青候选',...names,'minecraft:chest':'箱子','doomsday_decoration:cement':'水泥'}
 const exact=findMaterials(p,labels,{query:'沥青',limit:1})
 assert.equal(exact.total,2);assert.equal(exact.hasMore,true)
 assert.equal(exact.matches[0].id,asphalt)
 assert.equal(exact.matches[0].registered,true)
 const tail=findMaterials(p,labels,{query:'沥青',offset:1,limit:1})
 assert.equal(tail.hasMore,false)
 assert.deepEqual(tail.matches,[{id:other,label:'沥青候选',registered:false,blockEntity:null,defaultState:other+'[wet=false]',properties:{}}])
 const byAlias=findMaterials(p,labels,{namespace:'yuushya',query:'像素小镇 柏油',registeredOnly:true})
 assert.deepEqual(byAlias.matches.map(m=>m.id),[asphalt])
 const byId=findMaterials(p,labels,{query:'YUUSHYA:ROAD_FENCE'})
 assert.equal(byId.matches[0].id,fence)
 assert.deepEqual(byId.matches[0].properties.pos,['none','left','middle','right'])
 assert.equal(byId.matches[0].defaultState,fence+'[facing=north,pos=none,waterlogged=false]')
 assert.equal(findMaterials(p,labels,{query:'方块小镇',registeredOnly:true}).total,4)
 assert.equal(findMaterials(p,labels,{query:'末日装饰',registeredOnly:true}).total,0)
 assert.equal(findMaterials(p,labels,{query:'末日装饰'}).total,1)
 const chest=findMaterials(fresh(),labels,{namespace:'minecraft',query:'原版 箱子'}).matches[0]
 assert.equal(chest.registered,true);assert.equal(chest.blockEntity,true)
 assert.ok(chest.defaultState.includes('facing='))
 const large=entry('city:states')
 large.properties={variant:Array.from({length:7000},(_,i)=>'v'+i)}
 p.catalog.blocks.push(large)
 const m=findMaterials(p,{'city:states':'E:/private/SECRET'},{registeredOnly:true}).matches[0]
 assert.equal(m.truncated,true);assert.deepEqual(m.properties,{})
 assert.doesNotMatch(JSON.stringify(m),/SECRET/)
})

test('trial rejects invalid properties and controls, flags block entities and missing registrations without a write',()=>{
 const p=fresh()
 const output=trial(text(structure(box('minecraft:chest'),box('minecraft:chest',1),box('minecraft:unknown',2))),p,undefined,{})
 assert.equal(output.valid,false)
 assert.equal(output.generatedWrites,3)
 assert.equal(output.uniqueStates,2)
 assert.equal(output.issues.length,2)
 assert.ok(output.issues.some(s=>s.includes('minecraft:chest')&&s.includes('方块实体')))
 assert.ok(output.issues.some(s=>s.includes('minecraft:unknown')&&s.includes('注册')))
 for(const id of ['command_block','chain_command_block','repeating_command_block','structure_block','structure_void','jigsaw'])
  assert.throws(()=>trial(text(structure(box('minecraft:'+id))),p,undefined,{}),/控制方块/)
 assert.throws(()=>trial(text(structure(box('minecraft:oak_log[axis=up]'))),p,undefined,{}),/属性|取值/)
 assert.throws(()=>trial(text(structure([0,0,0,100,100,100,stone])),p,undefined,{}),/体积过大/)
 assert.throws(()=>trial(text({type:'road.add',points:[[-20000000,64,0],[20000000,64,0]]}),p,undefined,{}),/拆分/)
 assert.throws(()=>trial(text({...structure(box(stone)),command:'not allowed'}),p,undefined,{}),/不支持字段/)
 assert.deepEqual(p,fresh())
})

test('selection and protection check occupied voxels, explicit air, road foundations and both edit footprints',()=>{
 const p=fresh()
 const cell={minX:0,maxX:0,minY:64,maxY:64,minZ:0,maxZ:0}
 p.zones=[{...cell,name:'E:/private/SECRET',id:'z'}]
 const occupied=trial(text(structure(box(stone,-1),box(stone,1))),p,undefined,{})
 assert.equal(occupied.valid,true);assert.equal(occupied.generatedWrites,2)
 for(const state of [air,stone]){
  const message=rejection(()=>trial(text(structure(box(state))),p,undefined,{}))
  assert.match(message,/保护区/);assert.doesNotMatch(message,/SECRET/)
 }
 const span={...cell,minX:-100,maxX:100,minZ:-10,maxZ:10,maxY:71}
 const route={type:'road.add',points:[[-24,64,0],[24,64,0]],width:7,sidewalk:2,foundation:1}
 assert.throws(()=>trial(text(route),fresh(),span,{}),/选区/)
 assert.throws(()=>trial(text(route),fresh(),{...span,minX:-24,minY:63},{}),/选区/)
 assert.equal(trial(text(route),fresh(),{...span,minY:63},{}).valid,true)
 const replacement=edit('road',{points:[[40,64,0],[50,64,0]]})
 p.objects=[road()]
 assert.throws(()=>trial(text(replacement),p,undefined,{}),/保护区/)
 p.zones=[{...p.zones[0],minX:46,maxX:46}]
 assert.throws(()=>trial(text(replacement),p,undefined,{}),/保护区/)
 p.zones=[]
 assert.throws(()=>trial(text(replacement),p,{...span,minX:30},{}),/选区/)
 assert.throws(()=>trial(text(replacement),p,{...span,maxX:30},{}),/选区/)
 assert.equal(trial(text(replacement),p,span,{}).valid,true)
 assert.equal(p.objects[0].points[0].x,0)
})

test('object lookup paginates exact road points and prefab states, excludes hidden objects and omits large or private data',()=>{
 const p=fresh()
 const path=Array.from({length:31},(_,i)=>pt(i-8,64,10+i))
 const long=makeRoad('long',path,{name:'Long Road',locked:true})
 const prefab=makePrefab('asset',-10,64,20,{name:'E:/private/SECRET',width:3,height:1,depth:1,
  blocks:[0,0,1,1,2,2],palette:[stone,air,'minecraft:bricks'],warnings:['SECRET']},{includeAir:true,manual:true})
 const terrain={kind:'terrain',id:'hill',name:'山坡',x:0,y:64,z:0,width:2,depth:2,min:60,max:90,
  sea:65,water:false,invert:false,material:stone,heights:Uint16Array.from([1,2,3,4])}
 p.objects=[road('invisible',{hidden:true}),long,prefab,terrain,road('road-2')]
 const filtered=objectPage(p,{kind:'road',query:'ROAD',limit:1,offset:1})
 assert.equal(filtered.total,2)
 assert.deepEqual(filtered.entries.map(o=>o.id),['road-2'])
 assert.equal(objectPage(p,{query:'LONG'}).entries[0].locked,true)
 assert.equal(objectPage(p,{query:'invisible'}).total,0)
 assert.deepEqual(objectPage(p,{offset:999}).entries,[])
 const page=objectInfo(p,{id:'long',offset:24,limit:3})
 assert.deepEqual(page.points,path.slice(24,27).map(({x,y,z})=>[x,y,z]))
 assert.equal(page.pointCount,31);assert.equal(page.pointsSampled,false);assert.equal(page.hasMore,true)
 assert.equal(objectInfo(p,{id:'long',offset:29,limit:2}).hasMore,false)
 const palette=objectInfo(p,{id:'asset',offset:1,limit:1})
 assert.deepEqual(palette.palette,[air]);assert.equal(palette.blockCount,3)
 assert.equal(palette.manual,true);assert.equal(palette.hasMore,true);assert.equal(palette.paletteSize,3)
 const info=objectInfo(p,{id:'hill'})
 assert.equal(info.min,60);assert.equal(info.max,90)
 assert.doesNotMatch(JSON.stringify([objectPage(p,{}),palette,info]),/SECRET|heights|template|warnings|blocks|invisible/)
})

test('editing preserves source objects, redacts local paths and blocks access to hidden and locked objects',()=>{
 const p=fresh(),privateName='E:/private/SECRET.mcs'
 p.objects=[road('target',{name:privateName})]
 const before=structuredClone(p)
 const input=text(edit('target',{width:5}),edit('target',{sidewalk:1,material:'minecraft:stone'}))
 const report=trial(input,p,undefined,{})
 assert.equal(report.valid,true);assert.equal(report.operations.length,2);assert.equal(report.changed.length,1)
 assert.deepEqual(report.changed[0].bounds,bounds(road('target',{width:5,sidewalk:1})))
 assert.doesNotMatch(JSON.stringify(report),/SECRET|private/)
 assert.deepEqual(p,before)
 for(const set of [{},{id:'other'},{locked:true},{hidden:true},{width:0}]){
  assert.throws(()=>trial(text(edit('target',{width:3}),edit('target',set)),p,undefined,{}))
  assert.deepEqual(p,before)
 }
 const locked={...p,objects:[road('target',{name:privateName,locked:true})]}
 const err=rejection(()=>trial(input,locked,undefined,{}))
 assert.match(err,/锁定/)
 assert.doesNotMatch(err,/SECRET/)
 const hidden={...p,objects:[road('target',{name:privateName,hidden:true})]}
 const absent=fresh()
 for(const run of [p=>objectInfo(p,{id:'target'}),p=>trial(input,p,undefined,{})]){
  const a=rejection(()=>run(hidden)),b=rejection(()=>run(absent))
  assert.equal(a,b);assert.doesNotMatch(a,/SECRET/)
 }
})

test('overlap warnings are bounded, ignore hidden objects and never publish the local project',()=>{
 const p=fresh('E:/private/SECRET')
 p.world={path:'E:/private/SECRET',name:'SECRET',dimension:'minecraft:overworld',dataVersion:3465}
 p.objects=[road('hidden',{hidden:true}),...Array.from({length:14},(_,i)=>road('candidate-'+i,{name:'E:/private/SECRET'}))]
 const report=trial(text(structure(box(stone))),p,undefined,{})
 assert.equal(report.valid,true);assert.equal(report.warnings.length,10)
 assert.ok(report.warnings.some(s=>s.includes('candidate-0')))
 assert.doesNotMatch(JSON.stringify(report),/SECRET|private|hidden/)
 assert.equal(report.generatedWrites,1)
})

test('matching and exact-name ranking use redacted object names, material labels and aliases',()=>{
 const p=practice(),secret='E:/private/PROJECT-X.mcs'
 p.objects=[road('target',{name:secret})]
 const labels={[asphalt]:secret,[fence]:'栏杆'}
 p.catalog.terms={[fence]:[secret,'公路']}
 for(const query of ['project-x','PRIVATE',secret]){
  assert.equal(objectPage(p,{query}).total,0)
  assert.equal(findMaterials(p,labels,{query}).total,0)
 }
 assert.deepEqual(objectPage(p,{query:'未命名'}).entries.map(o=>o.id),['target'])
 assert.equal(findMaterials(p,labels,{query:'未命名'}).matches[0].id,asphalt)
 assert.equal(findMaterials(p,labels,{query:'公路'}).matches[0].id,fence)
})

test('an unregistered catalog hint must be a legal state of exactly the requested block',()=>{
 const p=practice(),lookup=()=>findMaterials(p,names,{query:other}).matches[0]
 for(const hint of ['E:/private/SECRET.mcs','minecraft:stone',fence+'[facing=north]',other+'-other',
  other+'[wet=]',other+'[wet=true,wet=false]',other+'[wet=true] extra']){
  p.catalog.hints[other]=hint
  const found=lookup()
  assert.equal(found.id,other)
  assert.equal(found.registered,false)
  assert.equal(found.defaultState,null,hint)
  assert.doesNotMatch(JSON.stringify(found),/private|SECRET/)
 }
 p.catalog.hints[other]=other+'[wet=true]'
 assert.equal(lookup().defaultState,other+'[wet=true]')
 p.catalog.hints[asphalt]='E:/private/SECRET'
 assert.equal(findMaterials(p,names,{query:asphalt}).matches[0].defaultState,asphalt)
})

test('an existing crossing road lowers the practice score and emits an overlap warning; hidden roads do neither',()=>{
 const p=practice()
 const input=planText({exercise:roads.name,origin},[roads])
 const score=r=>r.checks.filter(s=>s.pass).length
 const initial=trial(input,p,undefined,names,true)
 assert.equal(score(initial),5)
 const cross=makeRoad('crossing',[pt(origin.x,origin.y,origin.z-20),pt(origin.x,origin.y,origin.z+20)],
  {name:'交叉路',width:7,sidewalk:2,material:asphalt})
 p.objects=[cross]
 const overlap=trial(input,p,undefined,names,true)
 assert.ok(overlap.warnings.some(s=>s.includes('crossing')),JSON.stringify(overlap.warnings))
 assert.ok(score(overlap)<score(initial),JSON.stringify(overlap.checks))
 assert.equal(overlap.generatedWrites,initial.generatedWrites)
 assert.equal(overlap.changed.length,3)
 assert.equal(p.objects[0],cross)
 p.objects=[{...cross,hidden:true}]
 const hidden=trial(input,p,undefined,names,true)
 assert.deepEqual(hidden.warnings,[])
 assert.deepEqual(hidden.checks,initial.checks)
})

test('shared exercises still pass through world, selection, material, field and voxel budgets',()=>{
 const validate=(op,at=origin)=>{
  const doc=parseSkill('---\nname: test\ndescription: test\n---\n~~~mapstudio\n'+
   JSON.stringify({anchor:'center',operations:[op]})+'\n~~~')
  return trial(planText({exercise:doc.name,origin:at},[doc]),fresh(),undefined,{})
 }
 assert.throws(()=>validate({...structure(box(stone)),command:'ignored'}),/不支持字段/)
 assert.throws(()=>validate(structure(box('minecraft:command_block'))),/控制方块/)
 assert.throws(()=>validate(structure([0,0,0,100,100,100,stone])),/体积过大/)
 assert.throws(()=>validate({...structure(box(stone)),x:7},{x:29999983,y:64,z:0}),/整数|边界|范围/)
 assert.throws(()=>validate({type:'prefab.add',index:0,x:0,y:0,z:0}),/投影|索引|index|整数/)
 const shop=planText({exercise:shops.name,origin},[shops])
 const p=fresh()
 const shopBox=trial(shop,p,undefined,{}).changed[0].bounds
 assert.throws(()=>trial(shop,p,shopBox,{}),/选区/)
 assert.deepEqual(p,fresh())
})

test('material paging continues after response-size limits; trial issues are capped',()=>{
 const p=fresh()
 const many=Array.from({length:7},(_,i)=>entry('city:block_'+i))
 const values=Array.from({length:3000},(_,i)=>'v'+i)
 for(const b of many){b.properties={variant:values};b.defaultState=b.id+'[variant=v0]'}
 const dict=Object.fromEntries(many.map(b=>[b.id,b.id]))
 p.catalog={blocks:many,names:dict}
 const seen=[]
 for(let n=0;n<many.length;n++){
  const page=findMaterials(p,dict,{query:'city:',offset:seen.length})
  assert.ok(page.matches.length)
  assert.equal(page.total,many.length)
  assert.ok(JSON.stringify(page.matches).length<66000)
  seen.push(...page.matches.map(b=>b.id))
  if(!page.hasMore)break
 }
 assert.deepEqual(seen,Object.keys(dict))
 const blocks=Array.from({length:40},(_,i)=>box('minecraft:no_such_block_'+i,i))
 const out=trial(text(structure(...blocks)),fresh(),undefined,{})
 assert.equal(out.valid,false)
 assert.equal(out.issues.length,24)
 assert.equal(out.generatedWrites,40)
 assert.equal(out.uniqueStates,40)
})
test('pointEdits changes long roads without resubmitting or losing sampled points',()=>{
 const p=fresh()
 const points=Array.from({length:1025},(_,i)=>pt(i*5,64,0))
 p.objects.push(makeRoad('long',points))
 const args=edit('long',{pointEdits:[{index:512,y:66,z:2},{index:1024,x:5300}]})
 const input=text(args)
 const report=trial(input,p,undefined,{})
 assert(report.valid)
 assert.match(report.operations[0],/P513 → 2560, 66, 2/)
 assert.equal(report.changed.length,1)
 const {proposal}=bundle("export * from './src/planner'")
 const after=proposal(input,p).objects[0]
 assert.equal(after.points.length,1025)
 assert.deepEqual(after.points[512],pt(2560,66,2))
 assert.deepEqual(after.points[1024],pt(5300,64,0))
 assert.deepEqual(after.points[511],points[511])
 assert.deepEqual(p.objects[0].points,points)
 for(const pointEdits of [[],[{index:0}],[{index:-1,x:2}],[{index:1025,z:1}],[{index:3,x:2.4}],[{index:4,name:'x'}],[{index:0,x:1},{index:0,y:3}],[{index:2,x:5,z:0}]]){
  assert.throws(()=>proposal(text(edit('long',{pointEdits})),p))
 }
 assert.throws(()=>proposal(text({type:'road.add',pointEdits:[{index:0,x:7}]}),p))
 assert.throws(()=>proposal(text(edit('long',{pointEdits:[{index:2,x:5}],points:[[0,1,0],[1,1,0]]})),p))
})
