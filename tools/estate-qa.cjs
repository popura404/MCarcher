'use strict'
// Run after npm run desktop:build. Only --shots retains screenshots.
const {strict:assert}=require('node:assert')
const fs=require('node:fs/promises')
const path=require('node:path')
const {isDeepStrictEqual}=require('node:util')
const {gzipSync,gunzipSync}=require('node:zlib')
const {_electron}=require('../desktop/node_modules/playwright-core')

const desktop=path.resolve(__dirname,'../desktop')
const scratch=path.resolve(__dirname,'../.qa')
const output=path.join(scratch,'estate-ui')
const shots=process.argv.includes('--shots')
const buildings=p=>p.objects.filter(o=>o.kind==='building')
const gates=p=>p.estates[0].spec.estate.gates
const content=({view,name,...p})=>p
// A saved prefab holds a slot number. A changed wall may still use the same slot.
const objects=p=>p.objects.map(o=>o.kind==='prefab'?{...o,template:p.assets[o.template]}:o)

function checkMove(first,moved,index,offset){
 const expected=gates(first).map((g,i)=>i===index?{...g,offset}:g)
 assert.deepEqual(gates(moved),expected)
 assert.deepEqual(moved.estates[0].ids,first.estates[0].ids)
 const before=objects(first)
 assert.deepEqual(moved.objects.map(o=>o.id),before.map(o=>o.id))
 const changed=objects(moved).filter((o,i)=>!isDeepStrictEqual(o,before[i])).map(o=>o.id)
 assert.deepEqual(changed.sort(),['wall-south','path-gate'].map(k=>first.estates[0].ids[k]).sort())
}

