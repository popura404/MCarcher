'use strict'
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict')
const {archive}=require('../world/test/fixtures.cjs')
const example=path.join(__dirname,'../docs/examples/civic')
const sample=require('../docs/examples/civic/pack.json')

// A synthetic signal with two lamp colors and a single registered property.
function signalJar(){
 const box=(from,to,texture)=>({from,to,faces:Object.fromEntries(
  ['up','down','north','south','east','west'].map(side=>[side,{texture:'#'+texture}]))})
 const model=mode=>({textures:{base:'civic:base',lamp:'civic:'+mode},elements:[
  box([3,0,3],[13,2,13],'base'),box([7,2,7],[9,10,9],'base'),
  box([3,9,5],[13,16,11],'base'),box([4,10,4],[12,15,12],'lamp')
 ]})
 const png=s=>Buffer.from(s,'base64')
 return archive([
  ['assets/civic/blockstates/signal.json',{variants:{'mode=auto':{model:'civic:auto'},'mode=manual':{model:'civic:manual'}}}],
  ['assets/civic/lang/zh_cn.json',{'block.civic.signal':'路口信号灯'}],
  ['assets/civic/models/manual.json',model('manual')],['assets/civic/models/auto.json',model('auto')],
  ['assets/civic/textures/base.png',png('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGPQsvX9DwAC/QG0uhYk2wAAAABJRU5ErkJggg==')],
  ['assets/civic/textures/manual.png',png('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4vML2PwAHQgLYMd6C8QAAAABJRU5ErkJggg==')],
  ['assets/civic/textures/auto.png',png('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNwOrf9PwAF5ALHzQCdYwAAAABJRU5ErkJggg==')]
 ])
}

function prepare(output){
 const dir=fs.mkdtempSync(path.join(output,'pack-')),jar=path.join(dir,'signal.jar'),catalog=path.join(dir,'forge.json')
 const zipped=path.join(dir,'civic.zip')
 fs.writeFileSync(zipped,archive(['pack.json',...sample.documents].map(file=>['civic/'+file,fs.readFileSync(path.join(example,file))])))
 fs.writeFileSync(jar,signalJar())
 fs.writeFileSync(catalog,JSON.stringify({format:'mc-map-catalog-1',dataVersion:3465,blocks:[
  {id:'civic:signal',name:'路口信号灯',properties:{mode:['auto','manual']},defaultState:'civic:signal[mode=auto]',blockEntity:false}
 ]}))
 async function run({page,loc,action,choose,shot,force,errors,settle}){
  const features=()=>page.evaluate(()=>window.studio.call('features'))
  const hasRule=async()=> (await features()).adapters.some(p=>p.namespace==='civic')
  const sk=k=>loc('[data-skill="'+k+'"]').click()
  const flags=await features()
  assert.equal(flags.packs.length,5)
  assert.deepEqual(flags.warnings,[])
  assert.equal(await hasRule(),false)
  await force(1366,768)
  await action('skills')
  await loc('#skillShelf').waitFor()
  const session=await page.context().newCDPSession(page)
  const data={items:[],files:[zipped],dragOperationsMask:1}
  for(const type of ['dragEnter','dragOver','drop'])await session.send('Input.dispatchDragEvent',{type,x:360,y:400,data})
  await session.detach()
  await loc('dialog [data-do=accept]').waitFor()
  assert.match(await loc('dialog').innerText(),/安装扩展包/)
  await shot('pack-install')
  await action('accept')
  await loc('[data-doc=civic-signal]').waitFor()
  const share=loc('[data-field=skillMCP]')
  assert.equal(await share.isChecked(),false)
  await share.check()
  await loc('[data-field=skillActive]').check()
  await shot('pack-enabled')
  await sk('togglePack')
  await loc('[data-doc=civic-signal]').waitFor({state:'detached'})
  assert.equal(await hasRule(),false)
  await page.reload()
  await settle()
  await action('skills')
  await loc('[data-pack=civic]').click()
  assert.equal(await hasRule(),false)
  await sk('togglePack')
  await loc('[data-doc=civic-signal]').waitFor()
  assert.equal(await hasRule(),true)
  assert.equal(await share.isChecked(),false)
  assert.equal(await loc('[data-field=skillActive]').isChecked(),false)
  await action('close')
  await action('library')
  for(const [op,file] of [['jar',jar],['catalog',catalog]]){
   await choose(file)
   await action(op)
   await loc('dialog[open]').waitFor()
   assert.match(await loc('dialog').innerText(),/已加载 1 种/)
   await action('accept')
   await loc('dialog').waitFor({state:'hidden'})
   await action('browse')
   await loc('dialog [data-field=filter]').fill('城市路具 调度台')
   await loc('#choices [data-state="civic:signal"]').click()
   assert.match(await loc('#blockTitle').innerText(),/市政设施/)
   if(op==='jar'){
    assert.match(await loc('#blockInfo').innerText(),/尚未/)
    assert.equal(await loc('#properties select').count(),0)
   }else{
    assert.match(await loc('#blockInfo').innerText(),/已在导入的 Forge 目录中注册/)
    assert.match(await loc('#properties').innerText(),/控制方式/)
    const mode=loc('[data-field="prop.mode"]')
    assert.equal(await mode.inputValue(),'auto')
    assert.match(await mode.innerText(),/手动/)
    await mode.selectOption('manual')
    assert.equal(await loc('dialog [data-field=state]').inputValue(),'civic:signal[mode=manual]')
   }
   await page.waitForFunction(()=>document.querySelector('#modelStatus').textContent.includes('本地模型'))
   await shot('civic-'+op)
   await action('close')
  }
  await force(1020,670)
  await action('skills')
  await loc('[data-doc=civic-signal]').click()
  assert.match(await loc('.skInspect').innerText(),/已加载材料规则/)
  assert.match(await loc('.packHeader').innerText(),/目录收录 1 种方块/)
  assert(await loc('[data-field=skillMCP]').isVisible())
  await shot('pack-small')
  await sk('preview')
  await loc('#aiReview').waitFor()
  await shot('pack-review')
  await action('close')
  await action('skills')
  await sk('uninstall')
  await action('accept')
  await loc('#skillShelf').waitFor()
  assert.equal(await hasRule(),false)
  assert.equal(await loc('[data-doc=civic-signal]').count(),0)
  assert(fs.existsSync(zipped))
  await choose(example)
  await sk('folder')
  await loc('dialog [data-do=accept]').waitFor()
  await action('accept')
  await loc('[data-doc=civic-signal]').waitFor()
  assert.equal(await hasRule(),true)
  assert.equal(await share.isChecked(),false)
  await sk('uninstall')
  await action('accept')
  await loc('#skillShelf').waitFor()
  assert.equal((await features()).packs.length,5)
  assert.deepEqual(errors,[])
  console.log('Pack ZIP drop, folder, opt-in, enable, disable, search, model, state, preview and removal OK')
 }
 return {run}
}
module.exports={prepare}
