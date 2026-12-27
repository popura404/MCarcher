'use strict'
const fs=require('node:fs/promises')
const path=require('node:path')
const assert=require('node:assert/strict')
const {gzipSync,gunzipSync}=require('node:zlib')

module.exports=async({a,page,loc,action,choose,settle,shot,set,output,errors,force})=>{
 const dir=await fs.mkdtemp(path.join(output,'styles-'))
 const sample=path.resolve(__dirname,'../docs/examples/v0.4-neighborhood.mcs')
 const read=async file=>JSON.parse(gunzipSync(await fs.readFile(file)))
 const write=async(name,project)=>{
  const file=path.join(dir,name+'.mcs')
  await fs.writeFile(file,gzipSync(JSON.stringify(project)))
  return file
 }
 const data=await read(sample)
 assert.equal(data.stylePresets,undefined)
 data.name='大陆街区 · 风格验收'
 const home=data.objects.find(o=>o.style==='residential'&&!o.locked)
 const road=data.objects.find(o=>o.kind==='road'&&o.lamps)
 home.floorPlans={1:{use:'office',facade:'frame',finish:'cool',details:[[2,1,1,2,2,1,'minecraft:bookshelf']]}}
 const source=await write('legacy',data)
 const menu=async id=>{await action('file');await loc('#menu [data-do='+id+']').click()}
 const open=async(file,name=data.name)=>{
  await choose(file);await menu('project')
  await page.waitForFunction(name=>document.querySelector('#name').textContent===name&&
   document.querySelector('header [data-do=undo]').disabled,name)
  await settle()
 }
 async function snapshot(name){
  const file=path.join(dir,name+'.mcs')
  await a.evaluate(({dialog},file)=>{dialog.showSaveDialog=async()=>({canceled:false,filePath:file})},file)
  await menu('saveAs')
  for(let i=0;i<200;i++){
   try{
    const value=await read(file)
    await page.waitForFunction(()=>!document.title.startsWith('*'))
    return value
   }catch(e){if(e.code!=='ENOENT')throw e}
   await page.waitForTimeout(50)
  }
  assert.fail('工程未保存 '+file)
 }
 const openStyles=async(from='#left')=>{
  await loc(from+' [data-do=styleManager]').click()
  await loc('dialog[open] #styleStudio').waitFor()
 }
 const closed=()=>loc('dialog[open]').waitFor({state:'hidden'})
 const close=async()=>{await loc('#styleBar [data-do=close]').click();await closed()}
 const control=k=>loc('#styleStudio [data-field="'+k+'"]')
 const preset=id=>loc('#styleList [data-preset="'+id+'"]')
 const target=o=>loc('#styleOne').selectOption(o.id)
 const savePreset=async name=>{
  if(name)await control('presetName').fill(name)
  await loc('#savePreset').click()
  await loc('#styleStudio[data-state=idle]').waitFor()
 }
 const timings=[]
 async function review(state='ready'){
  const start=Date.now()
  await loc('#styleCheck').click()
  await page.waitForFunction(()=>['ready','blocked','error'].includes(document.querySelector('#styleStudio').dataset.state),null,{timeout:90000})
  assert.equal(await loc('#styleStudio').getAttribute('data-state'),state,
   (await loc('#styleStatus').innerText())+' '+await loc('#styleReviewIssues').innerText())
  assert.equal(await loc('#styleApply').isEnabled(),state==='ready')
  assert.equal(await loc('#viewProposal').isEnabled(),state==='ready')
  const elapsedMs=Date.now()-start,summary=await loc('#styleStats').innerText()
  timings.push({state,elapsedMs,summary})
  console.log('Style',elapsedMs+' ms',state,summary)
 }
 async function layout(width,height){
  await force(width,height)
  const clipping=await page.evaluate(()=>{
   const over=['#dialog','#styleStudio','#styleRail','#styleCenter','#styleRight','#styleBody','#styleBar'].filter(id=>{
    const node=document.querySelector(id)
    return node.scrollWidth>node.clientWidth+1
   })
   if(document.querySelector('#styleBar').getBoundingClientRect().bottom>=innerHeight)over.push('footer')
   return over
  })
  assert.deepEqual(clipping,[])
 }
 const design=({view,...project})=>project
 function checkShape(before,after){
  const structural=object=>{
   const props=object.kind==='building'?['wall','glass','roof','trim','floor','partition','finish','facade','autoLayout']:
    ['material','sidewalkMaterial','markingMaterial','lampMaterial','poleMaterial','plinthMaterial']
   return Object.fromEntries(Object.entries(object).filter(([key])=>!props.includes(key)))
  }
  assert.deepEqual(after.objects.map(structural),before.objects.map(structural))
  assert.deepEqual(after.zones,before.zones)
  assert.deepEqual(after.patches,before.patches)
  assert.deepEqual(after.objects.find(o=>o.id===home.id).floorPlans,home.floorPlans)
 }
 async function compare(stage){
  await loc('#viewProposal').click()
  await loc('#mapPreview').waitFor()
  assert.match(await loc('.previewBar').innerText(),/风格预览/)
  await loc('[data-preview="3d"]').click()
  if(stage==='district'){await page.mouse.move(965,935);await page.mouse.wheel(0,-50)}
  await settle()
  await shot('styles-'+stage+'-after')
  await page.keyboard.press('q')
  assert.match(await loc('#previewState').innerText(),/原设计/)
  await settle()
  await shot('styles-'+stage+'-before')
  await page.keyboard.press('q')
  await loc('[data-preview=return]').click()
  await loc('#mapPreview').waitFor({state:'hidden'})
 }
 // Start with a genuine legacy project and an authored upper floor.
 await open(source)
 const before=await snapshot('before')
 await openStyles()
 assert.match(await preset('industrial-90s').innerText(),/九十年代工业区/)
 assert.match(await preset('residential-00s').innerText(),/千禧年住宅区/)
 assert(!await loc('#styleDelete').count())
 await target(home)
 await review()
 assert.match(await loc('#styleStats').innerText(),/影响 1 项/)
 await compare('one')
 await close()
 assert(await loc('header [data-do=undo]').isDisabled())
 assert.deepEqual(await snapshot('cancelled'),before)

 await openStyles()
 await target(home)
 await loc('#styleCreate').click()
 await control('style.wall').fill('minecraft:air')
 await loc('#savePreset').click()
 assert.match(await loc('#styleStatus').innerText(),/空气/)
 await control('style.wall').fill('missing_pack:tile')
 await savePreset('待补材料')
 await review('blocked')
 assert.match(await loc('#styleReviewIssues').innerText(),/missing_pack:tile/)
 await shot('styles-missing')
 await loc('#styleEdit').click()
 await control('style.wall').focus()
 await loc('#stylePickSearch').fill('磨制闪长岩')
 await loc('#styleChoices [data-material-id="minecraft:polished_diorite"]').waitFor()
 await loc('#stylePickSearch').fill('minecraft:bricks')
 await loc('#styleChoices [data-material-id="minecraft:bricks"]').click()
 await control('style.glass').fill('minecraft:light_blue_stained_glass')
 await control('style.roof').fill('minecraft:red_terracotta')
 await control('style.trim').fill('minecraft:smooth_sandstone')
 await control('style.facade').selectOption('masonry')
 await control('style.finish').selectOption('warm')
 await layout(1020,670)
 await shot('styles-edit-narrow')
 await savePreset()
 await loc('#styleRename').click()
 await savePreset('红砖公寓')
 await review()
 assert.match(await loc('#styleStats').innerText(),/影响 1 项/)
 await loc('#styleExtract').click()
 assert.equal(await control('style.wall').inputValue(),home.wall)
 await savePreset('住宅取样')
 await target(road)
 await loc('#styleExtract').click()
 assert.equal(await control('style.material').inputValue(),road.material)
 await savePreset('道路取样')
 await preset('industrial-90s').click()
 await loc('#styleCopy').click()
 await savePreset('老厂房 · 街区')
 await loc('#styleEdit').click()
 await control('style.markingMaterial').fill('minecraft:white_concrete')
 await control('style.sidewalkMaterial').fill('minecraft:andesite')
 await control('style.lampMaterial').fill('minecraft:sea_lantern')
 await layout(1366,768)
 await shot('styles-materials')
 await savePreset()
 await close()
 const presets=await snapshot('presets-only')
 assert.deepEqual(presets.objects,before.objects)
 assert.deepEqual(presets.stylePresets.map(s=>s.name),['红砖公寓','住宅取样','道路取样','老厂房 · 街区'])
 const [red,houseSample,roadSample,industrial]=presets.stylePresets
 assert.equal(red.revision,3)
 assert.equal(houseSample.building.wall,home.wall)
 assert.equal(roadSample.road.material,road.material)
 assert.equal(industrial.road.markingMaterial,'minecraft:white_concrete')
 await action('undo')
 const editUndone=await snapshot('preset-undo')
 assert.equal(editUndone.stylePresets.at(-1).revision,1)
 assert.equal(editUndone.stylePresets.at(-1).road.markingMaterial,'minecraft:yellow_concrete')
 await action('redo')
 assert.deepEqual(design(await snapshot('preset-redo')),design(presets))
 await open(path.join(dir,'presets-only.mcs'))
 assert.deepEqual(design(await snapshot('reopened-presets')),design(presets))

 // Apply a custom palette to one building through the inspector.
 await page.locator('#layers').getByText(home.name,{exact:true}).click()
 await openStyles('#inspector')
 assert.equal(await loc('#styleOne').inputValue(),home.id)
 await preset(red.id).click()
 await review()
 await loc('#styleApply').click();await closed()
 const single=await snapshot('single')
 checkShape(before,single)
 const changed=single.objects.find(o=>o.id===home.id)
 assert.equal(changed.wall,'minecraft:bricks')
 assert.equal(changed.finish,'warm')
 assert.equal(changed.facade,'masonry')
 assert.deepEqual(single.objects.filter(o=>o.id!==home.id),before.objects.filter(o=>o.id!==home.id))
 await action('undo')
 assert.deepEqual(design(await snapshot('single-undo')),design(presets))

 // The selection covers full roads and a locked building. Start with an
 // insufficient Y range, then explicitly allow the full-height objects.
 await force(1920,1080)
 await action('map');await action('area')
 const box=await loc('#layer').boundingBox()
 const x=box.x+box.width/2,z=box.y+box.height/2
 await page.mouse.move(x-300,z-225);await page.mouse.down()
 await page.mouse.move(x+300,z+225,{steps:5});await page.mouse.up()
 for(const [k,n] of Object.entries({minX:-160,maxX:160,minZ:-110,maxZ:110,minY:64,maxY:72}))await set(k,n)
 await openStyles('#inspector')
 await preset(industrial.id).click()
 await review()
 assert.match(await loc('#styleResults').innerText(),/未完整覆盖/)
 await loc('#styleFullHeight').check()
 assert(await loc('#styleApply').isDisabled())
 await review()
 assert.match(await loc('#styleStats').innerText(),/影响 23 项.*跳过 1 项/)
 assert.match(await loc('#styleResults').innerText(),/已锁定/)
 await loc('[data-style-include=west]').uncheck()
 assert(await loc('#styleApply').isDisabled())
 assert(await loc('#viewProposal').isDisabled())
 await review()
 assert.match(await loc('#styleStats').innerText(),/影响 22 项.*跳过 2 项.*已排除 1 项/)
 await layout(1020,670)
 await shot('styles-review-narrow')
 await layout(1920,1080)
 await shot('styles-review')
 await compare('district')
 await loc('#styleApply').click();await closed()
 await settle()
 const accepted=await snapshot('accepted')
 checkShape(before,accepted)
 for(const [i,o] of accepted.objects.entries()){
  if(o.locked||o.id==='west')assert.deepEqual(o,before.objects[i])
  else if(o.kind==='road')assert.equal(o.material,industrial.road.material)
  else assert.equal(o.wall,industrial.building.wall)
 }
 await action('undo')
 assert.deepEqual(design(await snapshot('undone')),design(presets))
 await action('redo')
 assert.deepEqual(design(await snapshot('redone')),design(accepted))
 await open(path.join(dir,'accepted.mcs'))
 assert.deepEqual(design(await snapshot('reopened')),design(accepted))
 await openStyles()
 await preset(industrial.id).click()
 await loc('#styleDelete').click()
 await loc('#savePreset').click()
 await close()
 const deleted=await snapshot('deleted')
 assert.equal(deleted.stylePresets.length,3)
 assert.deepEqual(deleted.objects,accepted.objects)
 await action('undo')
 assert.deepEqual(design(await snapshot('restored')),design(accepted))

 // Revalidate a real linked region, using only this run's generated worlds.
 const {createFlatWorld}=require('../world/new-world.cjs')
 const worldName='临时风格复核'
 const make=(folder,state)=>createFlatWorld({parent:dir,folder,name:worldName,ground:64,
  spawn:{x:0,z:16},spawnRadius:4,patch:{format:'mc-map-patch-1',dimension:'minecraft:overworld',
   dataVersion:3465,palette:[state],changes:[[5,64,5,0,-1]]}})
 const base=await make('base','minecraft:stone'),other=await make('changed','minecraft:dirt')
 const street={...road,points:[{x:2,y:64,z:5},{x:24,y:64,z:5}]}
 const linked={...data,name:'关联底图 · 风格检查',objects:[street],marks:[],zones:[],
  world:{name:worldName,path:base.path,dimension:'minecraft:overworld',dataVersion:3465},
  view:{...data.view,x:10,y:64,z:5,mode:'map',zoom:10}}
 await open(await write('linked-source',linked),linked.name)
 await page.waitForFunction(()=>document.querySelector('#status').innerText.includes('只读'))
 await openStyles();await target(street);await review()
 await page.evaluate(()=>{
  document.querySelector('#styleApply').click()
  document.querySelector('#styleBar [data-do=close]').click()
 })
 await closed();await settle()
 assert(await loc('header [data-do=undo]').isDisabled())
 await openStyles();await target(street);await review()
 await fs.copyFile(path.join(other.path,'region/r.0.0.mca'),path.join(base.path,'region/r.0.0.mca'))
 await loc('#styleApply').click()
 await loc('#styleStudio[data-state=error]').waitFor()
 assert.match(await loc('#styleStatus').innerText(),/底图区块.*已变化/)
 assert(await loc('header [data-do=undo]').isDisabled())
 await shot('styles-stale')
 await review()
 await loc('#styleApply').click();await closed()
 const linkedAfter=await snapshot('linked-accepted')
 assert.equal(linkedAfter.objects[0].material,'minecraft:gray_concrete')
 assert.deepEqual(linkedAfter.patches,[])
 await action('undo')
 assert.deepEqual((await snapshot('linked-undone')).objects,[street])
 assert.deepEqual(errors,[])
 await fs.writeFile(path.join(dir,'timings.json'),JSON.stringify(timings,null,2))
 console.log('Style QA passed. Snapshots:',dir)
}
