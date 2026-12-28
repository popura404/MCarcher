'use strict'
const path=require('node:path'),fs=require('node:fs'),assert=require('node:assert/strict')
const {gunzipSync}=require('node:zlib')

module.exports=async({page,loc,shot,settle,action,errors,force,output,choose})=>{
 if(process.argv.includes('--shaded')){
  await action('file');await loc('#menu [data-do=new]').click()
  await page.waitForFunction(()=>document.querySelector('#name').textContent==='未命名工程')
  await settle()
  await action('planDistrict')
  await loc('#planning [data-field=shaded]').check()
  await loc('#planRun').click()
  await page.waitForFunction(()=>['ready','blocked','error'].includes(document.querySelector('#planning').dataset.state),null,{timeout:45000})
  assert.equal(await loc('#planning').getAttribute('data-state'),'ready',await loc('#planIssues').innerText())
  await loc('#planNext').click()
  await loc('#planNext').click()
  const summary=await loc('.planSummary').innerText()
  console.log(summary)
  assert.match(summary,/底商 48 间/)
  await shot('plan-shaded')
  await loc('#confirmPlan:enabled').click()
  await loc('dialog').waitFor({state:'hidden'})
  await settle()
  await action('save')
  await page.waitForFunction(()=>!document.title.startsWith('*'))
  const saved=JSON.parse(gunzipSync(fs.readFileSync(path.join(output,'未命名工程.mcs'))))
  assert.equal(saved.objects.filter(o=>o.kind==='building').length,12)
  await action('skills')
  await loc('[data-doc=china-districts]').click()
  await loc('[data-skill=shaded]').click()
  await loc('dialog').waitFor({state:'hidden'})
  await settle()
  if(process.env.MCARCHER_CLIENT_JAR){
   await choose(process.env.MCARCHER_CLIENT_JAR)
   await action('decorations')
   await loc('dialog[open]').waitFor()
   assert.equal(await loc('dialog h2').innerText(),'方块目录')
   await action('accept')
   await page.waitForFunction(()=>/· \d{3}/.test(document.querySelector('[data-do=decorations]').textContent),null,{timeout:30000})
   await page.waitForFunction(()=>!document.querySelector('[data-do=decorations]').textContent.includes('…'))
   await page.waitForTimeout(6500)
   console.log(await loc('[data-do=decorations]').getAttribute('title'))
   await shot('walk-shaded')
  }
  assert.deepEqual(errors,[])
  return
 }
 const expected=[
  ['','北苑会展城',12,6],['electronics','晶华电子街',16,7],
  ['workers','机电新村',18,7],['garden','晴岚花园',16,9],
  ['mill','江桥一棉',8,5],['industrial','海丰工业园',14,7],
  ['middle','城南一中',8,6],['university','江湾理工',13,6],['shaded','榕荫路',16,4]
 ]
 for(const [variant,name,buildings,roads] of expected){
  await action('file');await loc('#menu [data-do=new]').click()
  await page.waitForFunction(()=>document.querySelector('#name').textContent==='未命名工程')
  await action('rename');await loc('dialog [data-field=name]').fill(name);await action('accept')
  await loc('dialog').waitFor({state:'hidden'})
  await settle()
  await action('skills')
  await loc('[data-doc=china-districts]').click()
  for(const key of ['skillMCP','skillActive'])assert.equal(await loc('[data-field='+key+']').isChecked(),false)
  const picker=loc('[data-field=skillVariant]')
  assert.deepEqual(await picker.locator('option').evaluateAll(rows=>rows.map(row=>row.value)),expected.map(row=>row[0]))
  await picker.selectOption(variant)
  const id=variant||'convention'
  const images=page.locator('.districtPhotos img')
  assert.equal(await images.count(),3)
  assert.deepEqual(await images.evaluateAll(async els=>Promise.all(els.map(async el=>{
   await el.decode()
   return [el.getAttribute('src'),el.naturalWidth,el.naturalHeight]
  }))),['','-near','-street'].map(s=>['districts/'+id+s+'.jpg',1620,1080]))
  for(const n of [2,1,0]){
   await images.nth(n).click()
   assert.equal(await loc('[data-photo][aria-pressed=true] img').getAttribute('src'),await images.nth(n).getAttribute('src'))
  }
  const caption=await loc('.districtPhotos figcaption').innerText()
  for(const label of [name,buildings+' 栋',roads+' 条道路'])assert.ok(caption.includes(label),caption)
  if(!variant){
   for(const [w,h] of [[1120,720],[1366,768],[1920,1080]]){
    await force(w,h)
    assert.deepEqual(await page.evaluate(()=>[...document.querySelectorAll('.districtPhotos,.skMain,.skBar,#skillShelf')]
     .filter(el=>el.scrollWidth>el.clientWidth+2).map(el=>el.className)),[])
    await shot('district-shelf-'+w)
   }
  }
  await loc('[data-skill=preview]').click()
  await loc('#aiReview').waitFor()
  await action('accept')
  await loc('dialog').waitFor({state:'hidden'})
  await settle()
  await action('save')
  await page.waitForFunction(()=>!document.title.startsWith('*'))
  const file=path.join(output,name+'.mcs')
  const project=JSON.parse(gunzipSync(fs.readFileSync(file)))
  assert.equal(project.name,name)
  assert.equal(project.world,undefined)
  assert.equal(project.objects.filter(o=>o.kind==='building').length,buildings)
  assert.equal(project.objects.filter(o=>o.kind==='road').length,roads)
  assert.ok(project.objects.some(o=>o.kind==='prefab'))
  await shot('district-'+id)
  console.log(name,project.objects.length,'objects saved')
 }
 // Cancelling an unsaved switch keeps the current template project.
 await action('undo')
 const open=async key=>{
  await action('skills')
  await loc('[data-doc=china-districts]').click()
  await loc('[data-skill='+key+']').click()
 }
 await open('all')
 assert.equal(await loc('dialog h2').innerText(),'保留当前工程？')
 await action('close')
 assert.equal(await loc('#name').textContent(),expected.at(-1)[1])
 for(const [key,title,count,n] of [['all','大陆街区全景',230,8],['nineties','九十年代街区',110,4],['millennium','千禧年街区',120,4]]){
  await open(key)
  if(key==='all')await action('discard')
  await loc('dialog').waitFor({state:'hidden'})
  await settle()
  assert.equal(await loc('#name').textContent(),title)
  assert.equal(await page.locator('[data-do^="visit:"]').count(),n)
  await shot('city-'+key)
  if(key==='all'){
   const box=await loc('#layer').boundingBox()
   await page.mouse.move(box.x+box.width/2,box.y+box.height/2)
   await page.mouse.wheel(0,-100)
   await settle()
   assert.ok(await loc('[data-do="3d"]').evaluate(el=>el.classList.contains('on')))
  }
  await action('save')
  await page.waitForFunction(()=>document.querySelector('#toast').textContent.includes('工程已保存'))
  const file=path.join(output,title+'.mcs')
  const p=JSON.parse(gunzipSync(fs.readFileSync(file)))
  assert.equal(p.objects.length,count)
  assert.equal(p.marks.length,n)
  assert.equal(p.world,undefined)
  for(let i=0;i<n;i++){
   await action('visit:'+i)
   assert.ok((await loc('footer').innerText()).includes('X '+p.marks[i].x+' Y '+p.marks[i].y+' Z '+p.marks[i].z))
  }
  await settle()
  console.log(title,count,'objects and',n,'bookmarks')
 }
 await open('shaded')
 await loc('dialog').waitFor({state:'hidden'})
 await settle()
 assert.equal(await loc('#name').textContent(),'榕荫路')
 assert.equal(await page.locator('[data-do^="visit:"]').count(),8)
 assert.ok(await loc('[data-do="walk"]').evaluate(el=>el.classList.contains('on')))
 await shot('city-shaded')
 assert.deepEqual(errors,[])
}
