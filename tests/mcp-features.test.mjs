import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {bundle} from './bundle.mjs'
import {tools} from '../mcp/tools.cjs'
import {check} from '../mcp/protocol.cjs'

const {buildingInfo,skillInfo,planText,trial,parseSkill,fresh,makeBuilding,makeRoad,makePrefab,proposal,
  mapInfo,objectPage,objectInfo,summary}=bundle([
  "export * from './src/agent-plan.ts'",
  "export {parseSkill} from './src/skills.ts'",
  "export {fresh} from './src/model.ts'",
  "export {makeBuilding,makeRoad,makePrefab} from './engine/index.ts'",
  "export {proposal,summary} from './src/planner.ts'"
].join('\n'))
const doc=name=>readFileSync(new URL('../skills/'+name+'/SKILL.md',import.meta.url),'utf8')
const roads=parseSkill(doc('yuushya-roads'))
const stores=parseSkill(doc('corner-shop').replace('name: corner-shop','name: qa-shop')
  .replace('metadata:','metadata:\n  private: do-not-transmit'))
const shared=[roads,stores]
const request=(name,args)=>check(args,tools.find(t=>t.name===name).inputSchema)
const skill=(name,args,docs=shared)=>{
  request(name,args.part==='exercise'?{...args,part:'template'}:args)
  return skillInfo(name,args,docs,d=>d===roads)
}
const read=(args,docs)=>skill('read_skill',{name:roads.name,...args},docs)
const list=(args={},docs)=>skill('list_skills',args,docs)

test('the public MCP schema exposes direct project tools and rejects malformed floor and skill queries before dispatch',()=>{
  assert.equal(new Set(tools.map(t=>t.name)).size,tools.length)
  const writes=tools.filter(t=>!t.annotations.readOnlyHint).map(t=>t.name)
  assert(writes.includes('apply_design')&&writes.includes('save_project')&&writes.includes('export_design'))
  assert(!tools.some(t=>['submit_design','proposal_status','check_road_lesson'].includes(t.name)))
  request('inspect_building',{id:'b'})
  request('inspect_building',{id:'b',level:47})
  for(const args of [{},{id:''},{id:'b',world:'secret'},{id:'b',level:48},{id:'b',level:-1},{id:'b',level:1.5}])
    assert.throws(()=>request('inspect_building',args))
  for(const args of [{limit:0},{limit:65},{offset:-1},{verbose:1},{query:'x'.repeat(129)},{mod:true},{category:['road']},{auto:true}])
    assert.throws(()=>request('list_skills',args))
  for(const args of [{part:'script'},{limit:12001},{offset:-1},{section:0.5},{section:'materials'},{filename:'x.md'}])
    assert.throws(()=>request('read_skill',{name:'qa',...args}))
})

test('empty or revoked shares reveal no preset list, private metadata, exercise or hint of an unshared name',()=>{
  const a=list({},[])
  assert.equal(a.total,0)
  assert.deepEqual(a.skills,[])
  assert.match(a.hint,/MCP.*--skills/)
  for(const name of [roads.name,stores.name,'unknown']){
    assert.throws(()=>read({name},[]),/未分享.*MCP.*--skills/)
    assert.throws(()=>planText({exercise:name,origin:{x:0,y:64,z:0}},[]),/未分享.*MCP.*--skills/)
  }
  assert.throws(()=>read({name:stores.name},[roads]),/未分享/)
  assert.doesNotMatch(JSON.stringify(list({verbose:true},[roads])),/qa-shop/)
  assert.doesNotMatch(JSON.stringify(read({name:stores.name,part:'full'})),/do-not-transmit/)
})

test('skill discovery respects author labels, optional descriptions and paging rather than installed material names',()=>{
  assert(roads.guide.includes('doomsday_decoration:cement'))
  assert.equal(list({mod:'doomsday_decoration'}).total,0)
  assert.deepEqual(list({category:'road',query:'像素小镇 沥青',mod:'yuushya'}).skills.map(d=>d.name),[roads.name])
  assert.deepEqual(list({category:'整栋建筑',mod:'vanilla'}).skills.map(d=>d.name),[stores.name])
  const head=list({offset:0,limit:1}),tail=list({offset:1,limit:1,verbose:true})
  assert(head.hasMore&&head.skills[0].builtIn)
  assert(!('description' in head.skills[0]))
  assert(!tail.hasMore&&!tail.skills[0].builtIn)
  assert.equal(tail.skills[0].description,stores.description)
  assert(!list({},[{...roads}]).skills[0].builtIn)
})

