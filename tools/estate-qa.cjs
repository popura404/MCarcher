'use strict'
// Run after npm run desktop:build. Only --shots retains screenshots.
const {strict:assert}=require('node:assert')
const {isDeepStrictEqual}=require('node:util')
const {runQA,fail}=require('./planning-ui-qa.cjs')

const buildings=p=>p.objects.filter(o=>o.kind==='building')
const gates=p=>p.estates[0].spec.estate.gates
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

async function main(){
 const {estateSite}=await import('../tests/fixtures/estate.mjs')
 const {bundle}=await import('../tests/bundle.mjs')
 const {fresh,makeBuilding}=bundle(`
  export {fresh} from './src/model'
  export {makeBuilding} from './engine/index.ts'
 `)
 const site=estateSite(),home=makeBuilding('home',-8,64,-16,{style:'residential',name:'平地住宅'})
 const porch={...fresh('入口试验场'),objects:[home]}
 await runQA('estate',{
  site:{project:site.project,view:{mode:'map',zoom:6}},
  home:{project:porch,view:{selected:home.id,x:.5,z:2,y:67,zoom:64,angle:.48,pitch:.44}}
 },async({page,loc,control,action,click,fill,settle,shot,save,open,calculate,publish,content})=>{
  const review=async id=>{
   await calculate(id)
   assert.match(await loc('#planCounts').textContent(),/6\/6 栋.*6\/6 处入口可达/)
   assert.equal(await page.locator('#planningMap [data-lot]').count(),6)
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
  await open('first',first)
  const moved=await move(first,0,56,'estate-gate')
  await action('undo')
  assert.deepEqual(content(await save('before-gate')),content(first))
  await action('redo')
  assert.deepEqual(content(await save('after-gate')),content(moved))
  console.log('重新打开后向东移门 8 格，只有南墙和接驳变化，撤销与重做通过')
  await open('site',site.project)
  await plan('18，76')
  await publish()
  const multi=await save('multi')
  assert.deepEqual(gates(multi).map(g=>g.offset),[48,18,76])
  await open('multi',multi)
  await move(multi,1,25,'estate-side-gate')
  console.log('三门方案重开后，仅移动指定侧门，主门与另一侧门保持原位')
  await open('home',porch)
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
  console.log('单栋台基、平台、直梯属性与关闭复位通过')
 })
}
main().catch(fail)
