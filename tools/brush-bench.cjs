'use strict'
const fs=require('node:fs'),path=require('node:path'),os=require('node:os')
const assert=require('node:assert/strict')
const round=x=>Math.round(x*100)/100
function summary(values){
 const [cold,...v]=values
 v.sort((a,b)=>a-b)
 return {cold:round(cold),median:round((v[9]+v[10])/2),p95:round(v[18]),max:round(v[19]),values:values.map(round)}
}
module.exports=async function brushBenchmark({a,page,loc,action,shot,output,errors}){
 const field=k=>loc('#ntForm [data-field=nt'+k+']')
 const fill=async(k,v)=>{await field(k).fill(String(v));await field(k).press('Tab')}
 const area=async(w,d)=>{
  for(const [key,val] of Object.entries({MinX:-w/2,MinZ:-d/2,MaxX:w/2-1,MaxZ:d/2-1}))await fill(key,val)
 }
 await page.keyboard.press('Control+n')
 await action('nature')
 await loc('#ntMap').waitFor()
 await loc('#ntRun:enabled').waitFor()
 await field('Kind').selectOption('brush')
 const w=Number(process.env.BRUSH_SIDE)||256
 await area(w,w)
 await fill('Radius',32)
 await loc('#ntReload').click()
 await loc('#ntRun:enabled').waitFor()
 await loc('[data-layer=height]').click()
 await page.evaluate(()=>{
  const canvas=document.getElementById('ntMap')
  const trigger=document.getElementById('ntApply')
  const stop=document.getElementById('ntStop')
  window.bench=[]
  let start,up
  canvas.addEventListener('pointerdown',e=>{start=e.timeStamp},{capture:true})
  canvas.addEventListener('pointerup',e=>{up=e.timeStamp},{capture:true})
  const done=new MutationObserver(()=>{
   if(trigger.disabled||!up)return
   const ready=performance.now()
   const input=start,released=up
   up=0
   requestAnimationFrame(()=>window.bench.push({draw:performance.now()-input,ready:ready-input,release:ready-released}))
  })
  done.observe(trigger,{attributes:true,attributeFilter:['disabled']})
  stop.addEventListener('click',e=>{
   const start=e.timeStamp
   requestAnimationFrame(()=>window.cancelTime=performance.now()-start)
  },{capture:true})
 })
 const memory=()=>a.evaluate(({app})=>app.getAppMetrics().reduce((sum,x)=>sum+x.memory.workingSetSize,0))
 let peak=await memory()
 const r=await loc('#ntMap').boundingBox()
 for(let i=0;i<21;i++){
  const dx=(i%5-2)*5,dz=(Math.floor(i/5)-2)*4
  const k=Math.min((r.width-34)/w,(r.height-58)/w)
  await page.mouse.click(r.x+r.width/2+dx*k,r.y+r.height/2+10+dz*k)
  await page.waitForFunction(n=>window.bench.length>n,i)
  assert.match(await loc('#ntLegend').innerText(),/64 . 68/)
  peak=Math.max(peak,await memory())
 }
 const measured=await page.evaluate(()=>window.bench)
 await shot('v0.7-brush-radius-32')
 await field('Kind').selectOption('plants')
 await area(640,512)
 await loc('#ntRun').click()
 await loc('#ntStop').click()
 await page.waitForFunction(()=>window.cancelTime!==undefined)
 await loc('#ntRun:enabled').waitFor()
 assert(await loc('#ntApply').isDisabled())
 await page.waitForTimeout(1050)
 assert.match(await loc('#ntNote').innerText(),/已停止/)
 assert(await loc('#ntApply').isDisabled())
 await page.keyboard.press('Escape')
 assert.equal(await page.locator('#layers .entry').count(),0)
 assert.deepEqual(errors,[])
 const results={
  system:os.platform()+' '+os.release(),cpu:os.cpus()[0].model,ramGiB:round(os.totalmem()/2**30),
  version:await a.evaluate(()=>process.versions.electron),resolution:[1920,1080],seed:1997,
  width:w,depth:w,radius:32,mode:'raise by 4 over flat ground at Y64, full design height raster',
  command:'node tools/qa.cjs --brush-bench',hotRuns:20,
  pointerDownToPreviewFrameMs:summary(measured.map(t=>t.draw)),
  pointerDownToReadyMs:summary(measured.map(t=>t.ready)),
  pointerUpToReadyMs:summary(measured.map(t=>t.release)),
  peakSumOfWorkingSetsMiB:round(peak/1024),
  cancelArea:[640,512],cancelToFrameMs:round(await page.evaluate(()=>window.cancelTime))
 }
 console.log(JSON.stringify(results,null,1))
 fs.writeFileSync(path.join(output,'brush.json'),JSON.stringify(results,null,2)+'\n')
 assert(results.cancelToFrameMs<1000)
 assert(results.pointerDownToPreviewFrameMs.p95<=100,'brush P95 exceeds 100 ms')
}
