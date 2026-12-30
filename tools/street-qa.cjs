'use strict'
// Run after npm run desktop:build. Only --shots retains screenshots.
const {strict:assert}=require('node:assert')
const {runQA,fail}=require('./planning-ui-qa.cjs')

async function main(){
 const {estateSite,context}=await import('../tests/fixtures/estate.mjs')
 const {bundle}=await import('../tests/bundle.mjs')
 const {planDistrict,districtProject}=bundle(`
  export {planDistrict} from './src/urban/plan'
  export {districtProject} from './src/urban/stage'
 `)
 const {project,road}=estateSite()
 const area={minX:-80,maxX:80,minY:-64,maxY:319,minZ:0,maxZ:85}
 const view={x:.5,y:66,z:46.5,zoom:28,angle:.44,pitch:.62,selected:road.id}
 const start=estateSite()
 const base=districtProject(start.project,await planDistrict(start.ctx,start.spec))
 const garden=districtProject(base,await planDistrict(context(base),{
  area:{...area,minZ:-55},street:{roadId:road.id,density:85,clearWidth:3}
 }))
 garden.name='青荫里 · 院落绿化'
 const courtyard={project:garden,view:{x:.5,y:72,z:12,zoom:7.1,angle:.32,pitch:.86}}
 const orphan=districtProject(project,await planDistrict(context(project),{
  area,street:{roadId:road.id,density:85,clearWidth:2,minimumTrees:2}
 }))
 // An older editor replaced the road without updating its planting record.
 const replacement='public-next'
 orphan.name='旧工程 · 失联街道'
 orphan.objects=orphan.objects.map((o,i)=>o.id===road.id?{...o,id:replacement}:i===1?{...o,locked:true}:o)
 await runQA('street',{site:{project,view},courtyard,orphan:{project:orphan,view:{...view,selected:replacement}}},async ui=>{
  const {page,loc,control,action,click,menu,fill,settle,shot,save,open,calculate,publish,content}=ui
  const profile=control('sidewalkProfile','#inspector'),width=control('sidewalk','#inspector')
  const plan=async()=>{
   await action('planDistrict')
   for(const [k,v] of Object.entries(area))await fill(k,v)
   await control('street.enabled').check()
   assert.equal(await control('street.roadId').inputValue(),road.id)
   assert.match(await loc('#streetHint').textContent(),/单侧宽 3 格.*预设净宽下限 2 格/)
   assert.ok(await loc('#planService').isHidden())
  }
  const history=async(tag,before,after)=>{
   await action('undo')
   assert.deepEqual(content(await save(tag+'-undo')),content(before))
   await action('redo')
   assert.deepEqual(content(await save(tag+'-redo')),content(after))
  }
  await action('obj:'+road.id)
  assert.equal(await profile.locator('option').count(),11)
  await profile.selectOption('plain')
  assert.equal(await width.inputValue(),'2')
  await fill('sidewalk',3,'#inspector')
  const original=await save('profile',false)
  assert.deepEqual(original.objects,[{...road,sidewalkProfile:'plain'}])
  console.log('已有道路采用预设、单独改宽与首次另存通过')

  await plan()
  await fill('street.minimumTrees',512)
  await calculate('planRun','blocked')
  assert.match(await loc('#planIssues').textContent(),/最低树数 512 棵.*登记.*有效/)
  await fill('street.minimumTrees',2)
  await calculate()
  const counts=await loc('#planCounts').textContent()
  assert.match(counts,/乔木 [1-9]\d* 棵.*设施/)
  assert.match(await loc('#planDescription').textContent(),/左侧净宽 [23] 格.*右侧净宽 [23] 格/)
  const slots=await page.locator('#planningMap [data-lot]').count()
  assert.ok(slots>=2)
  await shot('street-plan')
  await publish()
  const green=await save('green',false)
  assert.equal(green.streets[0].links.length,slots)
  assert.deepEqual(green.objects[0],original.objects[0])
  assert.ok(green.streets[0].links.filter(l=>l.key.startsWith('tree-')).length>=2)
  await history('green',original,green)
  console.log('城市绿化、净宽、撤销重做通过，'+counts)

  await open('green',green)
  await plan()
  assert.match(await loc('#streetHint').textContent(),/已有绿化记录，净宽 2 格/)
  await loc('#planPrompt').fill('只换人行道的铺砖，不能砍树')
  await click('planLocal')
  await loc('#planAnswer').waitFor()
  assert.match(await loc('#planUnderstanding').textContent(),/石砖.*保留.*树/)
  assert.ok(!await control('street.pavingOnly').isChecked())
  await click('planFill')
  assert.ok(await control('street.pavingOnly').isChecked())
  assert.ok(await control('street.clearWidth').evaluate(e=>e.readOnly))
  assert.equal(await control('street.paving').inputValue(),'stone_bricks')
  assert.ok(await loc('#streetPlants').isHidden())
  await calculate()
  assert.equal(await loc('#planCounts').textContent(),counts)
  assert.match(await loc('#planReportBody').textContent(),/新增 0.*修改 1.*移除 0/)
  await shot('street-paving')
  await publish()
  const paved=await save('paved')
  const expected=structuredClone(green)
  expected.objects[0].sidewalkMaterial='minecraft:stone_bricks'
  assert.deepEqual(content(paved),content(expected))
  await history('paving',green,paved)
  await action('3d')
  await action('plus')
  await settle()
  await shot('street-view')
  if(process.argv.includes('--shots')){
   await loc('#layer').click({position:{x:94,y:96}})
   await action('panels')
   for(let i=0;i<6;i++)await action('plus')
   await settle()
   await shot('street-detail')
   await action('panels')
  }
  console.log('重开后用本地理解换石砖，全部树木、设施、道路编号与宽度保持原样')

  await open('orphan',orphan)
  const before=await save('orphan-start')
  assert.equal(before.streets[0].spec.roadId,road.id)
  assert.ok(before.objects.some(o=>o.locked))
  const bind=async(id,target)=>{
   await menu('streetBindings')
   assert.equal(await control('boundRoad','dialog').inputValue(),id)
   const info=await loc('#bindingInfo').textContent()
   assert.match(info,/原要求净宽 2 格，最低 2 棵/)
   if(target)assert.match(info,/缺失/)
   else assert.doesNotMatch(info,/缺失/)
   await control('newRoad','dialog').selectOption(target)
   await action('accept')
   assert.match(await loc('#dialogError').textContent(),/核对原道路/)
   await control('agreeBinding','dialog').check()
   await action('accept')
   await loc('dialog[open]').waitFor({state:'hidden'})
  }
  await bind(road.id,replacement)
  const rebound=await save('rebound')
  const repaired=structuredClone(before)
  repaired.streets[0].spec.roadId=replacement
  assert.deepEqual(content(rebound),content(repaired))
  await history('rebind',before,rebound)
  await bind(replacement,'')
  const detached=await save('detached')
  delete repaired.streets
  assert.deepEqual(content(detached),content(repaired))
  await history('detach',rebound,detached)
  console.log('街道失联提示、改绑、解除、资产及锁定状态保留与两次撤销重做通过')

  await menu('new')
  await page.waitForFunction(()=>document.querySelector('#name')?.textContent==='未命名工程')
  await action('map')
  await settle()
  const box=await loc('#layer').boundingBox()
  await action('road')
  for(const x of [-160,160])await page.mouse.click(box.x+box.width/2+x,box.y+box.height/2)
  await page.keyboard.press('Enter')
  await profile.selectOption('plaza')
  assert.equal(await width.inputValue(),'12')
  await fill('sidewalk',25,'#inspector')
  assert.equal(await width.inputValue(),'12')
  await fill('sidewalk',24,'#inspector')
  await settle()
  await shot('street-plaza')
  const fresh=await save('plaza')
  assert.equal(fresh.objects.length,1)
  assert.equal(fresh.objects[0].sidewalkProfile,'plaza')
  assert.equal(fresh.objects[0].sidewalk,24)
  console.log('新绘道路广场预设通过，25 格被拒绝，24 格正确保存')

  await open('courtyard',garden)
  await action('3d')
  await settle()
  if(process.argv.includes('--shots')){
   await action('panels')
   await settle()
   await shot('street-garden')
   await action('panels')
  }
  await action('planDistrict')
  await calculate('revisitPlan')
  await fill('newGateOffset',56)
  await calculate()
  assert.match(await loc('#planCounts').textContent(),/6\/6 栋.*6\/6 处入口可达/)
  await publish()
  const moved=await save('east')
  assert.equal(moved.estates[0].target.x,8)
  assert.deepEqual(moved.objects.filter(o=>o.kind==='building'),garden.objects.filter(o=>o.kind==='building'))
  console.log('院落绿化重开、移门和逐门通行复核通过')
 })
}
main().catch(fail)
