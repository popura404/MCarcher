'use strict'
const fs=require('node:fs/promises')
const path=require('node:path')
const assert=require('node:assert/strict')
const {gunzipSync}=require('node:zlib')
const {metadata,region,section,chunk}=require('../world/test/fixtures.cjs')

// Deliberately keep Electron's save chooser pending while a second writer
// changes this temporary Anvil region. No game instance or existing save.
module.exports=async({a,page,loc,action,choose,settle,shot,set,output,errors})=>{
 const parent=await fs.mkdtemp(path.join(output,'patch-review-'))
 const town=path.join(parent,'Town'),file=path.join(parent,'Town.mcs'),patch=path.join(parent,'build.json')
 const level=path.join(town,'level.dat')
 await fs.mkdir(town)
 await fs.writeFile(level,metadata('Town'))
 const palette=['minecraft:air','minecraft:stone','minecraft:diamond_block']
 async function replace(cells={}){
  const floor=section(4,palette,i=>cells[i]??Number(i<2))
  return region(path.join(town,'region'),0,0,[{cx:0,cz:0,raw:chunk(0,0,[floor])}])
 }
 const source=await replace()
 await a.evaluate(({dialog},{file,patch})=>{
  dialog.showSaveDialog=async(_win,options)=>{
   if(options.defaultPath!=='build.json')return {canceled:false,filePath:file}
   return new Promise(resolve=>{
    global.__patchAnswer=canceled=>{
     delete global.__patchAnswer
     resolve({canceled,filePath:patch})
    }
   })
  }
 },{file,patch})
 const answer=(cancel=false)=>a.evaluate((_m,c)=>global.__patchAnswer(c),cancel)
 async function pick(){
  await action('accept')
  for(let i=0;i<100;i++){
   if(await a.evaluate(()=>!!global.__patchAnswer))return
   await page.waitForTimeout(30)
  }
  assert.fail('未弹出施工包保存对话框')
 }
 const closed=()=>loc('dialog[open]').waitFor({state:'hidden'})
 const saved=async()=>{
  await action('save')
  await page.waitForFunction(()=>!document.title.startsWith('*'))
  return JSON.parse(gunzipSync(await fs.readFile(file)))
 }
 const noFile=()=>assert.rejects(fs.readFile(patch),{code:'ENOENT'})
 async function preview(count=4){
  await action('crop')
  await loc('dialog[open] .reviewScope').waitFor()
  assert.match(await loc('dialog').innerText(),new RegExp(count+' 处变更'))
 }
 async function refused(){
  await answer()
  await page.waitForFunction(()=>document.querySelector('#dialogError')?.textContent.includes('重新预检'))
  await noFile()
 }
 await choose(town)
 await action('openWorld')
 await page.waitForFunction(()=>document.querySelector('#status').innerText.includes('只读'))
 await settle()
 await action('file')
 await loc('#menu [data-do=manageChunks]').click()
 for(const key of ['minCx','maxCx','minCz','maxCz'])await set(key,0,'#chunkManager')
 await loc('#chunkAlign').click()
 for(const [key,value] of Object.entries({maxX:1,maxZ:0,minY:64,maxY:64}))await set(key,value)
 await action('moveArea')
 await loc('#selectionInput').waitFor()
 await action('accept')
 await loc('#selectionReview').waitFor()
 assert.equal(await loc('#selectionChanged').innerText(),'4')
 await action('accept')
 await closed()
 // The selection now covers only the destination. A one-sided export must fail.
 await action('crop')
 await page.waitForFunction(()=>document.querySelector('#toast').innerText.includes('移动选区不可分段导出'))
 await noFile()
 await set('minX',0)
 await preview()
 await pick()
 await answer(true)
 await loc('dialog[open] [data-do=accept]:enabled').waitFor()
 await noFile()
 await pick()
 await replace({0:2})
 await refused()
 await shot('patch-stale')
 await action('close')
 const before=await saved()
 assert.deepEqual(before.patches,[])
 assert.equal(before.objects.length,1)
 assert.equal(before.objects[0].selectionMove,true)
 // A previously matching destination becoming empty adds a row to the packet.
 await replace({2:1})
 await preview(3)
 await pick()
 await replace()
 await refused()
 await action('close')
 await preview()
 await pick()
 await fs.writeFile(level,metadata('ReplacedWorld'))
 await refused()
 assert.match(await loc('#dialogError').innerText(),/重新关联原世界/)
 await action('close')
 await fs.writeFile(level,metadata('Town'))
 // An unrelated change in the same chunk must not invalidate a clean recheck.
 await preview()
 await pick()
 await replace({9:2})
 const unchanged=await fs.readFile(source)
 await answer()
 await closed()
 const packet=JSON.parse(await fs.readFile(patch,'utf8'))
 assert.equal(packet.changes.length,4)
 for(const [x,y,z,to,from] of packet.changes){
  assert.deepEqual([y,z],[64,0])
  assert.equal(packet.palette[from],palette[Number(x<2)])
  assert.equal(packet.palette[to],palette[Number(x>=2)])
 }
 const after=await saved()
 assert.deepEqual(after.objects,before.objects)
 assert.equal(after.patches.length,1)
 assert.equal(after.patches[0].changes.length,4)
 assert.equal(after.patches[0].status,'pending')
 assert.deepEqual(await fs.readFile(source),unchanged)
 assert.deepEqual(errors,[])
 console.log('Patch review: cancel, changed source, omitted row, world identity, unrelated edit, 4 cells and single pending history OK')
}
