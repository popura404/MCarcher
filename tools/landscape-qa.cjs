'use strict'
// Local synthetic projects only. The shared harness blocks the network,
// isolates the Electron profile and removes all project files on exit.
const {strict:assert}=require('node:assert')
const {runQA,fail}=require('./planning-ui-qa.cjs')

async function main(){
 const {medianSite}=await import('../tests/fixtures/median.mjs')
 const {parkSite}=await import('../tests/fixtures/park.mjs')
 const {waterfrontSite}=await import('../tests/fixtures/waterfront.mjs')
 const scenes=[
  {...await medianSite(),label:'中央隔离带',view:{x:0,y:69,z:0,zoom:8,angle:.54,pitch:.72},steps:1},
  {...await parkSite(),label:'独立公园',view:{x:0,y:68,z:4,zoom:11,angle:.35,pitch:.86},steps:0},
  {...await waterfrontSite(),label:'滨水绿化',view:{x:0,y:68,z:0,zoom:8,angle:.36,pitch:.75},steps:2}
 ]
 const [site,park,waterfront]=scenes
 await runQA('landscape',{site,park,waterfront},async ui=>{
  const {page,loc,control,action,click,fill,settle,shot,save,open,calculate,publish,content}=ui
  const field=key=>control('street.'+key)
  const shots=process.argv.includes('--shots')
  for(const scene of scenes){
   const {project,area,landscape:s,label,steps}=scene
   const {kind}=s
   if(scene!==site)await open(kind,project)
   const start=await save(kind+'-original')
   async function plan(reopen=false){
    await action('planDistrict')
    if(!reopen)for(const [key,value] of Object.entries(area))await fill(key,value)
    await field('enabled').check()
    await field('kind').selectOption(kind)
    assert.equal(await field('roadId').inputValue(),s.targetId)
    assert.equal(await loc('#streetSurface').isHidden(),true)
    assert.equal(await loc('#streetFurniture').isHidden(),kind==='median')
    assert.equal(await loc('#landscapeRegion').isVisible(),reopen)
    if(reopen){
     assert.equal(await field('record').inputValue(),s.key)
     await fill('minX',area.minX+2)
     await click('landscapeRegion')
     for(const [k,v] of Object.entries(area))assert.equal(await control(k).inputValue(),String(v))
    }else{
     await fill('street.key',s.key)
     for(const k of ['seed','density','spacing','setback','minimumTrees'])await fill('street.'+k,s[k])
    }
    for(const k of ['seed','density','spacing','setback','minimumTrees','palette','clearWidth'])
     assert.equal(await field(k).inputValue(),String(s[k]))
    assert.equal(await field('furniture').isChecked(),s.furniture)
    await calculate()
    assert.match(await loc('#planCounts').textContent(),/乔木 [1-9]\d* 棵.*灌木.*设施/)
    assert.equal(await loc('#planStages button').textContent(),label)
    return loc('#planCounts').textContent()
   }
   const counts=await plan()
   const slots=await page.locator('#planningMap [data-lot]').count()
   assert.ok(slots>0)
   await shot(kind+'-plan')
   await publish()
   const saved=await save(kind+'-green',false)
   assert.equal(saved.landscapes.length,1)
   const [record]=saved.landscapes
   assert.deepEqual(record.spec,s)
   assert.deepEqual(record.area,area)
   assert.equal(record.links.length,slots)
   assert.deepEqual(saved.objects.slice(0,start.objects.length),start.objects)
   await action('undo')
   assert.deepEqual(content(await save(kind+'-undo')),content(start))
   await action('redo')
   assert.deepEqual(content(await save(kind+'-redo')),content(saved))
   console.log(label+'试算、确认、另存和撤销重做通过，'+counts)
   await open(kind+'-green',saved)
   assert.equal(await plan(true),counts)
   assert.match(await loc('#planReportBody').textContent(),/新增 0.*修改 0.*移除 0/)
   await loc('dialog .heading [data-do=close]').click()
   console.log(label+'重开后恢复原范围，重复试算无增删')
   if(shots){
    await action('3d')
    await loc('#layer').click({position:{x:82,y:96}})
    await action('panels')
    for(let i=0;i<steps;i++)await action('plus')
    await settle()
    await shot(kind)
    await action('panels')
   }
  }
 })
}
main().catch(fail)
