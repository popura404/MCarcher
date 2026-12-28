'use strict'
const assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs')
const example=name=>path.resolve(__dirname,'../docs/examples/v0.8-'+name+'.mcs')
module.exports=async function roadNetwork({a,page,loc,action,choose,settle,shot,output,errors,force}){
 const dir=fs.mkdtempSync(path.join(output,'network-'))
 const key=k=>page.keyboard.press(k)
 const field=k=>loc('#rnWorkspace [data-field="'+k+'"]')
 const click=async s=>loc(s).click()
 const button=k=>click('[data-rn="'+k+'"]')
 const fill=async(k,v)=>{await field(k).fill(String(v));await field(k).press('Tab')}
 const save=async dst=>{
  await a.evaluate(({dialog},file)=>{dialog.showSaveDialog=async()=>({canceled:false,filePath:file})},dst)
  await key('Control+s')
  await page.waitForFunction(()=>!document.title.startsWith('*'))
  return JSON.parse(require('node:zlib').gunzipSync(fs.readFileSync(dst)))
 }
 const open=async dst=>{
  await choose(dst);await key('Control+Shift+o');await settle()
  await page.waitForFunction(()=>!document.querySelector('dialog').open)
 }
 const entry=async()=>{await action('network');await loc('#rnMap').waitFor()}
 const run=async(ok=true)=>{
  await click('#rnRun')
  await page.waitForFunction(()=>!document.querySelector('#rnRun').disabled,undefined,{timeout:40000})
  const msg=await loc('#rnStatus').innerText()+' / '+(await loc('#rnReview').innerText()).slice(0,420)
  assert.equal(await loc('#rnApply').isEnabled(),ok,msg)
  assert.equal(await loc('#viewProposal').isEnabled(),ok,msg)
  return msg
 }
 const accept=async()=>{
  await click('#rnApply');await loc('#rnWorkspace').waitFor({state:'hidden'});await settle()
 }
 const close=async()=>{await click('.rnActions [data-do=close]');await loc('#rnWorkspace').waitFor({state:'hidden'})}
 const view=async suffix=>{
  await click('#viewProposal');await loc('#mapPreview').waitFor()
  await click('[data-preview="3d"]');await settle();await shot('v0.8-'+suffix)
  await key('q');await settle();await key('q');await key('Escape')
  await loc('#mapPreview').waitFor({state:'hidden'});await loc('#rnApply').waitFor()
 }
 const check=async()=>{
  const dim=await page.evaluate(()=>{
   const get=q=>document.querySelector(q),r=get('#rnWorkspace').getBoundingClientRect()
   const buttons=['#rnRun','#rnApply','#viewProposal','.rnActions [data-do=close]','#rnFit']
   return {fits:r.x>=0&&r.y>=0&&r.right<=innerWidth&&r.bottom<=innerHeight,
    reachable:buttons.every(q=>{
     const el=get(q),b=el.getBoundingClientRect()
     return el.contains(document.elementFromPoint(b.x+b.width/2,b.y+b.height/2))
    }),
    overflow:['#rnFields','#rnReview','#rnViewer','.rnActions'].filter(q=>get(q).scrollWidth>get(q).clientWidth+1)}
  })
  assert.deepEqual(dim,{fits:true,reachable:true,overflow:[]})
 }
 try{
  await key('Control+n');await entry()
  await force(1020,670)
  await field('draft.grade').selectOption('L4')
  await field('draft.options.shape').selectOption('circle')
  await fill('draft.options.radius',2)
  assert.match(await run(false),/半径/)
  await check();await shot('v0.8-radius-1020')
  await fill('draft.controls.0.x',0);await field('node').selectOption('1');await fill('draft.controls.1.x',42)
  await fill('draft.options.radius',42)
  await fill('draft.options.layer',1)
  await click('#rn-segments summary');await button('spanAdd')
  await fill('draft.options.spans.0.to',110)
  await fill('draft.options.spans.0.lampSpacing',16)
  await click('#rn-segments summary')
  await run()
  await check()
  await shot('v0.8-circle-1020')
  const rect=await loc('#rnMap').boundingBox()
  const mid=[rect.x+rect.width/2,rect.y+rect.height/2]
  await page.mouse.move(...mid);await page.mouse.down()
  await page.mouse.move(mid[0]+12,mid[1]-15,{steps:5});await page.mouse.up()
  assert.ok(await loc('#rnApply').isDisabled())
  await run()
  await accept()
  const file=path.join(dir,'环线.mcs')
  const p=await save(file)
  assert.equal(p.format,'mc-map-studio-4')
  const {network:n}=p.objects[0]
  assert.equal(n.shape,'circle');assert.equal(n.grade,'L4')
  assert.equal(n.layer,1);assert.equal(n.spans[0].lampSpacing,16)
  assert.equal(n.spans[0].to,110)
  assert.notEqual(n.controls[0].x,0)
  assert.equal(n.controls[1].x-n.controls[0].x,42)
  await open(file)
  await entry()
  await button('mode:batch')
  await field('choose.0').check()
  await field('batchGrade').selectOption('L5')
  await run();await check();await accept()
  await key('Control+z');await settle();await key('Control+y');await settle()
  await key('Control+s');await page.waitForFunction(()=>!document.title.startsWith('*'))
  const current=JSON.parse(require('node:zlib').gunzipSync(fs.readFileSync(file)))
  assert.equal(current.objects[0].network.grade,'L5')

  await key('Control+n');await entry()
  await button('mode:auto')
  const durations=[]
  for(const [w,h] of [[1020,670],[1366,768],[1920,1080]]){
   await force(w,h);await click('#rnFit')
   const ms=await page.evaluate(()=>{
    const now=performance.now()
    document.querySelector('#rnRun').click()
    const stop=document.querySelector('#rnStop')
    if(stop.hidden)throw Error('没有提供停止计算入口')
    stop.click()
    if(document.querySelector('#rnRun').disabled||!document.querySelector('#rnApply').disabled)throw Error('取消后状态不正确')
    return performance.now()-now
   })
   durations.push(ms);assert.ok(ms<1000)
   await page.waitForTimeout(160)
   assert.ok(await loc('#rnApply').isDisabled())
   await run();await check();await shot('v0.8-auto-'+w)
  }
  await view('auto-3d')
  await close()
  await action('planDistrict');await click('#planNetwork')
  assert.equal(await field('auto.grades.L4.spacing').inputValue(),'54')
  await run();await check();await shot('v0.8-from-planning');await close()
  await open(example('crossing'))
  await action('3d');await settle();await shot('v0.8-crossing-3d')
  await entry();await button('mode:inspect')
  const partial=await run(false)
  assert.match(partial,/跨出巡检范围/)
  assert.doesNotMatch(partial,/需要处理/)
  await click('[data-go="issue:0"]');await check()
  await click('#rn-region summary')
  for(const [k,v] of Object.entries(require('../docs/verification/v0.8-crossing.json').area))await fill('area.'+k,v)
  await button('fit');await click('#rn-region summary')
  const complete=await run(false)
  assert.match(complete,/巡检完成/)
  assert.doesNotMatch(complete,/跨出巡检范围/)
  assert.doesNotMatch(complete,/桥墩 \/ 结构区间\s+0 \/ 0/)
  await click('#rnLong');await settle()
  await check();await shot('v0.8-check-1920')
  await click('[data-go="tab:roads"]')
  await click('[data-go="road:0"]')
  await loc('#rnRange').fill('72')
  await shot('v0.8-structure')
  await field('layer').selectOption('1')
  assert.match(await loc('#rnReview').innerText(),/第 1 层/)
  assert.doesNotMatch(await loc('#rnReview').innerText(),/第 0 层/)
  await field('layer').selectOption('0')
  assert.doesNotMatch(await loc('#rnReview').innerText(),/第 1 层/)
  await field('grade').selectOption('L5')
  assert.match(await loc('#rnReview').innerText(),/L5/)
  assert.doesNotMatch(await loc('#rnReview').innerText(),/L3/)
  await close()
  await open(example('atlas'));await action('map');await settle();await shot('v0.8-atlas-map')
  await action('3d');await settle();await shot('v0.8-atlas-3d')
  await open(example('network'));await action('map');await settle();await shot('v0.8-network-map')
  await action('3d');await settle();await shot('v0.8-network-3d')
  assert.deepEqual(errors,[])
  console.log('v0.8 desktop controls, radius, drag, regrade, undo/redo, incremental save, map, preview OK. Cancel (ms)',durations)
  fs.writeFileSync(path.join(output,'road-network.json'),JSON.stringify({cancelMs:durations,dimensions:[[1020,670],[1366,768],[1920,1080]],errors},null,2)+'\n')
 }catch(e){
  console.log('Network editor',await loc('#dialog').innerText().catch(()=>''));await shot('v0.8-failure')
  throw e
 }
}
