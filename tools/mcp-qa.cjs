'use strict'
const {spawn}=require('node:child_process')
const {createInterface}=require('node:readline')
const assert=require('node:assert/strict')
const path=require('node:path'),fs=require('node:fs')
function client(program,profile){
 const proc=spawn(process.execPath,[program],{env:{...process.env,MAP_STUDIO_PROFILE:profile},windowsHide:true,stdio:'pipe'})
 let id=0
 const sent=new Map(),rl=createInterface({input:proc.stdout,crlfDelay:Infinity})
 const closed=new Promise(resolve=>proc.once('close',resolve))
 proc.stderr.on('data',m=>console.error('MCP stderr',m.toString().slice(0,250)))
 rl.on('line',line=>{
  const data=JSON.parse(line),pending=sent.get(data.id)
  assert.ok(pending,'unexpected reply')
  sent.delete(data.id)
  if(data.error)pending.reject(Error(data.error.message))
  else pending.resolve(data.result)
 })
 function rpc(method,params){
  const seq=++id
  return new Promise((resolve,reject)=>{
   const timer=setTimeout(()=>reject(Error('Timeout '+method)),32500)
   sent.set(seq,{resolve(v){clearTimeout(timer);resolve(v)},reject(e){clearTimeout(timer);reject(e)}})
   proc.stdin.write(JSON.stringify({jsonrpc:'2.0',id:seq,method,params})+'\n')
  })
 }
 async function init(){
  const result=await rpc('initialize',{protocolVersion:'2025-11-25',capabilities:{},clientInfo:{name:'map-studio-qa',version:'1.0.0'}})
  assert.equal(result.protocolVersion,'2025-11-25')
  proc.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n')
  const {tools}=await rpc('tools/list',{})
  assert.equal(tools.length,16)
  assert(tools.some(t=>t.name==='inspect_district'&&t.annotations.readOnlyHint))
  assert(tools.some(t=>t.name==='inspect_building'&&t.annotations.readOnlyHint))
  assert.deepEqual(tools.filter(t=>!t.annotations.readOnlyHint).map(t=>t.name),['submit_design'])
  return tools.map(t=>t.name)
 }
 async function call(name,args={},fail){
  const r=await rpc('tools/call',{name,arguments:args})
  const text=r.content.find(x=>x.type==='text').text
  if(fail){assert.equal(r.isError,true,'unexpected success on '+name);assert.match(text,fail);return text}
  if(r.isError)throw Error(name+' failed '+text)
  const parsed=JSON.parse(text)
  if(r.structuredContent)assert.deepEqual(r.structuredContent,parsed)
  assert(!/MCarcher-build|MC-Map-Studio-build|\.minecraft[\\\/]|[A-Za-z]:\\\\[^"]+\.mcs\b/i.test(text),'path leaking in '+name)
  assert.ok(parsed.revision)
  return {...parsed,image:r.content.find(x=>x.type==='image')}
 }
 return {init,call,async close(){proc.stdin.end();assert.equal(await closed,0)}}
}
// Keep all editor MCP checks runnable after a clean checkout. The optional
// example exercises live model loading, while this fixture uses only local test data.
async function makeFixture(output){
 const {bundle}=await import('../tests/bundle.mjs')
 const {sample,serialize,initialView,baseBlocks}=bundle("export {sample} from './src/sample';export {serialize,initialView} from './src/model';export {baseBlocks} from './src/registry'")
 const {metadata,region,chunk,section}=require('../world/test/fixtures.cjs')
 const dir=fs.mkdtempSync(path.join(output,'mcp-world-'))
 const p=sample()
 p.name='方块小镇 · MCP 测试'
 p.world={path:dir,name:p.name,dataVersion:3465,dimension:'minecraft:overworld'}
 fs.writeFileSync(path.join(dir,'level.dat'),metadata(p.name))
 const asphalt='yuushya:asphalt',arrow='yuushya:road_marking_arrow_forward',fence='yuushya:road_fence'
 const stripe='yuushya:white_concrete_top',cement='doomsday_decoration:cement'
 const entry=(id,properties={})=>{
  const keys=Object.keys(properties)
  const defaultState=id+(keys.length?'['+keys.map(k=>k+'='+properties[k][0]).join(',')+']':'')
  return {id,properties,defaultState,blockEntity:false}
 }
 const facing=['north','south','east','west']
 p.catalog={
  blocks:[...baseBlocks,entry(asphalt),entry(arrow,{facing}),entry(fence,{facing,pos:['none','left','middle','right']}),entry(stripe),entry(cement)],
  names:{[asphalt]:'道路沥青',[arrow]:'箭头',[fence]:'护栏',[stripe]:'过街线',[cement]:'水泥'}
 }
 p.objects[0].material=asphalt
 // A real, small Anvil region at negative X with a known asphalt surface at Y=64.
 const floor=section(4,[asphalt,'minecraft:air'],index=>Number(index>=256))
 await region(path.join(dir,'region'),-1,0,[-2,-1].map(cx=>({cx,cz:0,raw:chunk(cx,0,[floor])})))
 const file=path.join(dir,'example.mcs')
 fs.writeFileSync(file,require('node:zlib').gzipSync(serialize(p,initialView())))
 return file
}
module.exports=async function({page,action,loc,settle,shot,choose,output,root,hasStreet,errors}){
 const program=path.join(root,'mcp','editor.cjs')
 const profile=path.resolve(output,'profile')
 const bridge=key=>loc('#agentPanel [data-bridge^="'+key+'"]').click()
 const closed=()=>loc('dialog').waitFor({state:'hidden'})
 const cli=client(program,profile)
 const {call}=cli
 const snapshot=async()=>call('studio_status')
 const check=async (id,status)=>{
  const t=await call('proposal_status',{proposalId:id})
  assert.equal(t.status,status)
  return t
 }
 const launch=async()=>{
  await bridge('start')
  await loc('#agentStatus').waitFor()
 }
 const offline=async()=>call('studio_status',{},/未连接|连接已关闭|未开启/)
 const sk=key=>loc('dialog [data-skill="'+key+'"]').click()
 const lessonName='yuushya-roads'
 const share=()=>loc('[data-field=skillMCP]')
 try{
  const tools=await cli.init()
  await offline()
  if(process.argv.includes('--example')){
   assert(hasStreet,'Set STUDIO_EXAMPLES to a folder containing 方块小镇与末日装饰.mcs')
   await action('file');await loc('#menu [data-do=street]').click()
  }
  else{
   await choose(await makeFixture(output))
   await action('file');await loc('#menu [data-do=project]').click()
  }
  await page.waitForFunction(()=>document.title.includes('方块小镇'))
  await settle()
  // Preset opt-ins survive restarts of this isolated QA profile. Explicitly
  // establish the same starting state on fresh and repeated runs.
  await action('skills')
  await loc('#skillShelf').waitFor()
  if(await loc('dialog [data-skill=clear]').isEnabled())await sk('clear')
  await loc('[data-doc=yuushya-roads]').click()
  await share().check()
  await action('close');await closed()
  await action('agent')
  await loc('#agentPanel').waitFor()
  assert.match(await loc('#agentSkills').innerText(),/预设 1 份 · 个人 0 份/)
  await action('agentSkills')
  await loc('#skillShelf').waitFor()
  assert.equal(await share().isChecked(),true)
  await action('close');await closed();await action('agent')
  assert.equal(await loc('[data-field=agentImages]').isChecked(),false)
  for(const format of ['command','config','json']){
   await loc('[data-field=agentFormat]').selectOption(format)
   const code=await loc('#agentSnippet').textContent()
   assert.ok(code.includes('MAP_STUDIO_PROFILE'))
   if(format==='json'){
    const c=JSON.parse(code).mcpServers['map-studio']
    assert.deepEqual(c.args,[program])
    assert.equal(c.command,'node')
    assert.equal(c.env.ELECTRON_RUN_AS_NODE,undefined)
    assert.equal(c.env.MAP_STUDIO_PROFILE,profile)
   }
  }
  await loc('[data-field=agentFormat]').selectOption('command')
  await shot('mcp-connect')
  await launch()
  assert.equal((await snapshot()).images,false)
  await call('capture_view',{},/授权/)
  await bridge('stop')
  await loc('[data-field=agentImages]').waitFor()
  await offline()
  await loc('[data-field=agentImages]').check()
  await launch()
  await call('capture_view',{},/画布/)
  await action('close');await closed()
  const start=await snapshot(),rev=start.revision
  assert(start.linked&&start.images)
  const [map,objects,skills]=await Promise.all([
   call('read_map',{x:-15,z:3,hint:'沥青'}),
   call('list_objects',{kind:'road',limit:1}),call('list_skills')
  ])
  assert(map.schema.operations.some(o=>o.type==='structure.add'))
  assert.equal(objects.total,2)
  const road=await call('read_object',{id:objects.entries[0].id,limit:2})
  assert.equal(road.points.length,2)
  assert.equal(road.material,'yuushya:asphalt')
  await call('inspect_building',{id:road.id},/参数化建筑/)
  assert.deepEqual(skills.skills.map(s=>s.name),['yuushya-roads'])
  assert.equal(skills.skills[0].builtIn,true)
  assert(!('description' in skills.skills[0]))
  const filtered=await call('list_skills',{category:'road',mod:'yuushya',query:'沥青',verbose:true,offset:0,limit:1})
  assert.equal(filtered.total,1)
  assert(filtered.skills[0].description)
  // Cement occurs in the guide and both mods are installed. Only the author
  // label, not detected materials or local mod presence, drives this filter.
  assert.equal((await call('list_skills',{mod:'doomsday_decoration'})).total,0)
  const skill=await call('read_skill',{name:lessonName})
  assert.equal(skill.exercise,true)
  assert.ok(skill.markdown.includes('yuushya:road_fence'))
  assert(!skill.markdown.includes('mapstudio\n{'))
  const outline=await call('read_skill',{name:lessonName,part:'outline'})
  const section=outline.sections.find(s=>s.title.includes('材料校验')).index
  const first=await call('read_skill',{name:lessonName,part:'guide',section,limit:24})
  assert.equal(first.nextOffset,24)
  const rest=await call('read_skill',{name:lessonName,part:'guide',section,offset:first.nextOffset})
  assert((first.markdown+rest.markdown).includes('yuushya:asphalt'))
  assert(!(first.markdown+rest.markdown).includes('道路断面'))
  const sourcePlan=await call('read_skill',{name:lessonName,part:'exercise',limit:12000})
  assert.equal(JSON.parse(sourcePlan.markdown).operations.length,3)
  await call('read_skill',{name:'corner-shop'},/未分享.*技能与教程.*MCP/)
  // The per-session assistant selection never grants MCP access implicitly.
  const imported=path.join(output,'qa-shop.md')
  const source=fs.readFileSync(path.join(root,'skills','corner-shop','SKILL.md'),'utf8')
  fs.writeFileSync(imported,source.replace('name: corner-shop','name: qa-shop').replace('metadata:','metadata:\n  private: do-not-transmit'))
  await action('skills')
  await loc('[data-doc=yuushya-roads]').click()
  await share().uncheck()
  const disabled=await call('list_skills')
  assert.deepEqual(disabled.skills,[])
  assert.match(disabled.hint,/技能与教程.*MCP/)
  await call('validate_design',{revision:rev,exercise:lessonName,origin:{x:1,y:64,z:2}},/未分享/)
  await share().check()
  if(await page.locator('[data-doc="qa-shop"]').count()){
   await loc('[data-doc="qa-shop"]').click();await sk('remove');await action('accept')
   await loc('#skillArticle').waitFor()
  }
  await choose(imported);await sk('import');await loc('#skillEditor').waitFor()
  await action('accept');await loc('#skillArticle').waitFor()
  await loc('[data-field=skillActive]').check()
  await call('read_skill',{name:'qa-shop'},/未分享/)
  await loc('[data-field=skillMCP]').check()
  const shared=await call('read_skill',{name:'qa-shop',part:'full'})
  assert(shared.exercise)
  assert(!JSON.stringify(shared).includes('do-not-transmit'))
  const shopList=await call('list_skills',{mod:'vanilla',category:'building'})
  assert.deepEqual(shopList.skills.map(s=>[s.name,s.builtIn]),[['qa-shop',false]])
  await shot('skill-mcp')
  await loc('[data-field=skillMCP]').uncheck()
  await call('read_skill',{name:'qa-shop'},/未分享/)
  await sk('remove');await action('accept');await loc('#skillArticle').waitFor()
  await action('close');await closed()
  const tweak=await call('validate_design',{revision:rev,operations:[{type:'edit',id:road.id,set:{pointEdits:[{index:1,y:65}]}}]})
  assert(tweak.valid);assert.match(tweak.operations[0],/P2/)
  assert.deepEqual((await call('read_object',{id:road.id,limit:2})).points,road.points)
  const blocks=await call('search_blocks',{query:'像素小镇 沥青',registeredOnly:true})
  assert(blocks.matches.some(b=>b.id==='yuushya:asphalt'))
  const cement=await call('search_blocks',{query:'doomsday_decoration:cement',registeredOnly:true})
  assert.equal(!!cement.matches[0].blockEntity,false)
  const surface=await call('read_surface',{x:-15,z:3,width:5,depth:5,layer:'world'})
  assert.equal(surface.heights.length,5)
  assert(Number.isInteger(surface.heights[0][0]))
  const far=await call('read_surface',{x:999000,z:-809802,width:2,depth:2})
  assert.deepEqual(far.heights,[[null,null],[null,null]])
  const exact=await call('read_blocks',{points:[[-15,64,3],[-15,65,3],[999000,64,-809802]],layer:'world'})
  assert.equal(exact.blocks[0].state.split('[')[0],'yuushya:asphalt')
  assert.equal(exact.blocks[2].state,null)
  console.log('Read map',start.project,'visible',start.visibleObjects,road.name,exact.blocks[0],surface.heights[0])
  await loc('#toast').waitFor({state:'hidden',timeout:14000})
  const view=await call('capture_view')
  assert.equal(view.image.mimeType,'image/png')
  const png=Buffer.from(view.image.data,'base64')
  assert.equal(png.readUInt32BE(16),view.width)
  assert.equal(png.readUInt32BE(20),view.height)
  assert(view.width<=1280&&view.height<=960)
  fs.writeFileSync(path.join(output,'mcp-canvas.png'),png)
  console.log('capture_view',view.width,view.height,png.length)
  const exercise={revision:rev,exercise:'yuushya-roads',origin:{x:-65,y:64,z:85}}
  await call('validate_design',{...exercise,revision:'old'},/变化|重新/)
  await call('validate_design',{revision:rev,operations:[{type:'road.add',points:[[1,64,0],[10,64,0]],material:'minecraft:command_block'}]},/控制方块/)
  const high=await call('validate_design',{...exercise,origin:{x:0,y:319,z:0}})
  assert(!high.valid&&high.issues.some(s=>s.includes('高度')))
  const overlap=await call('validate_design',{...exercise,origin:{x:0,y:64,z:85}})
  assert(overlap.warnings.length&&overlap.checks.some(c=>!c.pass))
  const trial=await call('validate_design',exercise)
  assert(trial.valid)
  assert.equal(trial.checks.length,5)
  assert(trial.checks.every(c=>c.pass))
  const title='滨河大道南段 · 双向标线练习'
  const multi=map.objects.find(o=>o.kind==='building'&&o.floors>=2&&!o.locked)
  assert(multi,'Need one editable multi-level example')
  const before=await call('inspect_building',{id:multi.id,level:1})
  assert.equal(before.levels.length,1)
  assert.equal(before.plan.index,1)
  assert.equal(before.plan.ascii.length,multi.depth)
  const idea={revision:rev,operations:[{type:'edit',id:multi.id,set:{
    facade:'frame',crown:'garden',floorRanges:[{from:0,to:multi.floors-1,set:{finish:'warm',use:'office'}}],
    floorPlans:{0:{use:'lobby',split:false},1:{use:'meeting',split:false}}
  }}]}
  const fitout=await call('validate_design',idea)
  assert(fitout.valid,JSON.stringify(fitout.issues))
  assert(fitout.changed[0].audit.complete)
  assert.equal(fitout.changed[0].audit.reachableFloors,multi.floors)
  assert.deepEqual((await call('inspect_building',{id:multi.id,level:1})).plan,before.plan)
  console.log('Read second floor, dry-ran level range + facade and roof, draft unchanged',multi.name)
  const offer=await call('submit_design',{...exercise,title})
  assert.equal(offer.status,'pending')
  assert.equal(offer.proposalId,(await call('submit_design',{...exercise,title})).proposalId)
  assert.equal((await snapshot()).visibleObjects,start.visibleObjects)
  await action('agent')
  await shot('mcp-queue')
  await bridge('review')
  await loc('#aiReview').waitFor()
  await shot('mcp-review')
  const preview=key=>loc('#mapPreview [data-preview="'+key+'"]').click()
  // Restore the camera at preview entry, even if it moved during the earlier session.
  const beforePreview=await snapshot()
  assert(!beforePreview.previewing)
  await loc('#viewProposal').click()
  await loc('#mapPreview').waitFor()
  await settle()
  await page.waitForFunction(()=>document.getElementById('previewLoading')?.textContent==='')
  const during=await snapshot()
  assert(during.previewing)
  assert.equal(during.visibleObjects,start.visibleObjects)
  await check(offer.proposalId,'pending')
  await call('read_blocks',{points:[[-65,64,85]]},/预览|复核/)
  await call('capture_view',{},/预览|复核/)
  await shot('mcp-3d-preview')
  await preview('before');await settle()
  assert.match(await loc('#previewState').innerText(),/原设计/)
  await page.keyboard.press('q')
  await preview('map');await settle()
  await shot('mcp-map-preview')
  await preview('3d');await settle()
  await page.mouse.move(940,510);await page.mouse.down()
  await page.mouse.move(870,540,{steps:12});await page.mouse.up()
  const rotated=await snapshot()
  await page.mouse.wheel(0,-160)
  await settle()
  assert((await snapshot()).view.zoom>rotated.view.zoom)
  await page.keyboard.press('Escape')
  await loc('#aiReview').waitFor()
  await settle()
  const restored=await snapshot()
  assert(!restored.previewing)
  assert.deepEqual(restored.view,beforePreview.view)
  assert.equal(restored.revision,rev)
  assert.equal(await loc('dialog [data-field=op2]').isChecked(),true)
  await check(offer.proposalId,'pending')
  console.log('Before/after comparison, camera restore, review and draft isolation OK')
  await action('accept');await closed()
  const accepted=await check(offer.proposalId,'accepted')
  assert.equal(accepted.acceptedIds.length,3)
  const after=await snapshot()
  assert.notEqual(after.revision,rev)
  assert.equal(after.visibleObjects,start.visibleObjects+3)
  const audit=await call('check_road_lesson',{id:accepted.acceptedIds[0]})
  assert.equal(audit.checks.filter(x=>x.pass).length,5,JSON.stringify(audit.checks))
  await call('submit_design',{...exercise,title},/变化|重新/)
  await action('undo')
  assert.equal((await snapshot()).visibleObjects,start.visibleObjects)
  console.log('Human review, dedup, revision, 5/5 lesson checks, and undo OK')
  const chk=(await snapshot()).revision
  const ops=[
   {type:'building.add',style:'shop',name:'转角书店',x:51,y:64,z:18,floors:2,width:17,depth:15,
    floorPlans:{1:{use:'office',facade:'frame',finish:'cool',details:[[2,1,1,2,2,1,'minecraft:bookshelf']]}}},
   {type:'structure.add',name:'店外长凳',x:57,y:65,z:35,boxes:[[0,0,0,3,0,0,'minecraft:oak_planks']]},
   {type:'edit',id:road.id,set:{width:9}}
  ]
  const proposal=await call('validate_design',{revision:chk,operations:ops})
  const compact=proposal.changed.find(c=>c.kind==='building').audit
  assert(compact.complete&&compact.reachableFloors===2)
  assert(!('levels' in compact))
  const draft=await call('submit_design',{revision:chk,operations:ops,title:'转角书店与沿街长凳'})
  assert.deepEqual(draft.report.changed.find(c=>c.kind==='building').audit,compact)
  const parallel=await call('submit_design',{revision:chk,operations:[ops[2]],title:'拓宽滨河大道'})
  await action('agent');await bridge('review')
  await loc('dialog [data-field=op2]').uncheck()
  await loc('#viewProposal').click()
  assert.equal(await page.locator('#previewTarget option').count(),3)
  await loc('#previewTarget').selectOption('0')
  await loc('#previewCut').focus()
  for(let n=0;n<5;n++)await page.keyboard.press('ArrowLeft')
  await settle()
  assert.match(await loc('#previewHeight').innerText(),/Y ≤/)
  await shot('mcp-building-cut')
  await preview('return')
  await loc('#aiReview').waitFor()
  assert.equal(await loc('dialog [data-field=op2]').isChecked(),false)
  await action('accept');await closed()
  const partial=await check(draft.proposalId,'partial')
  assert.equal(partial.acceptedIds.length,2)
  await check(parallel.proposalId,'stale')
  const shopId=partial.acceptedIds[0]
  const building=await call('inspect_building',{id:shopId})
  assert.equal(building.reachableFloors,2)
  assert.equal(building.levels.length,2)
  assert(!('plan' in building))
  const {plan}=await call('inspect_building',{id:shopId,level:1})
  assert.equal(plan.y,69)
  assert.equal(plan.ascii.length,15)
  assert(plan.ascii.every(row=>row.length===17))
  assert.equal(plan.ascii[1][2],'F')
  assert.deepEqual(plan.details,ops[0].floorPlans[1].details)
  assert(plan.stairs.down&&plan.doors.length===3)
  await call('inspect_building',{id:shopId,level:2},/level/)
  await call('inspect_building',{id:partial.acceptedIds[1]},/参数化建筑/)
  const bench=await call('read_blocks',{layer:'design',points:[[57,65,35]]})
  assert.equal(bench.blocks[0].state,'minecraft:oak_planks')
  assert.equal((await call('read_object',{id:road.id})).width,road.width)
  const decline=await call('submit_design',{revision:partial.revision,operations:[ops[2]],title:'拓宽滨河大道'})
  await action('agent');await bridge('decline')
  await check(decline.proposalId,'declined')
  await action('close');await closed()
  await action('undo')
  assert.equal((await snapshot()).visibleObjects,start.visibleObjects)
  // Two edits to the same object are valid together, but the first part
  // alone uses a block entity. The editor must re-run validation on a subset.
  const edits=['minecraft:chest','yuushya:asphalt'].map(material=>({type:'edit',id:road.id,set:{material}}))
  const blended=await call('submit_design',{revision:(await snapshot()).revision,operations:edits,title:'路面组合修改'})
  await action('agent');await bridge('review');await loc('dialog [data-field=op1]').uncheck()
  await action('accept')
  await page.waitForFunction(()=>document.querySelector('#dialogError')?.textContent.includes('方块实体'))
  await action('close');await closed()
  await check(blended.proposalId,'pending')
  await action('refresh')
  await page.waitForFunction(()=>document.querySelector('#toast').textContent.includes('重新读取世界索引'))
  await check(blended.proposalId,'stale')
  console.log('Subset revalidation and index refresh OK')
  await action('file');await loc('#menu [data-do=new]').click()
  if(await page.locator('dialog[open] [data-do=discard]').count())await action('discard')
  await settle()
  await offline()
  assert.equal(await loc('#agentLink small').textContent(),'已关闭')
  assert(!fs.existsSync(path.join(profile,'map-studio-mcp.json')))
  // Continue with an isolated flat project, so missing Anvil chunks cannot
  // mask an actual blocker or turn into fabricated evidence of a clear path.
  await action('agent');await launch();await action('close');await closed()
  const origin=await snapshot()
  const residence={type:'building.add',style:'residential',name:'梧桐里',
   width:25,depth:13,x:-12,y:64,z:-12,floors:6,assembly:{recipe:'cn-residence',version:1}}
  const avenue={type:'road.add',name:'西街',points:[[-24,64,-50],[-24,64,50]],width:7,sidewalk:2,lamps:false}
  const wall={type:'structure.add',name:'临时围墙',x:-13,y:65,z:0,boxes:[[0,0,0,0,1,0,'minecraft:bricks']]}
  const scene=await call('submit_design',{revision:origin.revision,title:'梧桐里',operations:[residence,avenue,wall]})
  await action('agent');await bridge('review')
  assert.equal(await page.locator('#aiReview input').count(),3)
  await loc('dialog [data-field=op2]').uncheck()
  await loc('#viewProposal').click()
  assert.equal(await page.locator('#previewTarget option').count(),3)
  await preview('return')
  await action('accept');await closed()
  const placed=await check(scene.proposalId,'partial')
  assert.equal(placed.acceptedIds.length,4)
  const [home,front]=placed.acceptedIds
  const edit={type:'edit',id:home,set:{floors:3,rotation:90}}
  const reduce=await call('submit_design',{revision:placed.revision,title:'降层并转向西街',operations:[edit]})
  await action('agent');await bridge('review')
  assert.equal(await page.locator('#aiReview input').count(),1)
  await action('accept');await closed()
  const changed=await check(reduce.proposalId,'accepted')
  assert.deepEqual(changed.acceptedIds,placed.acceptedIds.slice(0,3))
  const revision=changed.revision
  const query={revision,ids:[front],radius:16}
  await call('inspect_district',{...query,revision:origin.revision},/变化|重新/)
  const walk=await call('inspect_district',query)
  assert.equal(walk.scope,'draft')
  assert.equal(walk.buildings[0].id,home)
  assert.equal(walk.buildings[0].distance,6)
  assert.equal(walk.revision,revision)
  await action('inspectDistrict')
  await loc('#districtPanel [data-status=pass]').waitFor()
  assert.match(await loc('.districtReport').innerText(),/6 步/)
  await loc('.districtResult [data-place]').click();await closed()
  const focused=await snapshot()
  assert.equal(focused.view.cut,65)
  assert.equal(focused.view.x,-12)
  await action('uncut')
  const offerWall=await call('submit_design',{revision,title:'围墙',operations:[wall,{...edit,set:{name:'梧桐里西街'}}]})
  const issue=offerWall.report.districtAudit.issues.find(i=>i.code==='ENTRY_BLOCKED')
  assert.deepEqual(issue.at,{x:-13,y:65,z:0})
  assert.equal(issue.blockerId,offerWall.report.changed.find(o=>o.name===wall.name).id)
  await action('agent');await bridge('review')
  const blocker=loc('#districtPanel [data-issue=ENTRY_BLOCKED]')
  await blocker.waitFor()
  assert.match(await blocker.innerText(),/临时围墙/)
  await loc('dialog [data-field=op0]').uncheck()
  await loc('#districtPanel [data-district=run]').click()
  await page.waitForFunction(()=>document.querySelector('.districtReport')?.innerText.includes('6 步'))
  assert.equal(await blocker.count(),0)
  await loc('dialog [data-field=op0]').check()
  await blocker.waitFor()
  await shot('mcp-blocked-entry')
  await blocker.locator('[data-place]').click()
  await loc('#mapPreview').waitFor()
  assert.match(await loc('#previewState').innerText(),/-13, 65, 0/)
  await call('inspect_district',query,/未应用|复核/)
  await preview('return');await action('close');await closed()
  await action('agent');await bridge('decline');await action('close');await closed()
  await check(offerWall.proposalId,'declined')
  assert.equal((await snapshot()).revision,revision)
  assert.equal((await call('inspect_district',query)).buildings[0].distance,6)
  assert.equal((await call('read_blocks',{points:[[-13,65,0]]})).blocks[0].state,'minecraft:air')
  await action('agent');await bridge('stop');await action('close');await closed()
  console.log('Linked residence, partial approval, district issue location and declined wall isolation OK')
  assert.deepEqual(errors,[])
  console.log('All',tools.length,'MCP tools OK, full + partial + stale + declined + project switch OK')
 }finally{await cli.close()}
}
