'use strict'
const path=require('node:path'),fs=require('node:fs'),assert=require('node:assert/strict')
const {gunzipSync}=require('node:zlib')

module.exports=async({page,loc,shot,settle,action,errors,force,output})=>{
 const expected=[
  ['','北苑会展城',12,6],['electronics','晶华电子街',16,7],
  ['workers','机电新村',18,7],['garden','晴岚花园',16,9],
  ['mill','江桥一棉',8,5],['industrial','海丰工业园',14,7],
  ['middle','城南一中',8,6],['university','江湾理工',13,6]
 ]
 for(const [variant,name,buildings,roads] of expected){
  await action('skills')
  await loc('[data-doc=china-districts]').click()
  for(const key of ['skillMCP','skillActive'])assert.equal(await loc('[data-field='+key+']').isChecked(),false)
  const picker=loc('[data-field=skillVariant]')
  assert.deepEqual(await picker.locator('option').evaluateAll(rows=>rows.map(row=>row.value)),expected.map(row=>row[0]))
  await picker.selectOption(variant)
  const id=variant||'convention'
  const images=page.locator('.districtPhotos img')
  assert.equal(await images.count(),2)
  assert.deepEqual(await images.evaluateAll(async els=>Promise.all(els.map(async el=>{
   await el.decode()
   return [el.getAttribute('src'),el.naturalWidth,el.naturalHeight]
  }))),['','-near'].map(s=>['districts/'+id+s+'.jpg',1620,1080]))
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
  await loc('[data-skill=practice]').click()
  if(await loc('dialog h2').innerText()==='保留当前工程？')await action('discard')
  await loc('#aiReview').waitFor()
  await action('accept')
  await loc('dialog').waitFor({state:'hidden'})
  await settle()
  await action('save')
  await page.waitForFunction(()=>!document.title.startsWith('*'))
  const file=path.join(output,name+'练习.mcs')
  const project=JSON.parse(gunzipSync(fs.readFileSync(file)))
  assert.equal(project.name,name+'练习')
  assert.equal(project.world,undefined)
  assert.equal(project.objects.filter(o=>o.kind==='building').length,buildings)
  assert.equal(project.objects.filter(o=>o.kind==='road').length,roads)
  assert.ok(project.objects.some(o=>o.kind==='prefab'))
  await shot('district-'+id)
  console.log(name,project.objects.length,'objects saved')
 }
 assert.deepEqual(errors,[])
}
