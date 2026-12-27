'use strict'
// node tools/build-desktop.cjs
// node tools/landscape-bench.cjs [--project offline.mcs] [--at x,y,z]
//   [--seconds 3 --warm 1] [--report docs/verification/v0.7-navigation.json]
// No access to a live save. Exercise the real desktop build and camera via
// its ordinary pointer and keyboard listeners in a separate hidden process.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os')
const {gzipSync,gunzipSync}=require('node:zlib')
const {parseArgs}=require('node:util')
const assert=require('node:assert/strict')
const root=path.resolve(__dirname,'..')
if(process.versions.electron){
 const electron=require('electron'),{app,dialog,BrowserWindow}=electron
 const {profile}=JSON.parse(process.env.MCARCHER_LANDSCAPE)
 app.setPath('userData',profile)
 app.whenReady().then(()=>{
  const stats=global.__landscapeMemory={peak:0,runPeak:0,samples:0,byType:{}}
  setInterval(()=>{
   const totals={}
   for(const {type,memory} of app.getAppMetrics())totals[type]=(totals[type]||0)+memory.workingSetSize
   const sum=Object.values(totals).reduce((a,b)=>a+b,0)
   if(sum>stats.peak){stats.peak=sum;stats.byType=totals}
   stats.runPeak=Math.max(stats.runPeak,sum)
   stats.samples++
  },250).unref()
 })
 function BenchWindow(opts){
  const win=new BrowserWindow({...opts,show:false,webPreferences:{...opts.webPreferences,backgroundThrottling:false,offscreen:true}})
  win.show=()=>{}
  win.setContentSize(1920,1080)
  win.webContents.setFrameRate(60)
  return win
 }
 dialog.showOpenDialog=dialog.showSaveDialog=async()=>({canceled:true})
 dialog.showMessageBox=async(_w,o)=>{throw Error('Unexpected dialog during read-only benchmark: '+o.message)}
 const filename=path.join(root,'desktop','main.cjs')
 const req=require('node:module').createRequire(filename)
 const bench=Object.create(electron,{BrowserWindow:{value:BenchWindow}})
 require('node:vm').compileFunction(fs.readFileSync(filename,'utf8'),['require','__dirname'],{filename})(
  id=>id==='electron'?bench:req(id),path.dirname(filename))
 return
}
const args=parseArgs({options:Object.fromEntries(['project','at','seconds','warm','report'].map(key=>[key,{type:'string'}]))}).values
const seconds=Number(args.seconds??10),warm=Number(args.warm??20)
assert(Number.isInteger(seconds)&&seconds>=2&&seconds<=120,'--seconds must be an integer in [2,120]')
assert(Number.isInteger(warm)&&warm>=0&&warm<=100,'--warm must be an integer in [0,100]')
const complete=seconds===10&&warm===20
const round=n=>+n.toFixed(1)
const mib=kib=>round(kib/1024)
function percentiles(values){
 const times=[...values].sort((a,b)=>a-b)
 assert(times.length>0,'No samples')
 const at=p=>round(times[Math.ceil(p*times.length)-1])
 return {p50:at(.5),p95:at(.95),max:at(1)}
}
function frames(t){
 return {frames:t.length,...percentiles(t),over50:t.filter(x=>round(x)>50).length}
}
async function scenario(){
 const {landscape,landscapeCamera,projectText,parseProject}=await import('../tests/fixtures/landscape.mjs')
 const camera={...landscapeCamera}
 if(args.at){
  assert(/^-?\d+,-?\d+,-?\d+$/.test(args.at),'--at must be x,y,z')
  const [x,y,z]=args.at.split(',').map(Number)
  assert(Math.abs(x)<30000000&&Math.abs(z)<30000000&&y>=-2048&&y<=2047,'Coordinates out of range')
  Object.assign(camera,{x,y,z})
 }
 let project,meta
 if(args.project){
  const file=fs.realpathSync(args.project),maxOutputLength=256*1024*1024
  assert(/\.mcs$/i.test(file)&&fs.statSync(file).size<=maxOutputLength,'Expected a .mcs up to 256 MiB')
  const raw=fs.readFileSync(file)
  project=parseProject((raw[0]===31?gunzipSync(raw,{maxOutputLength}):raw).toString('utf8'))
  assert(!project.world,'This benchmark only accepts offline projects')
  if(project.catalog)project.catalog={...project.catalog,sources:[]}
  meta={fixture:path.basename(file)}
 }else{
  const valley=await landscape()
  project=valley.project
  meta={fixture:'tests/fixtures/landscape.mjs',area:valley.area,seed:valley.seed,layers:valley.details}
 }
 const {text,format}=projectText(project,camera)
 const bytes=gzipSync(text)
 return {bytes,name:project.name,scene:{...meta,format,camera,objects:project.objects.length,compressedBytes:bytes.length}}
}
async function measure(page,seconds){
 const point=await page.evaluate(()=>{
  const layer=document.getElementById('layer')
  const {x,y,width,height}=layer.getBoundingClientRect()
  layer.addEventListener('pointerdown',e=>{window.__landscapePtr={x:e.clientX,y:e.clientY,id:e.pointerId}},{once:true})
  return {x:Math.round(x+width/2),y:Math.round(y+height/2)}
 })
 await page.mouse.move(point.x,point.y)
 await page.mouse.down({button:'middle'})
 try{
  return await page.evaluate(async duration=>{
   const layer=document.getElementById('layer'),{x,y,id}=window.__landscapePtr
   if(!layer.hasPointerCapture(id))throw Error('Orbit was not captured')
   const key=(type,k)=>document.dispatchEvent(new KeyboardEvent(type,{key:k,bubbles:true}))
   const move=(dx,dy)=>layer.dispatchEvent(new PointerEvent('pointermove',{
    pointerId:id,pointerType:'mouse',buttons:4,clientX:x+dx,clientY:y+dy,bubbles:true}))
   const status=document.getElementById('status'),compass=document.querySelector('#compass svg')
   const coords=document.getElementById('coords'),unique=new Set()
   const frames=[],draws=[],angles=[]
   const observer=new MutationObserver(()=>{
    draws.push(performance.now())
    angles.push(parseFloat(compass.style.transform.slice(7)))
    unique.add(coords.textContent)
   })
   const frame=()=>new Promise(resolve=>requestAnimationFrame(resolve))
   let t=await frame(),start=t,active=''
   observer.observe(status,{childList:true})
   try{
    while(t-start<duration){
     const f=(t-start)/duration,dir=Math.floor(f*4)%2?'a':'d'
     if(active!==dir){if(active)key('keyup',active);active=dir;key('keydown',dir)}
     move(Math.round(144*Math.sin(2*Math.PI*f)),Math.round(28*Math.sin(4*Math.PI*f)))
     const next=await frame()
     frames.push(next-t)
     t=next
    }
   }finally{
    observer.disconnect()
    if(active)key('keyup',active)
    move(0,0)
   }
   const yaw=Math.max(...angles)-Math.min(...angles)
   if(draws.length<frames.length*.8||!(yaw>1.7)||unique.size<5)
    throw Error('No sustained pan and orbit: '+JSON.stringify({draws:draws.length,frames:frames.length,yaw,positions:unique.size}))
   return {frames,drawIntervals:draws.slice(1).map((n,i)=>n-draws[i]),draws:draws.length,
    ms:Math.round(t-start),yawRad:+yaw.toFixed(2),cursorPositions:unique.size,
    memory:document.getElementById('meter').textContent}
  },seconds*1000)
 }finally{await page.mouse.up({button:'middle'})}
}

