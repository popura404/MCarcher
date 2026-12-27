'use strict'
const path=require('node:path'),fs=require('node:fs'),assert=require('node:assert/strict')
const example=f=>path.resolve(__dirname,'../docs/examples/v0.7-'+f)
module.exports=async function terrainQA(api){
 const {a,page,loc,action,choose,settle,shot,output,errors,force,name}=api
 const printed=async name=>{await settle();await shot('v0.7-'+name)}
 const load=async file=>{
  await choose(file);await page.keyboard.press('Control+Shift+o')
  await settle()
  await page.waitForFunction(()=>!!document.querySelector('[data-do="fold:terrain"]')&&!document.querySelector('#dialog').open)
 }
 if(name==='terrain-samples'){
  for(const key of ['snapshot','heightmap','comparison']){
   await load(example(key+'.mcs'))
   await action('3d');await settle()
   await page.keyboard.press('F4')
   await page.mouse.move(960,575)
   await page.mouse.wheel(0,-200);await page.waitForTimeout(100)
   await page.mouse.wheel(0,-200)
   await printed(key+'-3d')
   console.log(key,await page.title(),await loc('footer').innerText())
   await page.keyboard.press('F4')
  }
  assert.deepEqual(errors,[])
  return
 }
 const dir=fs.mkdtempSync(path.join(output,'terrain-'))
 const file=path.join(dir,'重开.mcs'),original=path.join(dir,'原场地.mcs')
 const zip=example('source.zip')
 const key=k=>page.keyboard.press(k)
 const field=k=>loc('#ntForm [data-field="nt'+k+'"]')
 const fill=async(k,n)=>{await field(k).fill(String(n));await field(k).press('Tab')}
 const range=async({minX=-32,maxX=31,minY=52,maxY=79,minZ=-24,maxZ=23}={})=>{
  for(const [k,v] of Object.entries({MinX:minX,MaxX:maxX,MinY:minY,MaxY:maxY,MinZ:minZ,MaxZ:maxZ}))await fill(k,v)
 }
 const read=p=>JSON.parse(require('node:zlib').gunzipSync(fs.readFileSync(p)))
 const saveTo=dst=>a.evaluate(({dialog},f)=>{dialog.showSaveDialog=async()=>({canceled:false,filePath:f})},dst)
 const run=async()=>{
  await loc('#ntRun').click()
  await page.waitForFunction(()=>!document.querySelector('#ntRun').disabled,undefined,{timeout:40000})
  assert(await loc('#ntApply').isEnabled(),await loc('#ntNote').innerText()+' / '+(await loc('#ntStats').innerText()).slice(0,450))
 }
 const entry=async()=>{
  await action('nature');await loc('#ntMap').waitFor()
  await page.waitForFunction(()=>!document.querySelector('#ntRun').disabled)
 }
 const preview=async suffix=>{
  await loc('#viewProposal').click()
  await loc('#mapPreview').waitFor()
  await loc('[data-preview="3d"]').click()
  await printed(suffix)
  await key('q');await settle();await key('q')
  await key('Escape')
  await loc('#mapPreview').waitFor({state:'hidden'})
  await loc('#ntApply').waitFor()
 }
 const checkBox=async()=>{
  const metrics=await page.evaluate(()=>{
   const r=document.querySelector('#ntWorkspace').getBoundingClientRect()
   const ok=['#ntRun','#viewProposal','#ntApply','.nt-actions [data-do=close]'].every(q=>{
    const el=document.querySelector(q),b=el.getBoundingClientRect()
    return el.contains(document.elementFromPoint(b.x+b.width/2,b.y+b.height/2))
   })
   return {ok,visible:r.x>=0&&r.y>=0&&r.bottom<=innerHeight&&r.right<=innerWidth}
  })
  assert.deepEqual(metrics,{ok:true,visible:true})
 }
 const open=async f=>{await choose(f);await key('Control+Shift+o');await settle()}
 const click=async sel=>loc(sel).click()
 const put=async(k,f)=>{await choose(example(f));await click('#nt'+k)}
 const source=path.join(dir,'world')
 if(name==='bundle'){
  const {splitWorld}=await import('../tests/fixtures/split-world.mjs')
  const test=await splitWorld(dir)
  await open(test.project)
  await action('export')
  await loc('dialog[open] [data-do=accept]').waitFor({timeout:60000})
  const msg=await loc('dialog[open]').innerText()
  assert.match(msg,/分批施工/)
  assert.match(msg,/524,288/)
  assert.match(msg,/mcarcher-001[\s\S]*mcarcher-002[\s\S]*回退顺序[\s\S]*mcarcher-002[\s\S]*mcarcher-001/)
  await shot('v0.7-bundle')
  await choose(dir)
  await action('accept')
  await loc('dialog[open]').waitFor({state:'hidden',timeout:60000})
  const dirs=fs.readdirSync(dir).filter(d=>d.startsWith('MCarcher-'))
  assert.equal(dirs.length,1)
  const output=path.join(dir,dirs[0])
  assert.deepEqual(fs.readdirSync(output).sort(),['mcarcher-001.json','mcarcher-002.json','施工与回退顺序.txt'])
  const total=['mcarcher-001.json','mcarcher-002.json'].reduce((n,file)=>{
   const data=JSON.parse(fs.readFileSync(path.join(output,file),'utf8'))
   assert(data.changes.length>0&&data.changes.length<=500000)
   return n+data.changes.length
  },0)
  assert.equal(total,524288)
  assert.deepEqual(fs.readFileSync(test.file),test.original)
  assert.deepEqual(errors,[])
  console.log('Linked desktop export · 524,288 checked cells, two JSONs and a reverse undo manifest, source region unchanged')
  return
 }
 const {unpackTerrainWorld}=await import('./nature-example.mjs')
 await unpackTerrainWorld(zip,'MCarcher-Valley',source)
 const digest=()=>fs.readdirSync(source,{recursive:true}).sort().filter(f=>fs.statSync(path.join(source,f)).isFile())
  .map(f=>require('node:crypto').createHash('sha256').update(fs.readFileSync(path.join(source,f))).digest('hex'))
 const hash=digest()
 if(name==='biomes'){
  const point=async(f,g)=>{
   const r=await loc('#ntMap').boundingBox()
   await page.mouse.click(r.x+r.width*f,r.y+r.height*g)
  }
  const commit=async()=>{
   await click('#ntApply');await loc('#ntWorkspace').waitFor({state:'hidden'})
   await loc('#layers .entry').waitFor()
  }
  const save=async dst=>{
   await saveTo(dst);await key('Control+s');await page.waitForFunction(()=>!document.title.startsWith('*'))
   return read(dst)
  }
  await key('Control+n');await entry()
  await range({minX:-8,maxX:-1,minY:64,maxY:71,minZ:-8,maxZ:-1})
  await field('Kind').selectOption('biome')
  await field('Mode').selectOption('column')
  await fill('Quart','notinstalled:fen')
  await click('#ntRun')
  await page.waitForFunction(()=>/未注册|未知/.test(document.querySelector('#ntNote').textContent))
  assert(await loc('#ntApply').isDisabled())
  await fill('Quart','minecraft:river');await run()
  assert.match(await loc('#ntStats').innerText(),/改动方块\s*0\s*群系单元\s*8/)
  await point(.5,.5);await loc('[data-run]').waitFor()
  assert.match(await loc('#ntProbe').innerText(),/minecraft:river/)
  for(const [w,h] of [[1020,670],[1366,768],[1920,1080]]){
   await force(w,h);await checkBox()
   await shot('v0.7-biome-'+w)
  }
  await commit()
  const data=await save(file)
  assert.equal(data.format,'mc-map-studio-3')
  assert.equal(data.objects[0].nature.parameters.id,'minecraft:river')
  await key('Control+n');await open(file)
  await choose(dir);await action('newWorld')
  await loc('dialog[open] [data-field=worldName]').fill('群系负坐标独立测试')
  await loc('dialog[open] [data-field=spawnRadius]').fill('1')
  await action('accept')
  await loc('dialog[open] .code').waitFor({timeout:30000})
  const folder=await loc('dialog[open] .code').textContent()
  assert.equal(path.dirname(folder),dir)
  const {openWorld,biomeAt,blockAt}=require('../world/index.cjs')
  const world=await openWorld(folder)
  try{
   const c=await world.getChunk(-1,-1,true)
   for(let x=-16;x<0;x++)for(let z=-16;z<0;z++)for(let y=64;y<80;y++){
    assert.equal(biomeAt(c,x,y,z),x>=-8&&z>=-8&&y<72?'minecraft:river':'minecraft:plains')
    assert.equal(blockAt(c,x,y,z).split('[')[0],y===64?'minecraft:grass_block':'minecraft:air')
   }
  }finally{await world.close()}
  await action('close')
  await key('Control+n');await entry()
  await field('Kind').selectOption('brush');await fill('Hard',1)
  await point(.5,.5)
  await loc('#ntApply:enabled').waitFor()
  await click('[data-layer=height]')
  await click('#ntStats summary')
  assert.match(await loc('#ntStats').innerText(),/64 → 68/)
  await printed('brush');await commit()
  await key('Control+z');await page.waitForFunction(()=>!document.querySelector('#layers .entry'))
  await key('Control+y');await loc('#layers .entry').waitFor()
  const stroke=await save(path.join(dir,'笔刷.mcs'))
  assert.equal(stroke.objects[0].nature.parameters.amount,4)
  assert.equal(stroke.objects[0].nature.parameters.hardness,1)
  await key('Control+n');await entry()
  await field('Kind').selectOption('river')
  await point(.26,.46);await point(.50,.58);await point(.74,.46)
  await field('Point').selectOption('1');await fill('WidthAt',24)
  await field('Bank').check();await fill('material','minecraft:sand')
  await field('DrawBiome').check()
  await run()
  assert.match(await loc('#ntStats').innerText(),/水面列 \/ 最深\s*[^\n]+ \/ 4/)
  await click('[data-layer=water]');await printed('river')
  await preview('river-3d');await commit()
  await entry();await field('Kind').selectOption('plants');await run()
  assert.match(await loc('#ntStats').innerText(),/栽种 \/ 擦除\s*[1-9]/)
  await printed('plants');await commit()
  const valley=await save(path.join(dir,'河岸.mcs'))
  assert.equal(valley.objects[0].nature.parameters.points[1].width,24)
  assert.equal(valley.objects[1].nature.parameters.spacing,5)
  await load(example('mixed.mcs'))
  await action('3d');await settle();await key('F4')
  await page.waitForFunction(()=>getComputedStyle(document.querySelector('#toast')).opacity==='0'||document.querySelector('#toast').offsetHeight===0)
  await printed('mixed-3d')
  const zoom=async()=>Number((await loc('footer').innerText()).match(/([0-9.]+) px\/格/)?.[1])
  const before=await zoom()
  await page.mouse.move(960,555);await page.mouse.wheel(0,-380);await page.waitForTimeout(180)
  await page.mouse.wheel(0,-380);await settle()
  assert(await zoom()>before*1.5,'镜头未随滚轮移动')
  const timing=await page.evaluate(async()=>{
   const t=performance.now()
   for(let i=0;i<4;i++)await new Promise(r=>requestAnimationFrame(r))
   return performance.now()-t
  })
  console.log('Mixed terrain close-up, four animation frames in',timing.toFixed(1),'ms')
  await shot('v0.7-mixed-valley');await key('F4')
  assert.deepEqual(errors,[])
  console.log('T6–T10 desktop · 8 river and 56 unchanged quart cells, 4096 unchanged blocks, brush 64 → 68, variable river, shore and woodland verified')
  return
 }
 if(name==='terrain'){
  fs.copyFileSync(example('site.mcs'),original)
  await open(original)
  await entry()
  await range()
  await put('LoadHeight','heightmap.png')
  await loc('#ntGray').hover()
  assert.match(await loc('#ntImage').innerText(),/原像素.*灰度/)
  for(const [k,v] of Object.entries({X:-32,Z:-24,Low:0,High:255,Base:52}))await fill(k,v)
  await field('Sampling').selectOption('nearest')
  await put('Loadwet','wet.png')
  await fill('Level',63)
  await put('OpenRecipe','recipe.json')
  assert.match(await loc('#ntRecipeName').innerText(),/表土/)
  await run()
  await click('[data-layer=diff]')
  assert.match(await loc('#ntLegend').innerText(),/地下未提供/)
  await click('[data-layer=compare]')
  await click('#ntProfile')
  const point=async(f,g)=>{
   const r=await loc('#ntMap').boundingBox()
   await page.mouse.click(r.x+r.width*f,r.y+r.height*g)
  }
  await point(.73,.36);await point(.76,.66)
  await loc('#ntTransect').waitFor()
  await point(.75,.5);await loc('[data-run]').waitFor()
  await page.mouse.move(1,1)
  await printed('heightmap-workflow')
  for(const [w,h] of [[1020,670],[1366,768],[1920,1080]]){
   await force(w,h);await checkBox()
   if(w!==1920)await shot('v0.7-terrain-'+w)
  }
  await preview('heightmap-preview')
  await click('#ntApply');await loc('#ntWorkspace').waitFor({state:'hidden'})
  await key('Control+z');await page.waitForFunction(()=>!document.querySelector('#layers .entry'))
  await key('Control+y');await loc('#layers .entry').waitFor()
  await saveTo(file);await key('Control+s')
  await page.waitForFunction(()=>!document.title.startsWith('*'))
  const p=read(file),expected=read(example('heightmap.mcs'))
  assert.equal(p.format,'mc-map-studio-3')
  assert.deepEqual(fs.readFileSync(original),fs.readFileSync(example('site.mcs')))
  assert.equal(JSON.stringify(p.objects[0].nature.chunks)===JSON.stringify(expected.objects[0].nature.chunks),true,'heightmap tile mismatch')
  await key('Control+n');await open(file)
  await loc('#layers .entry').click();await action('natureEdit')
  await loc('#ntMap').waitFor()
  assert.equal(await field('High').inputValue(),'255')
  await run();await key('Escape')
  assert.equal(await page.title().then(s=>s.startsWith('*')),false)
  await choose(source);await key('Control+o');await settle()
  await entry();await range()
  await field('Kind').selectOption('snapshot')
  await run()
  assert.match(await loc('#ntApply').innerText(),/独立工程/)
  await click('[data-layer=diff]')
  assert.match(await loc('#ntLegend').innerText(),/方块差异 0 \/ 86016/)
  await click('[data-layer=compare]')
  await preview('snapshot-preview')
  const offline=path.join(dir,'独立原貌.mcs')
  await saveTo(offline);await click('#ntApply');await loc('#ntWorkspace').waitFor({state:'hidden'})
  assert.deepEqual(digest(),hash)
  const detached=read(offline)
  assert.equal(detached.world,undefined)
  assert.equal(JSON.stringify(detached.objects[0].nature.chunks)===JSON.stringify(read(example('snapshot.mcs')).objects[0].nature.chunks),true,'snapshot tile mismatch')
  await open(offline);await entry()
  await field('Kind').selectOption('strata');await range()
  await click('#ntExtract')
  await page.waitForFunction(()=>/已取样/.test(document.querySelector('#ntNote').textContent))
  await click('#ntEditRecipe')
  await loc('#terrainRecipe').waitFor()
  await printed('recipe')
  await click('[data-recipe=cancel]')
  await key('Escape')
  assert.deepEqual(errors,[])
  console.log('T1–T5 desktop · both sources, PNG and JSON, section, 3D, history, protected old project, all packed tiles, offline reopen and three window sizes verified')
  return
 }
 throw Error('未识别的测试场景')

}
