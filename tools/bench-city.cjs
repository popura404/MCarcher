'use strict'
// node tools/bench-city.cjs --project file.mcs --world saves/world --mods mods --out NEW_DIR
//   [--runtime ROOT] [--base-jar client.jar] [--mode 3d|walk] [--at 656,6,311] [--away 520,-5,312]
// Run in a separate, hidden Electron process. No clicks, save operations,
// profile changes or performance instrumentation in the interactive editor.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict')
const {gzipSync,gunzipSync}=require('node:zlib')
const {parseArgs}=require('node:util')

if(process.versions.electron){
 const electron=require('electron'),{app,dialog,BrowserWindow}=electron
 const {runtime,profile,world,sources}=JSON.parse(process.env.MCARCHER_BENCH)
 app.setPath('userData',profile)
 // A conventional hidden Chromium window drops to ~1 fps. Use a real
 // offscreen compositor with a fixed cadence for comparable frame timings.
 function BenchWindow(opts){
  const win=new BrowserWindow({...opts,show:false,webPreferences:{...opts.webPreferences,backgroundThrottling:false,offscreen:true}})
  win.show=()=>{}
  win.setContentSize(1920,1080)
  win.webContents.setFrameRate(60)
  return win
 }
 dialog.showOpenDialog=dialog.showSaveDialog=async()=>({canceled:true})
 dialog.showMessageBox=async(_win,o)=>{
  const lines=(o.detail||'').split(/\r?\n/)
  if(['加载工程关联的本机模型资源？','加载工程关联的本机模组资源？'].includes(o.message)&&lines.length===sources.length+1&&sources.every((p,i)=>lines[i+1]===p))return {response:0}
  if(o.message==='同时加载关联的存档？'&&lines[0]===world)return {response:0}
  throw Error('Unexpected dialog during read-only benchmark: '+o.message)
 }
 const filename=path.join(runtime,'desktop','main.cjs')
 const req=require('node:module').createRequire(filename)
 const bench=Object.create(electron,{BrowserWindow:{value:BenchWindow}})
 require('node:vm').compileFunction(fs.readFileSync(filename,'utf8'),['require','__dirname'],{filename})(
  id=>id==='electron'?bench:req(id),path.dirname(filename))
 return
}

