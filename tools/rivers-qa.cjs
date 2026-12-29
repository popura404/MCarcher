'use strict'
// Run after desktop:build with node tools/qa.cjs --rivers
const path=require('node:path'),fs=require('node:fs'),assert=require('node:assert/strict')
const {gunzipSync}=require('node:zlib')

module.exports=async function riversQA({a,page,loc,action,choose,settle,shot,output,errors,force}){
 const dir=fs.mkdtempSync(path.join(output,'rivers-'))
 const key=k=>page.keyboard.press(k)
 const btn=id=>loc('#'+id).click()
 const field=k=>loc('[data-field="rv'+k+'"]')
 const fill=async(k,v)=>{await field(k).fill(String(v));await field(k).press('Tab')}
 const setSegment=n=>field('Segment').selectOption(String(n))
 const preset=id=>loc('[data-rv-preset="'+id+'"]').click()
 const ready=()=>page.waitForFunction(()=>document.querySelector('#ntRun')?.disabled===false,undefined,{timeout:20000})
 const open=async(cmd='river')=>{
  await action(cmd)
  await loc('#rvSection svg').waitFor()
  await ready()
 }
 const run=async()=>{
  await btn('ntRun');await ready()
  assert(await loc('#ntApply').isEnabled(),await loc('#ntNote').innerText()+' / '+(await loc('#ntStats').innerText()).slice(0,500))
 }
 const apply=async()=>{
  await btn('ntApply')
  await loc('#ntWorkspace').waitFor({state:'hidden'})
  await loc('#layers .entry').waitFor()
 }
 const save=async name=>{
  const file=path.join(dir,name+'.mcs')
  await a.evaluate(({dialog},f)=>{dialog.showSaveDialog=async()=>({canceled:false,filePath:f})},file)
  await key('Control+Shift+s')
  await page.waitForFunction(()=>!document.title.startsWith('*'))
  assert(fs.existsSync(file))
  return {file,project:JSON.parse(gunzipSync(fs.readFileSync(file)))}
 }
 const checkLayout=async()=>{
  const bad=await page.evaluate(()=>{
   const elements=['#ntWorkspace','#ntRun','#viewProposal','#ntApply','#ntForm','#ntReview','#ntMap']
   return elements.filter(q=>{
    const el=document.querySelector(q),b=el.getBoundingClientRect()
    return !b.width||!b.height||b.left<0||b.top<0||b.right>innerWidth+1||b.bottom>innerHeight+1||
     el.scrollWidth>el.clientWidth+2
   })
  })
  assert.deepEqual(bad,[])
  for(const id of ['LeftMaterial','RightMaterial'])
   assert((await field(id).boundingBox()).width>=105,'岸材输入框过窄 '+id)
 }
 try{
  await key('Control+n')
  await force(1366,768)
  assert((await page.title()).endsWith('MCarcher v'+require('../package.json').version))
  await open()
  assert.equal(await page.locator('[data-rv-preset]').count(),5)
  await shot('river-empty')
  await checkLayout()
  const box=await loc('#ntMap').boundingBox()
  const point=(x,z)=>page.mouse.click(box.x+box.width*x,box.y+box.height*z)
  await point(.14,.59);await point(.36,.43);await point(.64,.43);await point(.85,.59)
  assert.equal(await page.locator('[data-field=rvSegment] option').count(),3)
  await setSegment(1)
  await preset('urban')
  await fill('Width',8);await fill('Depth',4)
  await fill('LeftWidth',4);await fill('LeftHeight',2);await fill('LeftMaterial','minecraft:stone_bricks')
  await fill('RightWidth',1);await fill('RightHeight',1);await fill('RightMaterial','minecraft:andesite')
  await btn('rvCopy');await setSegment(2);await btn('rvPaste')
  assert.equal(await field('LeftWidth').inputValue(),'4')
  await preset('flood');await preset('canal');await preset('irrigation')
  await setSegment(1)
  await btn('rvInsert')
  assert.equal(await page.locator('[data-field=rvSegment] option').count(),4)
  await btn('rvRemove')
  assert.equal(await page.locator('[data-field=rvSegment] option').count(),3)
  await setSegment(1)
  assert.equal(await field('RightMaterial').inputValue(),'minecraft:andesite')
  await shot('river-segments')
  for(const [w,h] of [[1024,680],[1920,1080],[1366,768]]){
   await force(w,h);await checkLayout();await shot('river-editor-'+w)
  }
  await run()
  await loc('[data-layer=water]').click()
  await shot('river-review')
  await fill('LeftHeight',3)
  assert(await loc('#ntApply').isDisabled())
  await run()
  await btn('viewProposal')
  await loc('#mapPreview').waitFor()
  await loc('[data-preview="3d"]').click()
  await settle();await shot('river-preview')
  await key('Escape')
  await loc('#ntApply').waitFor()
  await apply()
  await key('Control+z');await loc('#layers .entry').waitFor({state:'hidden'})
  await key('Control+y');await loc('#layers .entry').waitFor()
  const {file,project}=await save('三个河段')
  const first=project.objects[0]
  const segments=first.nature.parameters.segments
  assert.deepEqual(segments.map(s=>s.preset),['natural','urban','irrigation'])
  assert.deepEqual([segments[1].width,segments[1].depth,segments[1].left.height,segments[1].right.width],[8,4,3,1])
  await key('Control+n');await choose(file);await key('Control+Shift+o');await settle()
  await loc('#layers .entry').click()
  await open('natureEdit');await setSegment(1)
  assert.equal(await field('LeftHeight').inputValue(),'3')
  await fill('RightWidth',2);await run();await apply()
  const revised=(await save('原位重算')).project.objects
  assert.equal(revised.length,1)
  assert.equal(revised[0].id,first.id)
  assert.equal(revised[0].nature.revision,2)
  const expected=structuredClone(segments);expected[1].right.width=2
  assert.deepEqual(revised[0].nature.parameters.segments,expected)
  // Exercise actual pointer capture first, then set a reproducible section
  // and verify the complete editor -> pack -> project round trip.
  await loc('#layers .entry').click()
  await open('natureEdit');await setSegment(0)
  await loc('#rvNatural summary').click()
  await fill('Meander',.58);await fill('Erosion',.66);await fill('Bars',1)
  await setSegment(1)
  await fill('LeftWidth',6);await fill('RightWidth',4)
  await loc('#rvRightAdvanced summary').click()
  await fill('RightSlope',.75)
  await loc('#rvRightAdvanced summary').click()
  await loc('#rvLeftAdvanced summary').click()
  await fill('LeftSlope',.5)
  for(const [k,m] of [['Cap','smooth_stone'],['Wall','bricks'],['Base','deepslate']])await fill('Left'+k,'minecraft:'+m)
  for(const k of ['Path','Rail','Lamp','Tree'])await field('Left'+k).check()
  await fill('LeftLampSpacing',12)
  await btn('rvDraw')
  const svg=loc('#rvSection svg')
  const xy=async(x,y)=>svg.evaluate((el,[x,y])=>{
   const p=new DOMPoint(x,y).matrixTransform(el.getScreenCTM())
   return [p.x,p.y]
  },[x,y])
  const drag=async(x,y,u,v)=>{
   await page.mouse.move(...await xy(x,y));await page.mouse.down()
   await page.mouse.move(...await xy(u,v),{steps:12});await page.mouse.up()
  }
  await drag(272,184,485,260)
  assert.equal(await field('Slice').inputValue(),'bed')
  assert(await field('Depth').isDisabled())
  const painted=await field('Values').inputValue()
  await btn('rvUndo');assert(await field('Depth').isEnabled())
  await btn('rvRedo');assert(await field('Depth').isDisabled())
  assert.equal(await field('Values').inputValue(),painted)
  await drag(95,28,235,110)
  assert.equal(await field('Slice').inputValue(),'left')
  const exact=async(k,values)=>{
   await field('Slice').selectOption(k);await field('Values').fill(values.join(' '));await btn('rvSetValues')
   assert.equal(await field('Values').inputValue(),values.join(' '))
  }
  const profile=[1,2,4,5,5,3,3,1],steps=[1,1,2,2,4,4]
  await exact('left',steps);await exact('bed',profile)
  await btn('rvUndo');await btn('rvRedo')
  assert.equal(await field('Values').inputValue(),profile.join(' '))
  for(const [w,h] of [[1024,680],[1366,768],[1600,900]]){
   await force(w,h)
   for(const q of ['#rvDrawing','#rvDone','#rvSetValues','#rvSection svg']){
    const b=await loc(q).boundingBox()
    assert(b&&b.x>=0&&b.x+b.width<=w+1&&b.y+b.height<=h+1,q+' overflow '+w)
   }
   await shot('river-draw-'+w)
  }
  await btn('rvDone')
  await btn('rvLibrary')
  const title='亲水步道 · 双层台地'
  await loc('#rvPresetName').fill(title);await btn('rvSavePreset')
  await loc('#rvPresets section').waitFor()
  const pack=path.join(dir,'亲水步道.zip')
  await a.evaluate(({dialog},f)=>{dialog.showSaveDialog=async()=>({canceled:false,filePath:f})},pack)
  await loc('#rvPresets [data-act=export]').click()
  await page.waitForFunction(()=>document.querySelector('#rvShelfNote').textContent.includes('.zip'))
  const {manifest}=await require('../world/pack-files.cjs').readPack(pack)
  const section=manifest.riverPresets[0].segment
  assert.deepEqual(section.profile,profile);assert.deepEqual(section.left.steps,steps)
  assert.equal(section.right.slope,.75);assert.equal(section.left.slope,.5)
  assert.deepEqual(section.left.facilities,{path:true,rail:true,lampSpacing:12,treeSpacing:10})
  assert.deepEqual(['cap','wall','base'].map(k=>section.left[k][0].state),['minecraft:smooth_stone','minecraft:bricks','minecraft:deepslate[axis=y]'])
  await btn('rvShelfClose')
  await preset('flood')
  await btn('rvLibrary');await loc('#rvPresets [data-act=apply]').click()
  assert.equal(await field('Width').inputValue(),'8')
  await run();await shot('river-advanced');await apply()
  const custom=await save('阶梯河道')
  const savedSegments=custom.project.objects[0].nature.parameters.segments
  assert.deepEqual(savedSegments[1],section)
  assert.deepEqual(savedSegments[0].nature,{meander:.58,erosion:.66,bars:1})
  await action('skills');await choose(pack);await loc('[data-skill=import]').click()
  await loc('dialog [data-do=accept]').waitFor()
  assert((await loc('dialog').innerText()).includes(title))
  await action('accept')
  await loc('[data-pack="'+manifest.id+'"]').waitFor()
  await shot('river-installed');await key('Escape')
  await key('Control+n');await choose(custom.file);await key('Control+Shift+o');await settle()
  await loc('#layers .entry').click();await open('natureEdit');await setSegment(1)
  assert.equal(await field('LeftTreeSpacing').inputValue(),'10')
  await btn('rvLibrary');await shot('river-library')
  await loc('#rvPresets [data-act=remove]').click();await loc('#rvPresets [data-act=remove]').click()
  await btn('rvShelfClose');await preset('irrigation');await btn('rvLibrary')
  assert.equal(await page.locator('#rvPresets [data-act=remove]').count(),0)
  await loc('#rvPresets [data-act=apply]').click()
  await run();await apply()
  assert.deepEqual((await save('扩展包河道')).project.objects[0].nature.parameters.segments,savedSegments)
  await action('skills');await loc('[data-pack="'+manifest.id+'"]').click()
  await loc('[data-skill=uninstall]').click();await action('accept')
  await loc('#skillShelf').waitFor();await key('Escape')
  const examples=process.argv.includes('--portable')?path.join(require('./portable.cjs').folder,'示例'):
   path.resolve(__dirname,'../docs/examples')
  const load=async basename=>{
   await choose(path.join(examples,basename+'.mcs'));await key('Control+Shift+o');await settle()
  }
  await force(1600,900)
  await load('v0.10-river-design')
  const showcase=name=>page.locator('#layers .entry').filter({hasText:name})
  await showcase('亲水台地').waitFor()
  await loc('#toast').waitFor({state:'hidden'})
  await shot('river-design')
  await showcase('亲水台地').click()
  await open('natureEdit');await btn('rvDraw')
  await loc('#rvLeftAdvanced summary').click()
  await shot('river-terrace')
  await btn('rvDone');await run();await key('Escape')
  await showcase('曲水沙洲').click()
  await open('natureEdit')
  await loc('#rvNatural summary').click()
  await run();await loc('[data-layer=water]').click()
  await shot('river-shoals');await key('Escape')
  await load('v0.10-rivers')
  const mixed=page.locator('#layers .entry').filter({hasText:'混合河道'})
  await mixed.waitFor()
  await loc('#toast').waitFor({state:'hidden'})
  await shot('river-sample')
  await mixed.click();await open('natureEdit')
  await setSegment(3);await run()
  await checkLayout();await shot('river-mixed')
  await btn('rvToLeft')
  assert.equal(await field('LeftMaterial').inputValue(),await field('RightMaterial').inputValue())
  assert(await loc('#ntApply').isDisabled())
  await btn('rvAll')
  await setSegment(0)
  assert.equal(await field('Width').inputValue(),'8')
  await key('Escape')
  await load('v0.7-mixed')
  await page.locator('#layers .entry').filter({hasText:'西溪'}).click()
  await action('natureEdit')
  await loc('[data-field=ntWidthAt]').waitFor()
  await ready();await run();await key('Escape')
  assert.deepEqual(errors,[])
  console.log('River editor verified: segments, freehand, steps, bank layers, facilities, natural settings, ZIP installation, preview, undo, redo, reopen, revision')
 }catch(error){
  await shot('river-failed')
  console.error(await loc('#dialog').innerText().catch(()=>''),errors)
  throw error
 }
}
