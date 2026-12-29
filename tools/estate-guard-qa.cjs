'use strict'
// Local synthetic fixtures. Run after desktop:build. Optional --shots.
const assert=require('node:assert/strict')
const {runQA,fail}=require('./planning-ui-qa.cjs')

async function main(){
 const {bundle}=await import('../tests/bundle.mjs')
 const {estateSite}=await import('../tests/fixtures/estate.mjs')
 const {planDistrict,districtProject,compileBoxes,proposal,fresh}=bundle(`
  export {proposal} from './src/planner'
  export {fresh} from './src/model'
  export {compileBoxes} from './src/structure'
  export {planDistrict} from './src/urban/plan'
  export {districtProject} from './src/urban/stage'
 `)
 const {project,spec,ctx}=estateSite(),view={mode:'map',x:0,z:4,y:68,zoom:6}
 const candidate=await planDistrict(ctx,spec)
 assert.ok(candidate.ready,JSON.stringify(candidate.issues))
 const p=districtProject(project,candidate),[r]=p.estates
 const empty={...project,name:'锚点选址'}
 const support=fresh('支撑试算')
 support.objects=proposal(JSON.stringify({operations:[
  {type:'road.add',points:[[-30,64,19],[30,64,19]],width:7,sidewalk:3,lamps:false},
  {type:'structure.add',x:0,y:62,z:6,boxes:[[0,0,0,0,0,0,'air']]}
 ]}),support).objects
 const [gate]=spec.estate.gates
 const two=await planDistrict(ctx,{...spec,estate:{...spec.estate,wall:{height:2},
  gates:[{...gate,offset:65},{...gate,key:'second',offset:47}]}})
 assert.ok(two.ready,JSON.stringify(two.issues))
 const pair={...districtProject(project,two),name:'南侧双门'}
 const id='fixture:portal'
 const blocks=walkThrough=>[{id,properties:{},defaultState:id,blockEntity:false,physics:{[id]:{
  support:!walkThrough,walkThrough,gravity:false,replaceable:false,fluid:false,attached:false,blockEntity:false,paintable:false}}}]
 const portal=compileBoxes('portal',{x:0,y:65,z:35},'门洞',[[0,0,0,0,0,0,id]],{cells:0,writes:0,volume:0})
 const modded={...p,name:'目录切换',objects:[...p.objects,portal],catalog:{blocks:blocks(true),names:{}}}
 await runQA('p0r',{site:{project:p,view:{...view,selected:r.groups[0][0]}},empty:{project:empty,view},
  modded:{project:modded,view},support:{project:support,view},pair:{project:pair,view}},
 async({page,loc,control,action,fill,shot,save,open,calculate,publish,content,importCatalog})=>{
  const undo=loc('header [data-do=undo]')
  const waitToast=text=>page.waitForFunction(s=>document.querySelector('#toast').textContent.includes(s),text)
  await fill('entry.height',1,'#inspector')
  await waitToast('单栋台基')
  assert.equal(await control('entry.height','#inspector').inputValue(),'2')
  await action('obj:'+r.wallIds[0])
  await action('delete')
  await waitToast('围墙')
  assert.ok(await undo.isDisabled())
  const preview=async operations=>{
   await action('ai')
   await control('prompt','#dialog-body').fill(JSON.stringify({operations}))
   await action('accept')
  }
  const propose=async()=>{
   await preview([{type:'structure.add',x:0,y:65,z:35,boxes:[[-3,0,0,3,2,0,'minecraft:bricks']]}])
   await loc('#aiReview').waitFor()
   await action('accept')
   await loc('#estateClosure').waitFor()
   assert.match(await loc('#estateClosure').textContent(),/院门.*待修复/)
   assert.equal(await control('confirmClosure','#dialog-body').isChecked(),false)
  }
  await propose()
  await page.keyboard.press('Escape')
  assert.ok(await undo.isDisabled())
  await propose()
  await shot('gate-review')
  await action('accept')
  await page.waitForFunction(()=>document.querySelector('#dialogError').textContent.includes('取消'))
  assert.ok(await undo.isDisabled())
  await control('confirmClosure','#dialog-body').check()
  await action('accept')
  await loc('header [data-do=undo]:enabled').waitFor()
  const closed=await save('closed')
  assert.equal(closed.estates[0].pendingClosure,true)
  assert.equal(closed.objects.length,p.objects.length+1)
  await action('obj:'+closed.objects.at(-1).id)
  await action('delete')
  await page.waitForFunction(()=>document.title.startsWith('*'))
  const fixed=await save('fixed')
  assert.equal(fixed.estates[0].pendingClosure,undefined)
  assert.deepEqual(fixed.objects,closed.objects.slice(0,-1))
  await action('undo')
  await waitToast('已撤销')
  assert.deepEqual(content(await save('undo')),content(closed))
  await action('redo')
  await waitToast('已重做')
  assert.deepEqual(content(await save('redo')),content(fixed))
  console.log('普通改高、拆墙、主动封门取消与确认、修复、撤销重做通过')

  await open('empty',empty)
  await action('planDistrict')
  for(const [k,value] of Object.entries(spec.area))await fill(k,value)
  await control('estate.enabled').check()
  await control('estate.search').check()
  await fill('estate.anchorX',0)
  await fill('estate.anchorZ',0)
  assert.ok(await control('estate.autoGate').isChecked())
  await calculate()
  await shot('anchor-site')
  await publish()
  const selected=await save('selected')
  const {boundary,anchor}=selected.estates[0].spec.estate
  assert.equal(anchor,undefined)
  assert.ok(boundary.minX<=0&&boundary.maxX>=0&&boundary.minZ<=0&&boundary.maxZ>=0)
  console.log('锚点试选、实际院界确认与保存通过')

  await open('modded',modded)
  await importCatalog(blocks(false))
  await waitToast('院门')
  assert.ok(await undo.isDisabled())
  assert.deepEqual((await save('original')).catalog,modded.catalog)
  await action('obj:portal')
  await action('delete')
  await loc('header [data-do=undo]:enabled').waitFor()
  await importCatalog(blocks(false))
  await loc('dialog[open] h2').waitFor()
  await action('accept')
  assert.deepEqual((await save('swapped')).catalog.blocks,blocks(false))
  await action('undo')
  await waitToast('已撤销')
  assert.deepEqual((await save('unswapped')).catalog,modded.catalog)
  await action('undo')
  await loc('header [data-do=undo]:disabled').waitFor()
  const original=await save('restored')
  assert.deepEqual(original.catalog,modded.catalog)
  assert.equal(original.objects.at(-1).id,portal.id)
  console.log('碰撞目录切换、失败无历史变动、恢复旧目录通过')

  const rejected=async pattern=>{
   await page.waitForFunction(()=>document.querySelector('#dialogError')?.textContent)
   assert.match(await loc('#dialogError').textContent(),pattern)
   assert.equal(await loc('#estateClosure').isVisible(),false)
   await page.keyboard.press('Escape')
   assert.ok(await undo.isDisabled())
  }
  await open('support',support)
  const home={type:'building.add',style:'residential',x:-8,z:-10,width:17,depth:17,entranceDesign:{plinthHeight:2}}
  await preview([home])
  await loc('#aiReview').waitFor()
  await action('accept')
  await rejected(/支撑.*0,62,6/)
  await preview([home,{type:'structure.add',x:0,y:62,z:6,boxes:[[0,0,0,0,0,0,'stone']]}])
  await loc('#aiReview').waitFor()
  await action('accept')
  await loc('header [data-do=undo]:enabled').waitFor()
  assert.equal((await save('filled')).objects.length,4)
  console.log('第二层空洞定位、同批回填后提交通过')

  await open('pair',pair)
  const stair=d=>'stone_brick_stairs[facing='+d+']'
  for(const [boxes,error] of [
   [[[15,65,25,19,67,25,'bricks'],[15,65,26,15,67,34,'bricks'],[19,65,26,19,67,34,'bricks']],/south-main.*17, 65, 25.*ENTRY_BLOCKED/],
   [[[0,65,-34,0,65,-34,stair('north')],[0,66,-35,0,66,-35,stair('north')],
     [0,66,-37,0,66,-37,stair('south')],[0,65,-38,0,65,-38,stair('south')],
     [0,68,-36,0,68,-36,'stone_slab[type=bottom]']],/0, 68, -36.*UNKNOWN_COLLISION/]
  ]){
   await preview([{type:'structure.add',x:0,y:0,z:0,boxes}])
   await loc('#aiReview').waitFor()
   await action('accept')
   await rejected(error)
  }
  console.log('孤立铺装、越墙路径未知碰撞的桌面拦截通过')
 })
}
main().catch(fail)
