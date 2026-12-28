'use strict'
// node tools/street-views.cjs --project draft.mcs --base-jar client.jar --views views.json --out NEW_DIR
// [{"name":"street","x":-40.5,"z":0.5,"yaw":-90,"pitch":-9,"fov":68}]
// Minecraft degrees. Walk defaults to ground + 1 + 1.62. Set y explicitly
// for elevated views. Orthographic views accept mode="3d" and zoom in px/block.
const assert=require('node:assert/strict')
const fs=require('node:fs'),path=require('node:path')
const root=path.resolve(__dirname,'..')

// Bundled in the isolated browser context. Draw with the unmodified editor
// renderer and worker. Wait for both geometry and all asynchronous materials.
function scene(Viewport,parseProject,initialView){
 const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms))
 const vp=new Viewport()
 if(!vp.gpu)throw Error('WebGL 2 不可用')
 const errors=[]
 vp.onError=message=>errors.push(message)
 vp.resize()
 let project
 window.captureShot=async function({x,z,y,yaw,pitch,fov=68,zoom=10,mode='walk',sun}){
  const first=!project
  if(first){
   project=parseProject(await window.studio.call('draft'))
   if(project.world)throw Error('街景导出只支持未关联存档的独立工程')
  }
  const view={...initialView(),mode,x,z,y:y??project.ground+2.62,zoom,models:true,
   angle:(180-yaw)*Math.PI/180,pitch:pitch*Math.PI/180}
  if(first){
   vp.setProject(project,undefined,view)
   vp.setDecorations(true)
  }else{
   vp.view=view
   vp.invalidate()
  }
  const deadline=performance.now()+120000
  do{
   await pause(60)
   if(errors.length)throw Error(errors[0])
   if(performance.now()>deadline)throw Error('预览等待超时')
  }while(vp.dirty||vp.fetch||vp.processing||vp.active||vp.pending.size||vp.queue.length||vp.modelsWorking)
  if(!vp.vanillaCount||!vp.decorations.count||vp.gpu.getContext().isContextLost())throw Error('原版材质未加载或图形上下文已失效')
  if(mode==='walk'){
   vp.camera.fov=fov
   vp.camera.updateProjectionMatrix()
  }
  vp.sunOffset.set(...(sun??[-74,135,76]))
  vp.gpu.shadowMap.needsUpdate=true
  vp.dirty=true
  vp.draw()
  const image=vp.gpu.domElement
  const {count,failed,untextured,capped}=vp.decorations
  return {view,tiles:vp.tiles.size,count,failed,untextured,capped,limited:vp.limited,
   size:[image.width,image.height],
   png:image.toDataURL('image/png'),jpg:image.toDataURL('image/jpeg',.95)}
 }
}