test('reserved scope words can also be literal author labels, without implying any installed mod',()=>{
  const custom=parseSkill('---\nname: custom\nmetadata:\n  mapstudio-category: all\n  mapstudio-mods: modded,unmarked,all\ndescription: 手动标注\n---\n正文')
  const docs=[...shared,custom]
  assert.equal(list({category:'all',mod:'all'},docs).total,3)
  assert.equal(list({mod:'modded'},docs).total,2)
  assert.equal(list({mod:'unmarked'},docs).total,0)
  for(const mod of ['=all','=modded','=unmarked']){
    assert.deepEqual(list({mod},docs).skills.map(d=>d.name),['custom'])
    assert.deepEqual(list({category:'=all',mod},docs).skills.map(d=>d.name),['custom'])
  }
  assert.equal(list({category:'=all'},docs).total,1)
  assert.equal(list({category:'=all'},shared).total,0)
})

test('chapter, exercise and full reads are independently bounded and preserve section text',()=>{
  const outline=read({part:'outline',offset:1,limit:1})
  assert(outline.hasMore)
  assert.deepEqual(outline.sections.map(s=>s.index),[1])
  const section=outline.sections[0].index
  const a=read({part:'guide',section,limit:24}),b=read({section,offset:a.nextOffset})
  assert.equal(a.nextOffset,24)
  assert.equal(a.markdown+b.markdown,read({section}).markdown)
  assert.match(b.markdown,/yuushya:asphalt/)
  assert.doesNotMatch(b.markdown,/画出路面/)
  assert.equal(read({}).markdown,roads.guide)
  assert.deepEqual(JSON.parse(read({part:'exercise',limit:12000}).markdown),JSON.parse(roads.example))
  assert.equal(read({part:'full',limit:12000}).markdown,roads.body)
  assert.throws(()=>read({part:'exercise',section:1}),/仅指南/)
  assert.throws(()=>read({section:1024}),/outline/)
})

test('only visible parametric buildings have floor plans, with identical errors for missing and hidden objects',()=>{
  const p=fresh()
  const b=makeBuilding('visible',10,64,-10,{style:'residential',name:'C:/private/NAME.mcs',locked:true})
  p.objects=[b,{...b,id:'hidden',hidden:true},makeRoad('road',[]),makePrefab('prefab',0,0,0,{name:'SECRET'})]
  const get=(id,level)=>buildingInfo(p,{id,level})
  const summary=get('visible')
  assert(!('plan' in summary))
  assert.doesNotMatch(JSON.stringify(summary),/private|NAME|SECRET/)
  assert.equal(get('visible',0).plan.index,0)
  assert.throws(()=>get('visible',3),/level/)
  for(const id of ['hidden','missing','road','prefab'])assert.throws(()=>get(id,0),{
    message:'未找到可见的参数化建筑，请用 list_objects 查找 building'
  })
})

const tower=(i,overrides={})=>makeBuilding('tower'+i,i%8*20,64,Math.floor(i/8)*20,{
  style:'residential',width:17,depth:17,floors:48,
  floorPlans:Object.fromEntries(Array.from({length:48},(_,index)=>[index,{
    use:'office',finish:'industrial',facade:'ribbon',floor:'minecraft:polished_andesite',
    partition:'minecraft:light_gray_concrete',split:true,furnished:true,partitionOffset:1,doorOffset:2,
    details:[[1,1,1,1,1,1,'minecraft:stone']]
  }])),...overrides
})
const bytes=value=>Buffer.byteLength(JSON.stringify(value))

test('a 32-tower map keeps selection, general parameters and protection metadata without repeating 1,536 floor overrides',t=>{
  const p=fresh(),at={x:0,y:64,z:0}
  p.objects=Array.from({length:32},(_,i)=>tower(i))
  p.objects.unshift(tower(99,{hidden:true,name:'PRIVATE',x:0,z:0}))
  p.zones=[{minX:1,maxX:2,minY:50,maxY:70,minZ:3,maxZ:4,id:'PRIVATE',name:'PRIVATE'}]
  const args=[p,at,undefined,{'minecraft:stone':'石头'},'tower1']
  const full=summary(...args),compact=mapInfo(...args),page=objectPage(p,{limit:32})
  const local=summary(...args,'','selected')
  assert.equal(Object.keys(local.objects[0].floorPlans).length,48)
  assert(local.objects.slice(1).every(o=>o.floorPlanCount===48&&!o.floorPlans))
  assert(bytes(local)<bytes(full)/8)
  assert.equal(compact.selected,'tower1')
  assert.equal(compact.objects[0].id,'tower1')
  assert.equal(compact.objects.length,32)
  assert.equal(page.entries.length,32)
  assert(!page.hasMore)
  assert(objectPage(p,{limit:8}).hasMore)
  assert.deepEqual(compact.zones,full.zones)
  assert.deepEqual(compact.schema,full.schema)
  assert.deepEqual(compact.materials,full.materials)
  for(const [i,o] of compact.objects.entries()){
    const {floorPlans,...rest}=full.objects[i]
    assert.equal(Object.keys(floorPlans).length,48)
    assert.deepEqual(o,{...rest,floorPlanCount:48})
  }
  assert.doesNotMatch(JSON.stringify([compact.objects,page]),/floorPlans|details|PRIVATE|tower99/)
  assert.equal(mapInfo(p,at,undefined,{},'tower99').selected,null)
  const limited=mapInfo(p,at,p.zones[0],{},'tower1')
  assert.equal(limited.selected,null)
  assert.deepEqual(limited.objects.map(o=>o.id),['tower0'])
  assert(bytes(compact)<25000&&bytes(compact)<bytes(full)/12)
  assert(bytes(page)<7000)
  t.diagnostic('32 × 48 storeys, UTF-8 bytes: map '+bytes(full)+' → '+bytes(compact)+', list '+bytes(page))
})