async function run(app,dir,site,porch){
 await app.evaluate(({dialog,session,app},profile)=>{
  if(app.getPath('userData')!==profile)throw Error('未启用独立测试资料目录')
  // Local planning uses neither renderer HTTP nor the main process model API.
  global.remoteRequests=0
  global.fetch=async()=>{global.remoteRequests++;throw Error('测试中禁止远端请求')}
  session.defaultSession.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},(_e,done)=>{
   global.remoteRequests++
   done({cancel:true})
  })
  dialog.showMessageBoxSync=()=>2
 },path.join(dir,'profile'))
 const page=await app.firstWindow()
 page.setDefaultTimeout(12000)
 const errors=[]
 page.on('pageerror',e=>errors.push(e.message))
 const loc=s=>page.locator(s).first()
 const control=(k,section='#planning')=>loc(section+' [data-field="'+k+'"]')
 const action=id=>loc('[data-do="'+id+'"]').click()
 const click=id=>loc('#'+id).click()
 const menu=async id=>{await action('file');await loc('#menu [data-do="'+id+'"]').click()}
 const fill=async(k,value,section)=>{
  const input=control(k,section)
  await input.fill(String(value))
  await input.press('Tab')
 }
 const settle=async()=>{
  await page.waitForFunction(()=>document.querySelector('#status').textContent.includes('已缓存'),null,{timeout:40000})
  await page.waitForTimeout(350)
 }
 const shot=async name=>{
  if(!shots)return
  await page.mouse.move(1,1)
  // Save notifications may include an absolute project path.
  await loc('#toast').waitFor({state:'hidden'})
  await page.screenshot({path:path.join(output,name+'.png'),scale:'css'})
 }
 const save=async name=>{
  const file=path.join(dir,name+'.mcs')
  await app.evaluate(({dialog},file)=>{dialog.showSaveDialog=async()=>({canceled:false,filePath:file})},file)
  await menu('saveAs')
  for(let i=0;i<200;i++){
   try{
    const result=JSON.parse(gunzipSync(await fs.readFile(file)))
    await page.waitForFunction(()=>!document.title.startsWith('*'))
    return result
   }catch(e){if(e.code!=='ENOENT')throw e}
   await page.waitForTimeout(50)
  }
  throw Error('测试工程未保存 '+name)
 }
 const open=async(file,project)=>{
  await app.evaluate(({dialog},file)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[file]})},file)
  await menu('project')
  await page.waitForFunction(name=>document.querySelector('#name').textContent===name,project.name)
  await loc('header [data-do=undo]:disabled').waitFor()
  await loc('header [data-do=redo]:disabled').waitFor()
  await settle()
 }
 const review=async(id='planRun')=>{
  await click(id)
  await page.waitForFunction(()=>['ready','blocked','error'].includes(document.querySelector('#planning')?.dataset.state),null,{timeout:45000})
  assert.equal(await loc('#planning').getAttribute('data-state'),'ready',await loc('#planIssues').textContent())
  assert.match(await loc('#planCounts').textContent(),/6\/6 栋.*6\/6 处入口可达/)
  assert.equal(await page.locator('#planningMap [data-lot]').count(),6)
  assert.ok(await loc('#confirmPlan').isEnabled())
 }
 const publish=async()=>{
  await click('confirmPlan')
  await page.waitForFunction(()=>!document.querySelector('dialog[open]')||document.querySelector('#planning')?.dataset.state==='error')
  assert.equal(await loc('dialog[open]').count(),0,'试算通过后仍无法写入工程')
 }
 const plan=async more=>{
  await action('planDistrict')
  for(const [k,n] of Object.entries(site.spec.area))await fill(k,n)
  await control('estate.enabled').check()
  assert.match(await loc('#planPrompt').getAttribute('placeholder'),/小区/)
  assert.ok(await loc('#planService').isHidden())
  for(const [k,n] of Object.entries({...site.spec.estate.boundary,count:6,floors:6,plinthHeight:2,offset:48}))
   assert.equal(await control('estate.'+k).inputValue(),String(n))
  assert.equal(await control('estate.road').inputValue(),site.road.id)
  if(more)await fill('estate.more',more)
  await review()
 }
 const move=async(first,index,offset,tag)=>{
  await action('planDistrict')
  await review('revisitPlan')
  const picker=control('editGateKey')
  assert.equal(await picker.locator('option').count(),gates(first).length)
  if(index)await picker.selectOption(gates(first)[index].key)
  assert.equal(await control('newGateOffset').inputValue(),String(gates(first)[index].offset))
  if(index)await fill('newGateOffset',offset)
  else{
   await loc('#planPrompt').fill('房子一栋都别动，只把主门往东挪 8 格')
   await click('planLocal')
   await loc('#planAnswer').waitFor()
   assert.match(await loc('#planUnderstanding').textContent(),/主门偏移 48 → 56 格/)
   assert.equal(await control('newGateOffset').inputValue(),'48')
   assert.ok(await loc('#confirmPlan').isDisabled())
   await click('planFill')
   assert.equal(await control('newGateOffset').inputValue(),String(offset))
  }
  assert.ok(await loc('#confirmPlan').isDisabled())
  await review()
  assert.equal(await picker.inputValue(),gates(first)[index].key)
  assert.equal(await control('newGateOffset').inputValue(),String(offset))
  assert.match(await loc('#planMetrics').textContent(),/移门.*修改 2 项/)
  await shot(tag)
  await publish()
  const moved=await save(tag)
  checkMove(first,moved,index,offset)
  return moved
 }
 try{
  await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setContentSize(1440,920))
  await page.waitForFunction(name=>document.querySelector('#name')?.textContent===name,site.project.name)
  await settle()
  await plan()
  assert.match(await loc('#planReportBody').textContent(),/主体覆盖 25\.09%/)
  await loc('#planningMap [data-lot]').click()
  assert.match(await loc('#planDescription').textContent(),/住宅 1 号楼 · \d+ 步到人行道/)
  await shot('estate-overview')
  await click('viewProposal')
  await loc('#mapPreview').waitFor()
  await page.keyboard.press('Escape')
  await loc('#mapPreview').waitFor({state:'hidden'})
  await publish()
  const first=await save('first')
  assert.equal(buildings(first).length,6)
  assert.deepEqual(gates(first).map(g=>g.offset),[48])
  assert.ok(buildings(first).every(b=>b.floors===6&&b.y===66&&b.entranceDesign.base.plinthHeight===2))
  await action('undo')
  assert.deepEqual((await save('undone')).objects,site.project.objects)
  await action('redo')
  assert.deepEqual(content(await save('restored')),content(first))
  console.log('六栋共院试算、点选、地图预览、确认和撤销重做通过')
  await open(path.join(dir,'first.mcs'),first)
  const moved=await move(first,0,56,'estate-gate')
  await action('undo')
  assert.deepEqual(content(await save('before-gate')),content(first))
  await action('redo')
  assert.deepEqual(content(await save('after-gate')),content(moved))
  console.log('重新打开后向东移门 8 格，只有南墙和接驳变化，撤销与重做通过')
  await open(path.join(dir,'site.mcs'),site.project)
  await plan('18，76')
  await publish()
  const multi=await save('multi')
  assert.deepEqual(gates(multi).map(g=>g.offset),[48,18,76])
  await open(path.join(dir,'multi.mcs'),multi)
  await move(multi,1,25,'estate-side-gate')
  console.log('三门方案重开后，仅移动指定侧门，主门与另一侧门保持原位')
  await open(path.join(dir,'home.mcs'),porch)
  await page.locator('#layers').getByText('平地住宅',{exact:true}).click()
  const inspector='#inspector'
  await control('entry.enabled',inspector).check()
  await fill('entry.height',2,inspector)
  await control('entry.width',inspector).selectOption('7')
  await fill('entry.depth',3,inspector)
  await control('entry.stairWidth',inspector).selectOption('5')
  assert.match(await loc(inspector).textContent(),/地面 Y 64 · 门槛 Y 66 · 门前需留 6 格/)
  await settle()
  await control('entry.stairWidth',inspector).evaluate(el=>el.scrollIntoView({block:'center'}))
  await shot('entrance-porch')
  const elevated=await save('elevated'),b=buildings(elevated)[0]
  assert.equal(b.y,66)
  assert.equal(b.entranceDesign.base.plinthHeight,2)
  assert.deepEqual([b.entranceDesign.porch.width,b.entranceDesign.porch.depth,b.entranceDesign.porch.stairWidth],[7,3,5])
  await control('entry.enabled',inspector).uncheck()
  assert.deepEqual((await save('flat')).objects,porch.objects)
  assert.deepEqual(errors,[])
  assert.equal(await app.evaluate(()=>global.remoteRequests),0,'不应触发网络请求')
  console.log('单栋台基、平台、直梯属性与关闭复位通过')
 }catch(e){
  console.error('界面状态',await page.evaluate(()=>['planningStatus','planIssues'].map(id=>document.getElementById(id)?.textContent.slice(0,160))),errors)
  throw e
 }
}