async function main(){
 const publish=args.report&&path.resolve(args.report)
 if(publish){
  assert(complete,'Only a full 1 + 20 run can publish a verification report')
  assert(path.dirname(publish)===path.join(root,'docs','verification')&&/^[\w.-]+-navigation\.json$/.test(path.basename(publish)),
   'Use docs/verification/<version>-navigation.json')
 }
 const base=path.join(root,'.qa')
 fs.mkdirSync(base,{recursive:true})
 const output=fs.mkdtempSync(path.join(base,'landscape-'))
 const profile=path.join(output,'profile'),tmp=path.join(output,'tmp'),copy=path.join(output,'navigation.mcs')
 fs.mkdirSync(profile);fs.mkdirSync(tmp)
 console.log('QA:',output)
 const {bytes,name,scene}=await scenario()
 fs.writeFileSync(copy,bytes,{flag:'wx'})
 const modules=path.join(root,'desktop','node_modules')
 const {_electron}=require(path.join(modules,'playwright-core'))
 const executablePath=require(path.join(modules,'electron'))
 const report={timeUTC:new Date().toISOString(),scene,
  protocol:{cold:1,warm,seconds,complete,window:'Hidden offscreen compositor at 60 Hz, 1920 × 1080, device scale factor 1',
   movement:'3D view reset via bookmark before each trial. Hold D/A/D/A for four equal intervals. Simultaneous middle drag with 144 px yaw and 28 px pitch sinusoidal amplitudes over 1 and 2 cycles.',
   timing:'rAF intervals in ms during motion, nearest-rank percentiles. Independently count Viewport.draw status refreshes and their intervals. Require draws ≥ 80% of rAF ticks, changing cursor and compass.',
   memory:'Sum Electron process working sets every 250 ms, MiB. Shared pages can count more than once. Excludes the external Node test runner.',
   targetP95Ms:50},
  host:{os:[os.type(),os.release(),os.arch()].join(' '),cpu:os.cpus()[0].model.trim(),logicalCores:os.cpus().length,
   ramMiB:mib(os.totalmem()/1024),node:process.versions.node},errors:[],runs:[]}
 const start=performance.now()
 const app=await _electron.launch({executablePath,
  args:[__filename,copy,'--user-data-dir='+profile,'--no-first-run','--disable-background-timer-throttling',
   '--disable-renderer-backgrounding','--disable-backgrounding-occluded-windows','--force-device-scale-factor=1'],
  env:{...process.env,TMP:tmp,TEMP:tmp,STUDIO_TEST_HOME:profile,MCARCHER_LANDSCAPE:JSON.stringify({profile})},timeout:30000})
 let page
 try{
  page=await app.firstWindow()
  page.on('pageerror',err=>{report.errors.push(err.message);console.error(err.message)})
  page.on('console',m=>{
   if(m.type()==='error'&&/WebGL|shader/i.test(m.text())&&report.errors.length<10)report.errors.push(m.text().slice(0,500))
  })
  const version=await app.evaluate(({BrowserWindow})=>({
   hidden:BrowserWindow.getAllWindows().every(w=>!w.isVisible()),electron:process.versions.electron,chrome:process.versions.chrome}))
  assert(version.hidden)
  Object.assign(report.host,version)
  await page.waitForFunction(name=>document.getElementById('name')?.textContent===name&&
   document.getElementById('status')?.textContent.includes('已缓存')&&!document.getElementById('gl').hidden,name,{timeout:90000})
  report.openMs=Math.round(performance.now()-start)
  report.viewport=await page.evaluate(()=>{
   const gl=document.getElementById('gl').getContext('webgl2')
   if(!gl||gl.isContextLost()||gl.canvas.hidden)throw Error('Expected an active WebGL 2 view')
   const debug=gl.getExtension('WEBGL_debug_renderer_info')
   return {width:innerWidth,height:innerHeight,dpr:devicePixelRatio,canvas:[gl.drawingBufferWidth,gl.drawingBufferHeight],
    gpu:debug&&gl.getParameter(debug.UNMASKED_RENDERER_WEBGL)}
  })
  assert.deepEqual([report.viewport.width,report.viewport.height,report.viewport.dpr],[1920,1080,1])
  console.log('Opened:',report.openMs,report.viewport)
  const shot=async label=>{
   const data=await app.evaluate(async({BrowserWindow})=>{
    const win=BrowserWindow.getAllWindows()[0]
    return (await win.webContents.capturePage(undefined,{stayHidden:true,stayAwake:true})).toPNG().toString('base64')
   },undefined,{timeout:6000})
   assert(data.length>10000,'Empty screenshot')
   fs.writeFileSync(path.join(output,label+'.png'),Buffer.from(data,'base64'),{flag:'wx'})
  }
  await page.evaluate(()=>document.querySelector('[data-do=marks]').click())
  const samples=[],draws=[]
  for(let i=0;i<=warm;i++){
   await page.evaluate(()=>document.querySelector('[data-do="visit:0"]').click())
   await page.waitForFunction(({x,y,z,angle})=>{
    const values=document.getElementById('coords').textContent.match(/-?\d+/g).map(Number)
    const yaw=parseFloat(document.querySelector('#compass svg').style.transform.slice(7))
    return values[0]===x&&values[1]===y&&values[2]===z&&Math.abs(yaw+angle)<.001&&document.getElementById('status').textContent.includes('已缓存')
   },scene.camera,{timeout:15000})
   await page.waitForTimeout(300)
   if(!i)await shot('start')
   await app.evaluate(()=>{global.__landscapeMemory.runPeak=0})
   const trial=await measure(page,seconds)
   const peakMiB=mib(await app.evaluate(()=>global.__landscapeMemory.runPeak))
   const {frames:t,drawIntervals:d,...stats}=trial
   if(i){samples.push(...t);draws.push(...d)}
   const row={run:i||'cold',...stats,peakMiB,...frames(t),drawIntervals:frames(d),
    fps:round(1000*Math.min(t.length,trial.draws)/trial.ms)}
   report.runs.push(row)
   console.log('Trial '+row.run+': '+row.frames+' frames, '+row.draws+' draws; rAF / draw p95 '+row.p95+' / '+row.drawIntervals.p95+' ms; '+row.fps+' FPS; '+peakMiB+' MiB')
   if(i===warm)await shot('end')
  }
  const memory=await app.evaluate(()=>global.__landscapeMemory)
  report.memory={peakMiB:mib(memory.peak),samples:memory.samples,
   atPeakMiB:Object.fromEntries(Object.entries(memory.byType).map(([k,v])=>[k,mib(v)]))}
  if(warm)report.warm={...frames(samples),drawIntervals:frames(draws),
   p95AcrossRuns:percentiles(report.runs.slice(1).map(r=>r.p95)),peakMiB:Math.max(...report.runs.slice(1).map(r=>r.peakMiB))}
  assert.deepEqual(report.errors,[])
  report.pass=report.runs.every(r=>Math.max(r.p95,r.drawIntervals.p95)<=report.protocol.targetP95Ms)
  console.log('Summary:',report.warm||report.runs[0],report.memory,'pass:',report.pass)
  if(publish)fs.writeFileSync(publish,JSON.stringify(report,null,2)+'\n')
  if(!report.pass)process.exitCode=1
 }catch(error){
  report.errors.push(String(error))
  if(page)console.error(await page.evaluate(()=>document.body.innerText.slice(0,600)).catch(()=>null))
  throw error
 }finally{
  fs.writeFileSync(path.join(output,'report.json'),JSON.stringify(report,null,2)+'\n')
  await app.close()
 }
}
main().catch(err=>{console.error(err);process.exitCode=1})
