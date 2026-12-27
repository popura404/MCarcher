'use strict'
const assert=require('node:assert/strict')
const fs=require('node:fs/promises')
const path=require('node:path')
const {gunzipSync}=require('node:zlib')

// Measure Chromium animation callbacks while sending actual editor inputs.
// No frame-rate threshold is appropriate across GPUs and driver profiles.
async function measureEditor({page,loc,settle,zooming}){
 const mouse=page.mouse
 const zoom=()=>loc('#hover').innerText()
 const compass=()=>loc('#compass svg').evaluate(svg=>svg.style.transform)
 const active=()=>loc('#modes [data-do="3d"].on').waitFor()
 const before={zoom:await zoom(),angle:await compass()}
 const bounds=await loc('#layer').boundingBox()
 const x=bounds.x+bounds.width/2,y=bounds.y+bounds.height/2
 await mouse.move(x,y)
 await page.evaluate(()=>new Promise(resolve=>{
  const sample=window.riverFrames={frames:[],finished:false}
  const tick=t=>{
   if(sample.finished)return
   sample.frames.push(t)
   requestAnimationFrame(tick)
   if(sample.frames.length===1)resolve()
  }
  requestAnimationFrame(tick)
 }))
 const dragMs=zooming?1000:1500
 const drag=async(button,dx,dy)=>{
  await mouse.move(x,y);await mouse.down({button})
  const start=performance.now()
  for(;;){
   const p=Math.min(1,(performance.now()-start)/dragMs)
   await mouse.move(x+dx*p,y+dy*p+28*Math.sin(p*Math.PI*2))
   if(p===1)break
  }
  await mouse.up({button})
 }
 await drag('right',-224,28)
 await drag('middle',-128,-29)
 if(zooming){
  await mouse.move(x,y)
  const start=performance.now()
  for(let i=0;i<16;i++){
   await mouse.wheel(0,i<11?-52:18)
   await page.waitForTimeout(Math.max(0,start+(i+1)*62.5-performance.now()))
  }
 }
 const frames=await page.evaluate(()=>{
  const sample=window.riverFrames
  sample.finished=true
  delete window.riverFrames
  return sample.frames
 })
 await settle();await active()
 if(zooming)assert.notEqual(await zoom(),before.zoom)
 else assert.equal(await zoom(),before.zoom)
 assert.notEqual(await compass(),before.angle)
 assert(frames.length>=2,'帧时间采样缺失')
 const elapsed=frames.at(-1)-frames[0]
 const intervals=frames.slice(1).map((v,i)=>+(v-frames[i]).toFixed(3))
 const sorted=intervals.slice().sort((a,b)=>a-b)
 const percentile=p=>sorted[Math.ceil(sorted.length*p)-1]
 const outcome={tag:'editor-3d',method:'requestAnimationFrame',width:1920,height:1080,
  elapsedMs:Math.round(elapsed),intervals:intervals.length,fps:+(intervals.length*1000/elapsed).toFixed(2),
  medianMs:percentile(.5),p95Ms:percentile(.95),maxMs:sorted.at(-1)}
 return {...outcome,intervalsMs:intervals}
}

function inside(parent,candidate){
 const rel=path.relative(parent,candidate)
 return !!rel&&!path.isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..'+path.sep)
}
async function samples(){
 const directory=process.env.MCARCHER_TOUR_DIR
 assert(directory,'请指定 MCARCHER_TOUR_DIR，指向工程下 .qa 内的样例目录')
 const root=path.resolve(__dirname,'../.qa'),dir=path.resolve(directory)
 assert(inside(root,dir)&&inside(await fs.realpath(root),await fs.realpath(dir)), '样例目录必须在工程 .qa 下')
 const entries=await fs.readdir(dir,{withFileTypes:true})
 const files=entries.filter(f=>f.isFile()&&/\.mcs$/i.test(f.name)).map(f=>path.join(dir,f.name)).sort()
 assert(files.length,'样例目录中没有 .mcs 工程')
 return files
}

// Rendering only. Open the actual project file, never a rescaled camera
// substitute. A fresh render is required even when two shots share a name.
async function riverTour({a,page,loc,action,choose,settle,shot,output,errors}){
 const files=await samples()
 const {bundle}=await import('../tests/bundle.mjs')
 const {parseProject}=bundle("export {parseProject} from './src/model'")
 await a.evaluate(({dialog})=>{
  dialog.showSaveDialog=async()=>({canceled:true})
  dialog.showMessageBox=async()=>({response:2})
 })
 await settle()
 await action('panels')
 await loc('body.panels-hidden').waitFor()
 for(const file of files){
  const base=path.parse(file).name
  const bytes=await fs.readFile(file)
  const text=bytes[0]===31&&bytes[1]===139?gunzipSync(bytes,{maxOutputLength:256*1024*1024}):bytes
  const project=parseProject(text.toString('utf8'))
  const {view,name}=project
  assert(!project.world&&!project.catalog?.sources?.length,'展示仅接收不关联存档和外部资源的合成工程')
  assert.equal(view.mode,'3d','请在工程中保存三维视图')
  async function openSaved(){
   // The footer shows the cursor while hovering over the canvas.
   // Keep it over the title bar while reading the saved camera position.
   await page.mouse.move(780,32)
   await choose(file)
   const old=await page.locator('#name').evaluateHandle(el=>el.firstChild)
   await page.keyboard.press('Control+Shift+o')
   await page.waitForFunction(node=>!node.isConnected,old,{timeout:60000})
   await old.dispose()
   await loc('#modes [data-do="3d"].on').waitFor()
   await settle()
   await loc('#toast').waitFor({state:'hidden'})
   await page.waitForTimeout(350)
   assert.equal(await loc('#name').textContent(),name)
   assert(await loc('#left').isHidden()&&await loc('#right').isHidden())
   assert(await loc('header [data-do=undo]').isDisabled())
   assert(!await loc('#name').evaluate(el=>el.classList.contains('dirty')))
   const zoom=await loc('#hover').innerText()
   assert(zoom.includes(view.zoom.toFixed(2)+' px/格'),'工程原始缩放未保留 '+zoom)
   const compass=await loc('#compass svg').evaluate(svg=>svg.style.transform)
   const rotation=Number(compass.match(/^rotate\((.+)rad\)$/)?.[1])
   assert(Math.abs(rotation+view.angle)<.0001,'工程原始方向未保留 '+compass)
   const coords=(await loc('#coords').innerText()).match(/-?\d+/g).map(Number)
   assert.deepEqual(coords,[view.x,view.y,view.z].map(Math.floor))
   return {zoom,compass,coords}
  }
  const saved=await openSaved()
  await shot(base)
  const objects=project.objects.length,buildings=project.objects.filter(o=>o.kind==='building').length
  console.log('Saved 3D view',base,{objects,buildings,...saved})
  if(base.toLowerCase()==='scale'){
   const sample=await measureEditor({page,loc,settle,zooming:false})
   assert.deepEqual(await openSaved(),saved)
   await fs.writeFile(path.join(output,'scale-fps.json'),JSON.stringify({
    ...sample,objects,buildings,zoom:view.zoom,interactions:['pan','orbit']
   },null,2)+'\n')
   console.log('Scale:',sample.fps,'fps · p95',sample.p95Ms,'ms')
  }
  assert.deepEqual(await fs.readFile(file),bytes)
 }
 assert.deepEqual(errors,[])
 console.log('Tour complete:',output)
}
module.exports={riverTour,measureEditor}