test('read_object pages only the requested building in numeric order, including sparse high-level customizations',t=>{
  const p=fresh(),b=tower(1)
  p.objects=[b,tower(2,{hidden:true}),tower(3,{floorPlans:{47:{finish:'warm'},9:{use:'library'}}})]
  const before=structuredClone(p.objects)
  const first=objectInfo(p,{id:b.id})
  assert.equal(first.floorPlanCount,48)
  assert.equal(first.nextOffset,8)
  assert.equal(Object.keys(first.floorPlans).length,8)
  assert.doesNotMatch(JSON.stringify(first),/details|minecraft:stone/)
  assert.equal(first.floorPlans[0].detailCount,1)
  const plans={...first.floorPlans}
  let cursor=first
  while(cursor.hasMore){
    const next=objectInfo(p,{id:b.id,offset:cursor.nextOffset})
    assert(next.offset>cursor.offset)
    Object.assign(plans,next.floorPlans)
    cursor=next
  }
  const all=objectInfo(p,{id:b.id,limit:48})
  assert.equal(all.hasMore,false)
  assert.deepEqual(all.floorPlans,plans)
  assert.equal(Object.keys(plans).length,48)
  assert(bytes(first)<bytes(all)/4)
  assert.deepEqual(objectInfo(p,{id:'tower3',offset:1,limit:1}).floorPlans,{'47':{finish:'warm'}})
  assert.deepEqual(objectInfo(p,{id:'tower3',offset:99}).floorPlans,{})
  assert.throws(()=>objectInfo(p,{id:'tower2',limit:48}),/隐藏/)
  const audit=buildingInfo(p,{id:b.id}),floor=buildingInfo(p,{id:b.id,level:42})
  assert.equal(audit.levels.length,48)
  assert.deepEqual(floor.levels,[audit.levels[42]])
  assert.deepEqual(floor.plan.details,b.floorPlans[42].details)
  assert.equal(floor.plan.layout.floor,b.floorPlans[42].floor)
  assert.equal(floor.plan.layout.partition,b.floorPlans[42].partition)
  assert(bytes(floor)<bytes(audit))
  assert.deepEqual(p.objects,before)
  t.diagnostic('48-storey object bytes: whole '+bytes(all)+', first page '+bytes(first)+', single-floor inspection '+bytes(floor))
})

test('validated proposals include only concise audits of changed buildings and leave advisory findings reviewable',()=>{
  const p=fresh()
  const shop={type:'building.add',style:'shop',name:'转角书店',x:51,y:64,z:18,floors:2,width:17,depth:15,
    floorPlans:{1:{use:'office',facade:'frame',finish:'cool',details:[[2,1,1,2,2,1,'minecraft:bookshelf']]}}}
  const input=JSON.stringify({operations:[shop,{type:'structure.add',x:57,y:65,z:35,boxes:[[0,0,0,3,0,0,'minecraft:oak_planks']]}]})
  const report=trial(input,p,undefined,{})
  assert(report.valid)
  const audit=report.changed[0].audit
  assert(audit.complete&&audit.reachableFloors===2)
  assert.equal(audit.total,audit.passed)
  assert(!('audit' in report.changed[1]))
  assert.doesNotMatch(JSON.stringify(audit),/levels|details|ascii|legend/)
  p.objects=proposal(input,p).objects
  const id=p.objects[0].id
  const {plan}=buildingInfo(p,{id,level:1})
  assert.equal(plan.y,69)
  assert.equal(plan.ascii[1][2],'F')
  assert(plan.stairs.down&&plan.doors.length===3)
  // The two shelves straddle the fixed partition at Z=5. Each door keeps
  // both approach cells free, but together the shelves cut off the west rooms.
  const next={floorPlans:{1:{details:[[8,1,3,8,2,4,'minecraft:bookshelf'],[8,1,6,8,2,13,'minecraft:bookshelf']]}}}
  const edited=trial(JSON.stringify({operations:[{type:'edit',id,set:next}]}),p,undefined,{})
  assert(edited.valid)
  assert.equal(edited.changed.length,1)
  const problems=edited.changed[0].audit
  assert(problems.passed<problems.total)
  assert(problems.findings.length<=2)
  assert.match(problems.findings.join(' '),/内门/)
  assert.doesNotMatch(JSON.stringify(edited.operations),/floorPlans|details|bookshelf/)
  assert.deepEqual(buildingInfo(p,{id,level:1}).plan.details,shop.floorPlans[1].details)
})
