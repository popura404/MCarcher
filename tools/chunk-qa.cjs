'use strict'
const path=require('node:path')
const fs=require('node:fs/promises')
const assert=require('node:assert/strict')
const {metadata,region,chunk}=require('../world/test/fixtures.cjs')
const {openWorld}=require('../world/index.cjs')

// Use only a newly created fixture, even when an external world is configured.
module.exports=async function chunkQA({a,page,loc,action,choose,settle,shot,output,errors}){
 const parent=await fs.mkdtemp(path.join(output,'chunk-ui-'))
 const root=path.join(parent,'区块检查')
 await fs.mkdir(root)
 if(process.argv.includes('--cancel-copy')){
  const folder=path.join(root,'data')
  await fs.mkdir(folder)
  for(let i=0;i<2048;i+=16)await Promise.all(Array.from({length:16},(_,n)=>
    fs.writeFile(path.join(folder,'fixture-'+(i+n)+'.dat'),Buffer.alloc(4096))))
 }
 await fs.writeFile(path.join(root,'level.dat'),metadata('区块检查'))
 const at=cx=>({cx,cz:0,raw:chunk(cx,0,[])})
 const neg=await region(path.join(root,'region'),-1,0,[at(-2),at(-1)])
 const pos=await region(path.join(root,'region'),0,0,[at(0),at(1)])
 await region(path.join(root,'entities'),-1,0,[at(-1)])
 await region(path.join(root,'poi'),0,0,[at(0)])
 const before=await fs.readFile(neg)
 const open=async()=>{
  await action('file')
  await loc('#menu [data-do=manageChunks]').click()
  assert.equal(await field('chunkMode').inputValue(),'copy')
 }
 const field=name=>loc('#chunkManager [data-field='+name+']')
 const coords=async(x1,x2)=>{
  for(const [key,n] of Object.entries({minCx:x1,minCz:0,maxCx:x2,maxCz:0}))await field(key).fill(String(n))
  await loc('#chunkPreview:enabled').waitFor()
 }
 const result=async()=>{
  await page.waitForFunction(()=>document.querySelector('#chunkDone')||document.querySelector('#dialogError')?.textContent,undefined,{timeout:30000})
  assert.equal(await loc('#dialogError').innerText(),'')
  const dir=await loc('#chunkDone .code').innerText()
  assert.equal(path.dirname(dir),parent)
  await loc('#dialog .actions [data-do=close]').click()
  return dir
 }
 const verify=async dir=>{
  const world=await openWorld(dir)
  try{
   const r=await world.manageChunks({action:'inspect',rect:{minCx:-2,minCz:0,maxCx:1,maxCz:0}})
   assert.deepEqual(r.sample.map(s=>s.terrain),[true,false,false,true])
   assert.equal(r.entities+r.poi,0)
  }finally{await world.close()}
 }
 await choose(root)
 await action('openWorld')
 await page.waitForFunction(()=>document.querySelector('#status').innerText.includes('只读'))
 await settle()
 await open()
 await coords(-2,0)
 await loc('#chunkSingle').click()
 await loc('#chunkProtect').click()
 await open()
 await coords(-2,0)
 await loc('#chunkAlign').click()
 await loc('#inspector [data-do=manageChunks]').click()
 await loc('#chunkPreview').click()
 await loc('#chunkDelete').waitFor()
 assert.deepEqual(await page.locator('#chunkCounts b').allInnerTexts(),['3','3','0','1','2'])
 const canvas=loc('#chunkGrid')
 await canvas.hover({position:{x:12,y:9}})
 assert.match(await loc('#chunkLocation').innerText(),/X -2.*受保护/)
 await canvas.hover()
 assert.match(await loc('#chunkData').innerText(),/地形.*实体.*出生点/)
 assert.ok(await page.evaluate(()=>document.getElementById('dialog').scrollHeight<=document.getElementById('dialog').clientHeight))
 await shot('chunk-preview')
 if(process.argv.includes('--cancel-copy')){
  await choose(parent)
  await loc('#chunkDelete').click()
  await loc('#chunkCancelCopy').waitFor()
  await shot('chunk-progress')
  await loc('#chunkCancelCopy').click()
  await loc('#chunkPreview:enabled').waitFor()
  assert.match(await loc('#dialogError').innerText(),/已取消复制/)
  assert.deepEqual(await fs.readdir(parent),[path.basename(root)])
  await loc('#chunkPreview').click()
 }
 await choose(parent)
 await loc('#chunkDelete').click()
 await verify(await result())
 assert.deepEqual(await fs.readFile(neg),before)
 const original=await fs.readFile(pos)
 await open()
 await coords(-2,0)
 await field('chunkMode').selectOption('in_place')
 await loc('#chunkPreview').click()
 await loc('#chunkDelete').waitFor()
 await shot('chunk-backup')
 await choose(parent)
 await loc('#chunkDelete').click()
 await loc('#chunkDelete:enabled').waitFor()
 assert.deepEqual(await fs.readFile(neg),before)
 assert.deepEqual(await fs.readFile(pos),original)
 if(process.argv.includes('--in-place')){
  await a.evaluate(({dialog})=>{dialog.showMessageBox=async()=>({response:1})})
  await choose(parent)
  await loc('#chunkDelete').click()
  const dir=await result()
  assert.deepEqual(await fs.readFile(path.join(dir,'files','region',path.basename(pos))),original)
  await verify(root)
  await open()
  await page.waitForFunction(()=>document.querySelector('#chunkEstimate')?.textContent.includes('没有可删除'))
  await shot('chunk-after')
 }
 assert.deepEqual(errors,[])
 console.log('Chunk controls passed',parent)
}
