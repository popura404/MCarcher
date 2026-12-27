'use strict'
const fs=require('node:fs/promises')
const path=require('node:path')
const assert=require('node:assert/strict')
const {gzipSync,gunzipSync}=require('node:zlib')

// Exercise the shipped renderer, worker, editor preview and serializer. All
// picker results and user data stay within this run's QA directory.
module.exports=async({a,page,loc,action,choose,settle,shot,set,output,errors,force})=>{
 const dir=await fs.mkdtemp(path.join(output,'planning-'))
 const timings=[]
 const {flatSite}=await import('../tests/fixtures/planning.mjs')
 const {bundle}=await import('../tests/bundle.mjs')
 const {serialize,initialView}=bundle("export {serialize,initialView} from './src/model'")
 const menu=async name=>{await action('file');await loc('#menu [data-do='+name+']').click()}
 async function open(file,name){
  await choose(file)
  await menu('project')
  await page.waitForFunction(name=>document.querySelector('#name').textContent===name,name)
  await settle()
 }
 async function snapshot(name){
  const file=path.join(dir,name+'.mcs')
  await a.evaluate(({dialog},file)=>{
   dialog.showSaveDialog=async()=>({canceled:false,filePath:file})
  },file)
  await menu('saveAs')
  for(let i=0;i<200;i++){
   try{return JSON.parse(gunzipSync(await fs.readFile(file)))}catch(e){if(e.code!=='ENOENT')throw e}
   await page.waitForTimeout(50)
  }
  assert.fail('未写入测试工程 '+file)
 }
 async function clean(){
  assert(!await loc('#name').evaluate(el=>el.classList.contains('dirty')))
  for(const cmd of ['undo','redo'])assert(await loc('header [data-do='+cmd+']').isDisabled())
 }
 async function layout(w,h){
  await force(w,h)
  const ok=await page.evaluate(()=>{
   const d=document.querySelector('#dialog'),map=document.querySelector('#planningMap').getBoundingClientRect()
   const button=document.querySelector('#planRun').getBoundingClientRect()
   const scroll=['#planning','#planFields','#planReview','#dialog'].filter(id=>{
    const e=document.querySelector(id)
    return e.scrollWidth>e.clientWidth+1
   })
   return {scroll,contained:d.scrollHeight<=d.clientHeight+1&&button.bottom<innerHeight,
    interactive:map.width>450&&map.height>200}
  })
  assert.deepEqual(ok,{scroll:[],contained:true,interactive:true})
 }
 const input=(k,v)=>set(k,v,'#planFields')
 const start=async site=>{
  await action('planDistrict')
  await loc('dialog[open] #planning').waitFor()
  for(const [key,value] of Object.entries(site.area))await input(key,value)
  for(const [i,p] of site.connections.entries())for(const k of ['x','y','z'])await input('connection'+i+k.toUpperCase(),p[k])
 }
 const onlyMain=async()=>{
  await loc('#planOnlyRoads').click()
  await input('spacing',0)
  await loc('#planFields').evaluate(el=>el.scrollTop=0)
 }
 const finish=async()=>{
  await loc('#planNext').click()
  await loc('#planNext').click()
  await loc('#confirmPlan:enabled').click()
 }
 const closed=()=>loc('dialog[open]').waitFor({state:'hidden'})
 async function run(expected='ready',button='#planRun'){
  const t=Date.now()
  await loc(button).click()
  await page.waitForFunction(()=>['ready','blocked','error'].includes(document.querySelector('#planning').dataset.state),null,{timeout:90000})
  assert.equal(await loc('#planning').getAttribute('data-state'),expected,await loc('#planIssues').innerText())
  const elapsedMs=Date.now()-t,summary=await loc('.planSummary').innerText()
  timings.push({elapsedMs,summary})
  console.log('Plan',elapsedMs+' ms',summary)
 }
 const site=flatSite()
 const file=path.join(dir,'site.mcs')
 await fs.writeFile(file,gzipSync(serialize(site.project,{...initialView(),mode:'map',zoom:4})))
 await open(file,site.project.name)
 const before=await snapshot('before')
 await clean()
 assert.deepEqual(before.objects,site.project.objects)
 assert.deepEqual(before.zones,site.project.zones)
 await start(site)
 await onlyMain()
 await layout(1020,670)
 await input('connection0X',site.area.minX-1)
 await run('error')
 assert.match(await loc('#planIssues').innerText(),/接点 1 X/)
 assert(await loc('#viewProposal').isDisabled())
 await input('connection0X',site.connections[0].x)
 await run()
 assert.match(await loc('#planningStatus').innerText(),/连通/)
 const pathPoints=await loc('#planningMap [data-role=main] polyline').getAttribute('points')
 const points=pathPoints.split(' ').map(p=>p.split(',').map(x=>Number(x)-.5))
 assert(points.length>2,'主干路需要绕开公园')
 assert.deepEqual([points[0],points.at(-1)].sort((a,b)=>a[0]-b[0]),site.connections.map(({x,z})=>[x,z]))
 const b=site.protectedZone
 for(let i=1;i<points.length;i++){
  const [x,z]=points[i-1],[u,v]=points[i]
  const n=Math.max(1,Math.ceil(Math.hypot(u-x,v-z)*2))
  for(let j=0;j<=n;j++){
   const a=Math.round(x+(u-x)*j/n),c=Math.round(z+(v-z)*j/n)
   assert(a<b.minX||a>b.maxX||c<b.minZ||c>b.maxZ,'中心线穿过公园')
  }
 }
 await loc('#planningMap [data-zone=park]').waitFor()
 await shot('planning-narrow')
 await layout(1366,768)
 const pin=loc('#planningMap [data-pin="0"]')
 const box=await pin.boundingBox(),x=box.x+box.width/2,y=box.y+box.height/2
 await page.mouse.move(x,y);await page.mouse.down();await page.mouse.move(x+50,y+50,{steps:6});await page.mouse.up()
 assert.equal(await loc('#planning').getAttribute('data-state'),'draft')
 assert(!await loc('#planningMap [data-role=main]').count())
 assert(await loc('#viewProposal').isDisabled())
 const select=loc('#planConnections select')
 await select.selectOption({index:1})
 assert.equal(await loc('[data-field=connection0X]').inputValue(),String(site.connections[0].x))
 await run()
 await layout(1920,1080)
 await shot('planning-road')
 await loc('#viewProposal').click()
 await loc('#mapPreview').waitFor()
 assert.match(await loc('#previewTarget option').innerText(),/全部改动/)
 await loc('[data-preview=map]').click()
 await settle()
 await shot('planning-preview')
 await page.keyboard.press('q')
 assert.match(await loc('#previewState').innerText(),/原设计/)
 await page.keyboard.press('Escape')
 await loc('#mapPreview').waitFor({state:'hidden'})
 await loc('.planActions [data-do=close]').click()
 await loc('dialog[open]').waitFor({state:'hidden'})
 await settle()
 await clean()
 const cancelled=await snapshot('cancelled')
 assert.deepEqual(cancelled,before,'取消后工程和视图必须逐项一致')
 await shot('planning-cancelled')

 // The inspector must keep the original height on cancel, even after an
 // explicit opt-in to the full build height in the review dialog.
 await action('area')
 const layer=await loc('#layer').boundingBox(),cx=layer.x+layer.width/2,cz=layer.y+layer.height/2
 await page.mouse.move(cx-160,cz+100);await page.mouse.down()
 await page.mouse.move(cx+224,cz+280,{steps:6});await page.mouse.up()
 const box2={minX:-40,maxX:56,minY:64,maxY:65,minZ:25,maxZ:70}
 for(const [key,value] of Object.entries(box2))await set(key,value)
 await loc('#inspector [data-do=planDistrict]').click()
 await loc('#planHeightHint').waitFor()
 await loc('#autoConnection').click()
 await run('blocked')
 await loc('#planHeight').click()
 await run()
 assert.match(await loc('#planIssues').innerText(),/少建/)
 await shot('planning-shortfall')
 await onlyMain()
 for(let i=0;i<2;i++){
  await loc('#addConnection').click()
  await input('connection'+i+'X',40*i)
  await input('connection'+i+'Z',48)
  await input('connection'+i+'Y',64+i)
 }
 await run()
 assert.match(await loc('#planDescription').innerText(),/最大纵坡 2\.5%/)
 await loc('#planTarget').selectOption({index:1})
 assert.match(await loc('#planDescription').innerText(),/最大纵坡 2\.5%/)
 await loc('.planActions [data-do=close]').click()
 await closed()
 for(const [key,value] of Object.entries(box2))assert.equal(await loc('#inspector [data-field='+key+']').inputValue(),String(value))
 await action('select')
 await clean()

 // A source world can change during an otherwise valid review. Regenerate
 // and swap a test region here, never open an existing installation.
 const {createFlatWorld}=require('../world/new-world.cjs')
 const make=(folder,state)=>createFlatWorld({parent:dir,folder,name:'复核临时底图',ground:64,
  spawn:{x:0,z:16},spawnRadius:4,patch:{format:'mc-map-patch-1',dimension:'minecraft:overworld',dataVersion:3465,
   palette:['minecraft:water[level=0]',state],changes:[[0,64,0,0,-1],[25,64,0,1,-1]]}})
 const base=await make('base','minecraft:stone'),modified=await make('modified','minecraft:dirt')
 const linked={area:{minX:-48,maxX:47,minY:-64,maxY:319,minZ:-40,maxZ:39},
  connections:[{x:-37,y:64,z:0},{x:36,y:64,z:0}]}
 await choose(base.path)
 await action('openWorld')
 await page.waitForFunction(()=>document.querySelector('#status').innerText.includes('只读'))
 await settle()
 await start(linked)
 await onlyMain()
 await run()
 await loc('#planningMap image').waitFor()
 assert.match(await loc('#planDescription').innerText(),/水面 1 格/)
 await loc('#planNext').click()
 await loc('#planNext').click()
 // Cancel at the exact start of a world re-read. The prior request must
 // not publish behind the next dialog or put anything in history.
 await page.evaluate(()=>{
  document.querySelector('#confirmPlan').click()
  document.querySelector('.planActions [data-do=close]').click()
 })
 await closed()
 await settle()
 await clean()
 await start(linked)
 await onlyMain()
 await run()
 await fs.copyFile(path.join(modified.path,'region/r.0.0.mca'),path.join(base.path,'region/r.0.0.mca'))
 await finish()
 await loc('#planning[data-state=error]').waitFor()
 assert.match(await loc('#planIssues').innerText(),/底图区块.*已变化/)
 await clean()
 await shot('planning-stale')
 await run()
 await finish()
 await closed()
 const linkedAccepted=await snapshot('linked')
 assert.equal(linkedAccepted.objects.length,1)
 assert.equal(linkedAccepted.marks.length,1)
 assert.deepEqual(linkedAccepted.patches,[])
 await action('undo')
 const linkedUndone=await snapshot('linked-undone')
 assert.deepEqual(linkedUndone.objects,[])
 assert.deepEqual(linkedUndone.marks,[])

 await open(file,site.project.name)
 await start(site)
 await loc('#planKeepObject').selectOption('west')
 await loc('#planKeepAdd').click()
 assert.match(await loc('#planKept').innerText(),/西侧接入路/)
 await run('blocked')
 assert.match(await loc('#planIssues').innerText(),/保留|锁定|无法|接点/)
 await loc('#planKept [data-remove]').click()
 await loc('#drawBlock').click()
 const [nw,se]=await page.evaluate(()=>{
  const transform=document.querySelector('#planningMap').getScreenCTM()
  return [[-104,-9],[-93,8]].map(([x,z])=>{
   const p=new DOMPoint(x,z).matrixTransform(transform)
   return [p.x,p.y]
  })
 })
 await page.mouse.move(...nw);await page.mouse.down();await page.mouse.move(...se,{steps:6});await page.mouse.up()
 await loc('#planningMap [data-zone="block-0"]').waitFor()
 await run('blocked')
 await loc('#planRegions [data-remove]').click()
 await loc('#planFields').evaluate(el=>el.scrollTop=0)
 await run()
 assert(await page.locator('#planningMap [data-role=branch]').count()>=2,'支路不足')
 await shot('planning-network')
 await loc('#planNext').click()
 const built='#planningMap [data-status=built]'
 assert.equal(await page.locator(built).count(),12)
 await shot('planning-lots')
 const lot=await loc(built).getAttribute('data-lot')
 await loc(built).click()
 assert.match(await loc('#planDescription').innerText(),/朝.*×.*入口/)
 await loc('#locatePlanTarget').click()
 await loc('[data-zoom=fit]').click()
 await run('ready','#excludeLot')
 assert.equal(await loc('#planningMap [data-lot="'+lot+'"]').getAttribute('data-status'),'excluded')
 await shot('planning-excluded')
 await run('ready','#excludeLot')
 assert.equal(await loc('#planningMap [data-lot="'+lot+'"]').getAttribute('data-status'),'built')
 await loc('#planBack').click()
 assert.equal(await loc('#planning').getAttribute('data-step'),'roads')
 await loc('#planNext').click()
 await loc('#planNext').click()
 assert.match(await loc('#planCounts').innerText(),/仓库 6\/6.*住宅 4\/4.*商铺 2\/2/)
 assert.match(await loc('#planDescription').innerText(),/13\/13 处入口可达/)
 await layout(1020,670)
 await shot('planning-buildings-narrow')
 await layout(1920,1080)
 await shot('planning-buildings')
 await loc(built).click()
 await loc('#planningMap [data-path]').waitFor()
 await loc('#locatePlanTarget').click()
 await page.mouse.move(1130,465)
 await page.mouse.wheel(0,-170)
 await page.waitForTimeout(200)
 await shot('planning-entrance')
 await loc('#viewProposal').click()
 const proposed=await page.locator('#previewTarget option').count()-1
 await loc('[data-preview=map]').click()
 await settle()
 await shot('planning-district')
 await loc('[data-preview="3d"]').click()
 await page.mouse.move(965,940)
 await page.mouse.wheel(0,-48)
 await settle()
 await shot('planning-district-3d')
 await loc('[data-preview=return]').click()
 await loc('#confirmPlan:enabled').click()
 await closed()
 await settle()
 await shot('planning-accepted')
 const accepted=await snapshot('accepted'),startIndex=before.objects.length
 assert.equal(accepted.objects.length,startIndex+proposed)
 assert.deepEqual(accepted.objects.slice(0,startIndex),before.objects)
 assert.deepEqual(accepted.zones,before.zones)
 assert.equal(accepted.marks.length,1)
 const added=accepted.objects.slice(startIndex)
 assert.equal(new Set(accepted.objects.map(o=>o.id)).size,accepted.objects.length)
 assert.equal(added.filter(o=>o.kind==='building').length,12)
 assert(added.filter(o=>o.kind==='road').length>=3)
 assert(added.every(o=>!o.hidden&&!o.locked&&!o.binding))
 const design=({view,...project})=>project
 await action('undo')
 assert(await loc('header [data-do=undo]').isDisabled())
 assert.deepEqual(design(await snapshot('undone')),design(before))
 await action('redo')
 assert.deepEqual(design(await snapshot('redone')),design(accepted))
 await open(path.join(dir,'accepted.mcs'),site.project.name)
 await clean()
 assert.deepEqual(design(await snapshot('reopened')),design(accepted))
 await set('name','重开后独立修改')
 const edited=await snapshot('edited')
 assert.equal(edited.objects[startIndex].name,'重开后独立修改')
 assert.deepEqual(edited.objects.slice(startIndex+1),accepted.objects.slice(startIndex+1))
 await action('undo')
 assert.deepEqual(design(await snapshot('restored')),design(accepted))
 assert.deepEqual(errors,[])
 await fs.writeFile(path.join(dir,'timings.json'),JSON.stringify(timings,null,2))
 console.log('Planning QA passed. Snapshots:',dir)
}