const args=parseArgs({options:Object.fromEntries(['runtime','project','world','mods','base-jar','out','at','away','mode'].map(k=>[k,{type:'string'}]))}).values
function point(arg){
 assert(/^-?\d+,-?\d+,-?\d+$/.test(arg),'Coordinates must be x,y,z')
 const [x,y,z]=arg.split(',').map(Number)
 assert(Math.abs(x)<30000000&&Math.abs(z)<30000000&&y>=-2048&&y<=2047,'Coordinates out of range')
 return {x,y,z}
}
async function main(){
 assert(args.project&&args.out&&args.world&&args.mods,'Specify --project, --world, --mods and a fresh --out directory')
 const runtime=path.resolve(args.runtime||path.join(__dirname,'..'))
 const world=fs.realpathSync(args.world),sources=[fs.realpathSync(args.mods)]
 if(args['base-jar']){
  const jar=fs.realpathSync(args['base-jar'])
  assert(/\.jar$/i.test(jar)&&fs.statSync(jar).isFile(),'--base-jar must be a client JAR file')
  sources.push(jar)
 }
 const output=path.join(fs.realpathSync(path.dirname(path.resolve(args.out))),path.basename(path.resolve(args.out)))
 for(let dir=output;;dir=path.dirname(dir)){
  assert(!fs.existsSync(path.join(dir,'level.dat'))&&!fs.existsSync(path.join(dir,'session.lock')),'Keep benchmarks outside saves')
  if(path.dirname(dir)===dir)break
 }
 const file=fs.realpathSync(args.project)
 assert(/\.mcs$/i.test(file)&&fs.statSync(file).size<=256*1024*1024,'Expected a .mcs up to 256 MiB')
 const raw=fs.readFileSync(file)
 const project=JSON.parse(raw[0]===31?gunzipSync(raw,{maxOutputLength:256*1024*1024}):raw)
 const {desktopLink}=require(path.join(runtime,'mcp/project-path.cjs'))
 assert.equal(path.relative(world,desktopLink(file,project.world.path,project.world.projectFolder)),'','Project does not link to --world')
 const mode=args.mode||'3d'
 const at=point(args.at||(mode==='walk'?'672,-4,340':'656,6,311')),away=point(args.away||'520,-5,312')
 assert(['3d','walk'].includes(mode))
 // Only the isolated copy may be opened by the benchmark. Do not follow
 // any extra catalog paths embedded in an untrusted .mcs file.
 project.world.path=world
 delete project.world.projectFolder
 project.catalog={blocks:[],names:{},...project.catalog,sources}
 project.view={...at,mode,zoom:10,pitch:mode==='walk'?0.13:0.75,angle:.55,cut:null,models:true}
 fs.mkdirSync(output)
 const profile=path.join(output,'profile'),tmp=path.join(output,'tmp'),copy=path.join(output,'benchmark.mcs')
 fs.mkdirSync(profile);fs.mkdirSync(tmp)
 fs.writeFileSync(copy,gzipSync(JSON.stringify(project)),{flag:'wx'})
 const modules=path.join(runtime,'desktop','node_modules')
 const {_electron}=require(path.join(modules,'playwright-core'))
 const executablePath=require(path.join(modules,'electron'))
 const report={at,away,mode,baseJar:!!args['base-jar'],errors:[],visits:[]}
 const start=performance.now()
 const app=await _electron.launch({
  executablePath,args:[__filename,copy,'--user-data-dir='+profile,'--no-first-run','--disable-background-timer-throttling','--disable-renderer-backgrounding','--disable-backgrounding-occluded-windows','--force-device-scale-factor=1'],
  env:{...process.env,TMP:tmp,TEMP:tmp,STUDIO_TEST_HOME:profile,MCARCHER_BENCH:JSON.stringify({runtime,world,sources,profile})},
  timeout:30000
 })
 try{
  const page=await app.firstWindow()
  page.on('pageerror',err=>report.errors.push(err.message))
  page.on('console',m=>{
   if(m.type()==='error'&&/WebGL|shader/i.test(m.text())&&report.errors.length<10)report.errors.push(m.text().slice(0,500))
  })
  page.setDefaultTimeout(30000)
  await page.waitForFunction(()=>document.getElementById('status')?.innerText.includes('只读'))
  report.openMs=Math.round(performance.now()-start)
  report.viewport=await page.evaluate(()=>{
   const gl=document.querySelector('#gl').getContext('webgl2')
   if(!gl||gl.isContextLost()||gl.canvas.hidden)throw Error('Expected an active WebGL 2 view')
   const debug=gl.getExtension('WEBGL_debug_renderer_info')
   return {width:innerWidth,height:innerHeight,dpr:devicePixelRatio,canvas:[gl.drawingBufferWidth,gl.drawingBufferHeight],gpu:debug&&gl.getParameter(debug.UNMASKED_RENDERER_WEBGL)}
  })
  assert.deepEqual([report.viewport.width,report.viewport.height],[1920,1080])
  assert(await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().every(w=>!w.isVisible())))
  console.log('Opened',report.openMs,report.viewport)
  const shot=async name=>{
   const data=await app.evaluate(async({BrowserWindow})=>{
    const win=BrowserWindow.getAllWindows()[0]
    const image=await win.webContents.capturePage(undefined,{stayHidden:true,stayAwake:true})
    return image.toPNG().toString('base64')
   },undefined,{timeout:6000})
   assert(data.length>10000,'Empty viewport screenshot')
   fs.writeFileSync(path.join(output,name+'.png'),Buffer.from(data,'base64'))
  }
  async function visit(name,location){
   let t=start
   if(location){
    await page.keyboard.press('g')
    for(const [axis,num] of Object.entries(location))await page.locator('dialog [data-field='+axis+']').fill(String(num))
    t=performance.now()
    await page.locator('dialog [data-do=accept]').click()
   }
   const ready=await page.evaluate(async()=>{
    let stable=0,prev=''
    const deadline=performance.now()+150000
    while(performance.now()<deadline){
     const status=document.querySelector('#status').textContent
     const button=document.querySelector('#modes [data-do=decorations]'),label=button.textContent
     const count=Number(label.match(/\d+/)?.[0]||0)
     const current=status+' '+label+' '+button.title
     if(!status.includes('已缓存')||label.includes('…')||!count||current!==prev)stable=performance.now()
     else if(performance.now()-stable>=600)return {status,label,count,title:button.title,meter:document.querySelector('#meter').textContent,coords:document.querySelector('#coords').textContent}
     prev=current
     await new Promise(resolve=>setTimeout(resolve,75))
    }
    throw Error('Viewport did not settle: '+prev)
   })
   const row={name,msIncludingSettle:Math.round(performance.now()-t),...ready}
   const target=location||at
   assert.deepEqual(ready.coords.match(/-?\d+/g)?.map(Number),[target.x,target.y,target.z])
   report.visits.push(row)
   console.log(row)
   await shot(name)
  }
  await visit('cold')
  // Use the application's own continuous movement loop. Compare frame
  // intervals during real camera motion, not rAF ticks of a still viewport.
  report.pan=await page.evaluate(async()=>{
   const key=(type,k)=>document.dispatchEvent(new KeyboardEvent(type,{key:k,bubbles:true}))
   const frame=()=>new Promise(resolve=>requestAnimationFrame(resolve))
   let t=await frame(),start=t,reverse=false,draws=0
   const samples=[]
   // The editor refreshes this node at the end of Viewport.draw().
   // Distinguish a moving viewport from an idle page with an active rAF.
   const observer=new MutationObserver(()=>draws++)
   observer.observe(document.getElementById('status'),{childList:true})
   key('keydown','d')
   try{
    while(t-start<4000){
     const next=await frame()
     samples.push(next-t);t=next
     if(!reverse&&t-start>=2000){key('keyup','d');key('keydown','a');reverse=true}
    }
   }finally{key('keyup','d');key('keyup','a');observer.disconnect()}
   if(draws<samples.length*.8)throw Error('Camera movement did not generate sustained viewport draws')
   samples.sort((a,b)=>a-b)
   const at=p=>+samples[Math.min(Math.floor(p*samples.length),samples.length-1)].toFixed(1)
   return {frames:samples.length,draws,ms:Math.round(t-start),fps:+(1000*Math.min(draws,samples.length)/(t-start)).toFixed(1),p50:at(.5),p95:at(.95),max:at(1),over50:samples.filter(ms=>ms>50).length}
  })
  console.log('Pan',report.pan)
  await visit('away',away)
  await visit('return',at)
  assert.deepEqual(report.errors,[])
 }catch(e){
  const page=app.windows()[0]
  if(page){
   console.error((await page.locator('body').innerText({timeout:3000}).catch(()=>'')).slice(-500))
  }
  throw e
 }finally{
  fs.writeFileSync(path.join(output,'report.json'),JSON.stringify(report,null,2))
  await app.close()
 }
}
main().catch(e=>{console.error(e);process.exitCode=1})
