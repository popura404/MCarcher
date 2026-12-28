'use strict'
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict')
const {archive}=require('../world/test/fixtures.cjs')
const sample=require('../docs/examples/civic.adapter.json')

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
 const dir=fs.mkdtempSync(path.join(output,'adapter-')),jar=path.join(dir,'signal.jar'),catalog=path.join(dir,'forge.json')
 const lesson={name:'civic-test',example:'路口.mcs',requires:[]}
 fs.copyFileSync(path.join(__dirname,'../docs/examples/v0.6-eastbank.mcs'),path.join(dir,lesson.example))
 fs.writeFileSync(path.join(dir,'civic.adapter.json'),JSON.stringify({...sample,lessons:[lesson]}))
 fs.writeFileSync(jar,signalJar())
 fs.writeFileSync(catalog,JSON.stringify({format:'mc-map-catalog-1',dataVersion:3465,blocks:[
  {id:'civic:signal',name:'路口信号灯',properties:{mode:['auto','manual']},defaultState:'civic:signal[mode=auto]',blockEntity:false}
 ]}))
 async function run({page,loc,action,choose,shot,force,errors,settle}){
  const flags=await page.evaluate(()=>window.studio.call('features'))
  const names=flags.adapters.map(p=>p.namespace)
  for(const ns of ['yuushya','doomsday_decoration','civic'])assert(names.includes(ns),ns)
  assert.deepEqual(flags.adapterWarnings,[])
  await action('file')
  await loc('#menu [data-do="scene:civic-test"]').click()
  await page.waitForFunction(()=>document.querySelector('#name').textContent==='东港一厂 · 河畔生活区')
  await settle()
  await force(1366,768)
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
  await loc('[data-doc=doomsday-interiors]').click()
  assert.match(await loc('.skInspect').innerText(),/已加载适配包/)
  assert.equal(await loc('.skMore').evaluate(e=>e.open),false)
  assert(await loc('[data-field=skillMCP]').isVisible())
  await shot('skills-small')
  assert.deepEqual(errors,[])
  console.log('Adapter UI OK',names,'scene, search, model, registration, property edit, collapsed guide')
 }
 return {env:{MCARCHER_ADAPTER_DIR:dir,STUDIO_EXAMPLES:dir},run}
}
module.exports={prepare}