async function main(){
 await fs.mkdir(shots?output:scratch,{recursive:true})
 const dir=await fs.mkdtemp(path.join(scratch,'estate-test-'))
 const profile=path.join(dir,'profile')
 let app
 try{
  const {estateSite}=await import('../tests/fixtures/estate.mjs')
  const {bundle}=await import('../tests/bundle.mjs')
  const {serialize,initialView,fresh,makeBuilding}=bundle(`
   export {serialize,initialView,fresh} from './src/model'
   export {makeBuilding} from './engine/index.ts'
  `)
  const site=estateSite(),home=makeBuilding('home',-8,64,-16,{style:'residential',name:'平地住宅'})
  const porch={...fresh('入口试验场'),objects:[home]}
  const start=path.join(dir,'site.mcs')
  await fs.mkdir(profile)
  await fs.writeFile(start,gzipSync(serialize(site.project,{...initialView(),mode:'map',zoom:6})))
  await fs.writeFile(path.join(dir,'home.mcs'),gzipSync(serialize(porch,{...initialView(),selected:home.id,
   x:.5,z:2,y:67,zoom:64,angle:.48,pitch:.44})))
  app=await _electron.launch({
   executablePath:require('../desktop/node_modules/electron'),
   args:[desktop,start,'--user-data-dir='+profile,'--no-first-run','--disable-background-networking','--disable-background-timer-throttling'],
   env:{...process.env,TMP:dir,TEMP:dir,STUDIO_TEST_HOME:profile,STUDIO_EXAMPLES:dir,
    MCARCHER_PACK_HOME:profile,MCARCHER_PACK_DIR:'',MCARCHER_ADAPTER_DIR:''},
   timeout:30000
  })
  await run(app,dir,site,porch)
 }finally{
  try{await app?.close()}finally{
   const real=await fs.realpath(dir)
   assert.equal(path.dirname(real),await fs.realpath(scratch))
   assert.equal(path.basename(real),path.basename(dir))
   await fs.rm(real,{recursive:true,force:true,maxRetries:6,retryDelay:250})
  }
 }
}
main().catch(e=>{
 console.error(e.message.slice(0,560),e.stack.match(/estate-qa\.cjs:\d+:\d+/g)?.join(', '))
 process.exitCode=1
})
