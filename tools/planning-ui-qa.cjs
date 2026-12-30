'use strict'
// Run after npm run desktop:build. Only --shots retains screenshots.
const {strict:assert}=require('node:assert')
const fs=require('node:fs/promises')
const path=require('node:path')
const {gzipSync,gunzipSync}=require('node:zlib')
const {_electron}=require('../desktop/node_modules/playwright-core')

const desktop=path.resolve(__dirname,'../desktop')
const scratch=path.resolve(__dirname,'../.qa')
const shots=process.argv.includes('--shots')
const content=({view,name,...p})=>p
async function run(app,dir,output,project,verify){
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
 const save=async(name,saveAs=true)=>{
  const file=path.join(dir,name+'.mcs')
  await app.evaluate(({dialog},file)=>{dialog.showSaveDialog=async()=>({canceled:false,filePath:file})},file)
  if(saveAs)await menu('saveAs')
  else await action('save')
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
 const importCatalog=async blocks=>{
  const file=path.join(dir,'fixture-catalog.json')
  await fs.writeFile(file,JSON.stringify({format:'mc-map-catalog-1',dataVersion:3465,blocks}))
  await app.evaluate(({dialog},file)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[file]})},file)
  await menu('catalog')
 }
 const open=async(name,project)=>{
  const file=path.join(dir,name+'.mcs')
  await app.evaluate(({dialog},file)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[file]})},file)
  await menu('project')
  await page.waitForFunction(name=>document.querySelector('#name').textContent===name,project.name)
  await loc('header [data-do=undo]:disabled').waitFor()
  await loc('header [data-do=redo]:disabled').waitFor()
  await settle()
 }
 const calculate=async(id='planRun',state='ready')=>{
  await click(id)
  await page.waitForFunction(()=>['ready','blocked','error'].includes(document.querySelector('#planning')?.dataset.state),null,{timeout:45000})
  assert.equal(await loc('#planning').getAttribute('data-state'),state,await loc('#planIssues').textContent())
  assert.equal(await loc('#confirmPlan').isEnabled(),state==='ready')
 }
 const publish=async()=>{
  await click('confirmPlan')
  await page.waitForFunction(()=>!document.querySelector('dialog[open]')||document.querySelector('#planning')?.dataset.state==='error')
  assert.equal(await loc('dialog[open]').count(),0,'试算通过后仍无法写入工程')
 }
 try{
  await app.evaluate(({BrowserWindow,app})=>{
   const win=BrowserWindow.getAllWindows()[0]
   if(app.commandLine.hasSwitch('headless')){
    if(win.isVisible())throw Error('无头验收不应显示主窗口')
    win.webContents.setBackgroundThrottling(false)
   }
   win.setContentSize(1440,920)
  })
  await page.waitForFunction(name=>document.querySelector('#name')?.textContent===name,project.name)
  await settle()
  const choosePack=async manifest=>{
   const folder=await fs.mkdtemp(path.join(dir,'update-'))
   const file=path.join(folder,'pack.json')
   await fs.writeFile(file,JSON.stringify(manifest))
   await app.evaluate(({dialog},file)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[file]})},file)
  }
  await verify({page,loc,control,action,click,menu,fill,settle,shot,save,open,calculate,publish,content,importCatalog,choosePack})
  assert.deepEqual(errors,[])
  assert.equal(await app.evaluate(()=>global.remoteRequests),0,'不应触发网络请求')
 }catch(e){
  console.error('界面状态',await page.evaluate(()=>['planningStatus','planIssues'].map(id=>document.getElementById(id)?.textContent.slice(0,160))),errors)
  throw e
 }
}

async function runQA(suite,fixtures,verify,pack){
 const output=path.join(scratch,suite+'-ui')
 await fs.mkdir(shots?output:scratch,{recursive:true})
 const dir=await fs.mkdtemp(path.join(scratch,suite+'-test-'))
 const profile=path.join(dir,'profile')
 let app
 try{
  const {bundle}=await import('../tests/bundle.mjs')
  const {serialize,initialView}=bundle("export {serialize,initialView} from './src/model'")
  const start=path.join(dir,'site.mcs')
  await fs.mkdir(profile)
  if(pack)await require('../world/pack-files.cjs').installPack(profile,pack)
  for(const [name,{project,view}] of Object.entries(fixtures))
   await fs.writeFile(path.join(dir,name+'.mcs'),gzipSync(serialize(project,{...initialView(),...view})))
  app=await _electron.launch({
   executablePath:require('../desktop/node_modules/electron'),
   args:[desktop,start,'--user-data-dir='+profile,'--no-first-run','--disable-background-networking','--disable-background-timer-throttling',
    ...(process.argv.includes('--headless')?['--headless','--disable-gpu','--disable-renderer-backgrounding']:[])],
   env:{...process.env,TMP:dir,TEMP:dir,NODE_DISABLE_COMPILE_CACHE:'1',STUDIO_TEST_HOME:profile,STUDIO_EXAMPLES:dir,
    MCARCHER_PACK_HOME:profile,MCARCHER_PACK_DIR:'',MCARCHER_ADAPTER_DIR:''},
   timeout:30000
  })
  await run(app,dir,output,fixtures.site.project,verify)
 }finally{
  try{await app?.close()}finally{
   const real=await fs.realpath(dir)
   assert.equal(path.dirname(real),await fs.realpath(scratch))
   assert.equal(path.basename(real),path.basename(dir))
   await fs.rm(real,{recursive:true,force:true,maxRetries:6,retryDelay:250})
  }
 }
}
function fail(e){
 console.error(e.message.slice(0,560),e.stack.match(/[\w-]+qa\.cjs:\d+:\d+/g)?.join(', '))
 process.exitCode=1
}
module.exports={runQA,fail}