function start(){
 const {parseArgs}=require('node:util')
 const {spawnSync}=require('node:child_process')
 const options=Object.fromEntries(['project','base-jar','views','out','width','height'].map(k=>[k,{type:'string'}]))
 const {values:args}=parseArgs({options})
 // The emitted camera manifest can be passed back as --views.
 const input=JSON.parse(fs.readFileSync(args.views,'utf8').replace(/^\uFEFF/,''))
 const width=Number(args.width||input.width||1620),height=Number(args.height||input.height||1080)
 assert([width,height].every(n=>Number.isInteger(n)&&n>=240&&n<=4096),'Invalid image dimensions')
 const project=fs.realpathSync(args.project),jar=fs.realpathSync(args['base-jar'])
 assert(/\.mcs$/i.test(project)&&fs.statSync(project).size<=256*1024*1024)
 assert(/\.jar$/i.test(jar)&&fs.statSync(jar).isFile())
 const views=Array.isArray(input)?input:input.shots
 assert(Array.isArray(views)&&views.length&&views.length<=100)
 const names=new Set()
 for(const v of views){
  assert(typeof v.name==='string'&&/^[\p{L}0-9_-]{1,70}$/u.test(v.name)&&!names.has(v.name.toLowerCase()))
  names.add(v.name.toLowerCase())
  assert([v.x,v.z,v.yaw,v.pitch].every(Number.isFinite)&&Math.abs(v.pitch)<90)
  assert(v.mode===undefined||['walk','3d'].includes(v.mode))
  assert(v.y===undefined||Number.isFinite(v.y))
  assert(v.zoom===undefined||Number.isFinite(v.zoom)&&v.zoom>=.1&&v.zoom<=200)
  assert(v.fov===undefined||Number.isFinite(v.fov)&&v.fov>=20&&v.fov<=110)
  assert(v.sun===undefined||Array.isArray(v.sun)&&v.sun.length===3&&v.sun.every(Number.isFinite)&&v.sun[1]>0)
 }
 const out=path.resolve(args.out)
 fs.mkdirSync(out)
 const electron=require('../desktop/node_modules/electron')
 const {buildSync}=require('esbuild')
 const tempRoot=fs.realpathSync(require('node:os').tmpdir())
 const tmp=fs.mkdtempSync(path.join(tempRoot,'mcarcher-shots-'))
 process.once('exit',()=>{
  // Only the private temporary bundle and profile for this invocation.
  try{
   if(fs.realpathSync(tmp)===tmp&&path.dirname(tmp)===tempRoot&&!fs.lstatSync(tmp).isSymbolicLink())
    fs.rmSync(tmp,{recursive:true,maxRetries:3})
  }catch{console.warn('保留临时目录',tmp)}
 })
 const wasm=path.join(root,'dist','mesh.wasm')
 const shared={absWorkingDir:root,nodePaths:[path.join(root,'desktop/node_modules')],bundle:true,
  platform:'browser',format:'iife',target:'chrome130',loader:{'.md':'text'},define:{MCARCHER_RENDERER:'true',
   WASM_BYTES:JSON.stringify(fs.existsSync(wasm)?fs.readFileSync(wasm).toString('base64'):'')}}
 buildSync({...shared,entryPoints:['src/render-worker.ts'],outdir:tmp})
 buildSync({...shared,stdin:{resolveDir:root,contents:
  "import {Viewport} from './src/viewport';import {parseProject,initialView} from './src/model';("+
  scene.toString()+")(Viewport,parseProject,initialView)"},outfile:path.join(tmp,'scene.js')})
 fs.writeFileSync(path.join(tmp,'stage.html'),'<!doctype html><meta charset="utf-8">'+
  '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'self\' \'wasm-unsafe-eval\'; worker-src \'self\'; img-src \'self\' blob: data:; style-src \'unsafe-inline\'">'+
  '<div id="stage" style="width:'+width+'px;height:'+height+'px">'+
  '<canvas id="gl"></canvas><canvas hidden id="map"></canvas><canvas hidden id="layer"></canvas>'+
  '</div><script src="scene.js"></script>')
 fs.writeFileSync(path.join(tmp,'preload.cjs'),"const {contextBridge,ipcRenderer}=require('electron');"+
  "contextBridge.exposeInMainWorld('studio',{call:(name,data)=>ipcRenderer.invoke('street',name,data)})")
 fs.writeFileSync(path.join(tmp,'settings.json'),JSON.stringify({project,jar,views,out,width,height}))
 const env={...process.env,MCARCHER_SHOT_DIR:tmp}
 delete env.ELECTRON_RUN_AS_NODE
 const result=spawnSync(electron,[__filename,'--force-device-scale-factor=1','--user-data-dir='+path.join(tmp,'profile')],
  {stdio:'inherit',windowsHide:true,env})
 if(result.error)throw result.error
 process.exitCode=result.status??1
}

async function capture({app,ipcMain,BrowserWindow}){
 const tmp=process.env.MCARCHER_SHOT_DIR
 const {project,jar,views,out,width,height}=JSON.parse(fs.readFileSync(path.join(tmp,'settings.json'),'utf8'))
 const {ModelRepository}=require('../world/models.cjs')
 const repo=new ModelRepository()
 const raw=fs.readFileSync(project)
 const draft=(raw[0]===31?require('node:zlib').gunzipSync(raw,{maxOutputLength:256*1024*1024}):raw).toString('utf8')
 await repo.add(jar)
 await app.whenReady()
 const win=new BrowserWindow({show:false,width,height,useContentSize:true,webPreferences:{
  preload:path.join(tmp,'preload.cjs'),offscreen:true,backgroundThrottling:false,contextIsolation:true,sandbox:true}})
 const page=win.webContents
 page.on('console-message',info=>{if(info.level==='error')console.error(info.message)})
 ipcMain.handle('street',async(event,name,data)=>{
  assert.equal(event.sender,page)
  if(name==='draft')return draft
  if(name==='modelIndex')return repo.vanillaBlocks()
  if(name!=='blockModel')throw Error('Unexpected IPC operation')
  const m=await repo.get(data.state)
  return {geometry:JSON.stringify(m.parts),textures:m.textures,frames:m.frames,invisible:m.invisible}
 })
 await win.loadFile(path.join(tmp,'stage.html'))
 const report=[]
 for(const v of views){
  const t=Date.now()
  const {png,jpg,size,...info}=await page.executeJavaScript('window.captureShot('+JSON.stringify(v)+')')
  assert.deepEqual(size,[width,height])
  for(const [ext,data] of Object.entries({png,jpg})){
   assert(data.length>4000,'Empty screenshot')
   fs.writeFileSync(path.join(out,v.name+'.'+ext),Buffer.from(data.split(',')[1],'base64'),{flag:'wx'})
  }
  report.push({...v,...info})
  console.log(v.name,Date.now()-t+'ms',info.count,'models',info.failed,'failed',info.untextured,'missing textures',info.limited,'limited')
 }
 fs.writeFileSync(path.join(out,'views.json'),JSON.stringify({width,height,shots:report},null,2),{flag:'wx'})
 win.destroy()
}
if(process.versions.electron){
 const electron=require('electron')
 capture(electron).then(()=>electron.app.quit(),e=>{console.error(e);electron.app.exit(1)})
}else start()
