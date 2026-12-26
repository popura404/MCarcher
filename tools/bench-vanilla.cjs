'use strict'
// node tools/bench-vanilla.cjs --base-jar client-1.20.1.jar --out NEW_DIRECTORY [--runtime ROOT]
// The fixture is a flat .mcs draft. No Minecraft world, personal project,
// downloads or game installation are needed beyond the specified client JAR.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict')
const {gzipSync}=require('node:zlib')
const {parseArgs}=require('node:util')
const {pathToFileURL}=require('node:url')

async function garden(runtime,jar){
 const {bundle}=await import(pathToFileURL(path.join(runtime,'tests/bundle.mjs')).href)
 const {fresh,initialView,serialize,captureTemplate,makePrefab,stateResolver}=bundle(
  "export * from './src/model';export {captureTemplate,makePrefab} from './engine/index';export {stateResolver} from './src/registry'")
 const resolve=stateResolver()
 const cells=new Map(),key=(x,y,z)=>x+','+y+','+z
 const put=(x,y,z,block)=>{
  const k=key(x,y,z)
  assert(!cells.has(k),'Overlapping blocks at '+k)
  cells.set(k,resolve('minecraft:'+block))
 }
 // A raised garden with a shallow pool and a stepped central entry.
 for(let x=0;x<18;x++)for(let z=0;z<12;z++){
  const tile=!x||x===17||!z||z===11?'stone_bricks':x===7||x===10?'polished_andesite':
   x===8||x===9?(z>=6&&z<=8?'water[level=0]':'smooth_sandstone'):'grass_block[snowy=false]'
  put(x,0,z,tile)
 }
 put(9,1,7,'lily_pad')
 for(let x=7;x<=10;x++){
  for(let z=0;z<2;z++)put(x,1,z,'smooth_sandstone')
  if(x===8||x===9){
   put(x,1,2,'smooth_sandstone')
   put(x,1,3,'smooth_sandstone_stairs[facing=north,half=bottom,shape=straight,waterlogged=false]')
  }
 }
 // Test full glass with plants behind it, followed by panes that turn
 // a corner. The two panes at x=15 and x=16 cross a chunk boundary.
 const posts=[1,5,7,10,12,16]
 for(let x=1;x<=16;x++){
  for(let y=1;y<=3;y++){
   if(posts.includes(x))put(x,y,2,'stripped_spruce_log[axis=y]')
   else if(x!==8&&x!==9)put(x,y,2,x<=4?'glass':x===6?'lime_stained_glass':
    x===11?'yellow_stained_glass':'light_blue_stained_glass')
  }
  put(x,4,2,'spruce_log[axis=x]')
  put(x,5,2,'oxidized_cut_copper_slab[type=bottom,waterlogged=false]')
  if(!posts.includes(x)&&(x<7||x>10)){
   put(x,1,1,'flowering_azalea')
   put(x,2,1,'flowering_azalea_leaves[persistent=true]')
  }
 }
 for(const x of [6,11]){
  put(x,4,3,'spruce_log[axis=z]')
  put(x,3,3,'chain[axis=y,waterlogged=false]')
  put(x,2,3,'lantern[hanging=true,waterlogged=false]')
 }
 const connections=(block,x,y,z,north,east,south,west)=>put(x,y,z,block+
  '[north='+north+',east='+east+',south='+south+',west='+west+',waterlogged=false]')
 for(let y=1;y<=2;y++){
  for(let z=3;z<=5;z++)connections('glass_pane',1,y,z,true,false,z<5,false)
  for(let x=12;x<=16;x++)connections('cyan_stained_glass_pane',x,y,5,x===16,x<16,false,x>12)
  for(let z=3;z<=4;z++)connections('cyan_stained_glass_pane',16,y,z,true,false,true,false)
 }
 for(const [block,left,right] of [['iron_bars',1,6],['oak_fence',12,16]]){
  for(let x=left;x<=right;x++)connections(block,x,1,10,x===left||x===right,x<right,false,x>left)
  for(const x of [left,right])for(let z=7;z<=9;z++)connections(block,x,1,z,z>7||x===6,false,true,false)
 }
 for(let x=2;x<=6;x++)put(x,1,6,x===2||x===6?'chiseled_stone_bricks':'chain[axis=x,waterlogged=false]')
 for(let z=5;z<=10;z++)put(11,1,z,z===5||z===10?'chiseled_stone_bricks':'chain[axis=z,waterlogged=false]')
 for(const [x,z,plant] of [[2,4,'peony'],[3,4,'large_fern'],[4,4,'rose_bush'],[5,4,'lilac'],
  [13,4,'sunflower'],[15,4,'tall_grass'],[3,7,'tall_grass'],[14,7,'large_fern']]){
  put(x,1,z,plant+'[half=lower]');put(x,2,z,plant+'[half=upper]')
 }
 for(const [x,z,plant] of [[2,8,'poppy'],[3,8,'grass'],[4,8,'cornflower'],[5,8,'fern'],[2,9,'grass'],
  [3,9,'dandelion'],[4,9,'oxeye_daisy'],[5,9,'red_tulip'],[13,8,'orange_tulip'],[14,8,'allium'],
  [15,8,'pink_tulip'],[13,9,'fern'],[14,9,'lily_of_the_valley'],[15,9,'blue_orchid']])put(x,1,z,plant)

 const p=fresh('原版玻璃花庭')
 p.ground=62
 p.catalog={blocks:[],names:{},sources:[jar]}
 const bounds={minX:0,minY:0,minZ:0,maxX:17,maxY:5,maxZ:11}
 const template=captureTemplate('玻璃花庭',bounds,(x,y,z)=>cells.get(key(x,y,z))||'minecraft:air')
 p.objects.push(makePrefab('garden',0,63,0,template))
 const view={...initialView(),x:9,y:64.8,z:6,angle:.29,pitch:.43,zoom:62,models:true}
 return {text:serialize(p,view),view,states:template.palette.filter(s=>s!=='minecraft:air'),blocks:cells.size}
}

// Project real cell centres into the orthographic canvas. Sampling several
// neighbourhoods catches a renderer that increments its asset counter but
// leaves any of the original coloured voxels on screen.
function samples(view,rect){
 const cells={grass:[3,1,8],poppy:[2,1,8],bars:[4,1,10],glass:[2,3,2],
  pane:[13,2,5],chainX:[4,1,6],chainY:[6,3,3],chainZ:[11,1,7],water:[8,.39,7]}
 const c=Math.cos(view.angle),s=Math.sin(view.angle)
 return Object.entries(cells).map(([name,[x,y,z]])=>{
  const dx=x+.5-view.x,dz=z+.5-view.z,dy=63+y+.5-(view.y+1)
  const u=rect.x+rect.width/2+view.zoom*(c*dx-s*dz)
  const v=rect.y+rect.height/2+view.zoom*(Math.sin(view.pitch)*(s*dx+c*dz)-Math.cos(view.pitch)*dy)
  return [name,Math.round(u),Math.round(v)]
 })
}

async function main(){
 const args=parseArgs({options:{runtime:{type:'string'},out:{type:'string'},'base-jar':{type:'string'}}}).values
 assert(args.out&&args['base-jar'],'Specify --base-jar and a fresh --out directory')
 const runtime=fs.realpathSync(args.runtime||path.join(__dirname,'..'))
 const jar=fs.realpathSync(args['base-jar'])
 assert(/\.jar$/i.test(jar)&&fs.statSync(jar).isFile(),'Expected a client JAR file')
 const dest=path.resolve(args.out),output=path.join(fs.realpathSync(path.dirname(dest)),path.basename(dest))
 for(let dir=output;;dir=path.dirname(dir)){
  assert(!fs.existsSync(path.join(dir,'level.dat'))&&!fs.existsSync(path.join(dir,'session.lock')),'Keep benchmarks outside saves')
  if(path.dirname(dir)===dir)break
 }
 const {text,view,states,blocks}=await garden(runtime,jar)
 const {ModelRepository}=require(path.join(runtime,'world/models.cjs'))
 const repo=new ModelRepository()
 await repo.add(jar)
 const report={states:states.length,blocks,errors:[],unresolved:[],images:{}}
 for(const state of states){
  const m=await repo.get(state)
  const missing=m.parts.some(part=>part.elements.some(el=>Object.values(el.faces).some(f=>!m.textures[f.texture])))
  if(!m.parts.length||missing)report.unresolved.push({state,warnings:m.warnings})
 }
 fs.mkdirSync(output)
 const profile=path.join(output,'profile'),tmp=path.join(output,'tmp'),file=path.join(output,'garden.mcs')
 fs.mkdirSync(profile);fs.mkdirSync(tmp)
 fs.writeFileSync(file,gzipSync(text),{flag:'wx'})
 // Share the isolated Electron host and its strict resource allowlist with
 // the real-world benchmark. This draft has no linked world or write target.
 const modules=path.join(runtime,'desktop','node_modules')
 const {_electron}=require(path.join(modules,'playwright-core'))
 const app=await _electron.launch({
  executablePath:require(path.join(modules,'electron')),
  args:[path.join(__dirname,'bench-city.cjs'),file,'--user-data-dir='+profile,'--no-first-run',
   '--disable-background-timer-throttling','--disable-renderer-backgrounding','--force-device-scale-factor=1'],
  env:{...process.env,TMP:tmp,TEMP:tmp,STUDIO_TEST_HOME:profile,
   MCARCHER_BENCH:JSON.stringify({runtime,profile,sources:[jar]})},
  timeout:30000
 })
 try{
  const page=await app.firstWindow()
  page.on('pageerror',e=>report.errors.push(e.message))
  page.on('console',m=>{if(m.type()==='error'&&/WebGL|shader/i.test(m.text()))report.errors.push(m.text().slice(0,500))})
  await page.waitForFunction(()=>document.querySelector('#name')?.textContent==='原版玻璃花庭')
  assert(await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().every(w=>!w.isVisible())))
  const models=page.locator('#modes [data-do=decorations]')
  const regions={}
  const shot=async(name,enabled)=>{
   const info=await page.evaluate(async on=>{
    let stamp=performance.now(),last=''
    const deadline=stamp+30000
    while(performance.now()<deadline){
     const button=document.querySelector('#modes [data-do=decorations]')
     const label=button.textContent,title=button.title,status=document.querySelector('#status').textContent
     const key=label+status+title+document.querySelector('#hover').textContent
     if(key!==last||button.classList.contains('on')!==on||!status.includes('已缓存')||label.includes('…'))stamp=performance.now()
     else if(performance.now()-stamp>=500){
      const gl=document.querySelector('#gl')
      if(gl.hidden||gl.getContext('webgl2')?.isContextLost()!==false)throw Error('Expected a live 3D canvas')
      return {label,title,models:Number(label.match(/\d+/)?.[0]||0),status}
     }
     last=key;await new Promise(r=>setTimeout(r,70))
    }
    throw Error('Viewport did not settle: '+last)
   },enabled)
   const rect=await page.locator('#gl').boundingBox()
   const data=await app.evaluate(async({BrowserWindow},areas)=>{
    const image=await BrowserWindow.getAllWindows()[0].webContents.capturePage(undefined,{stayHidden:true,stayAwake:true})
    const size=image.getSize(),bitmap=image.toBitmap(),pixels={}
    for(const [id,x,y] of areas){
     const a=pixels[id]=[]
     for(let j=y-10;j<y+10;j++)for(let i=x-10;i<x+10;i++){
      const k=(j*size.width+i)*4
      a.push(bitmap[k],bitmap[k+1],bitmap[k+2])
     }
    }
    return {size,pixels,png:image.toPNG().toString('base64')}
   },samples(view,rect))
   assert.deepEqual(data.size,{width:1920,height:1080})
   assert(data.png.length>10000)
   fs.writeFileSync(path.join(output,name+'.png'),Buffer.from(data.png,'base64'),{flag:'wx'})
   report.images[name]=info
   regions[name]=data.pixels
  }
  await page.keyboard.press('F4')
  await shot('garden',true)
  await models.click()
  await shot('fallback',false)
  await models.click()
  await shot('reloaded',true)
  report.changedChannels={}
  for(const [id,base] of Object.entries(regions.fallback)){
   const delta=name=>base.filter((v,i)=>Math.abs(v-regions[name][id][i])>10).length
   report.changedChannels[id]=Math.min(delta('garden'),delta('reloaded'))
  }
  assert.deepEqual(report.errors,[])
  assert.deepEqual(report.unresolved,[],'Client JAR did not resolve every test state')
  assert.equal(report.images.fallback.models,0,'Model toggle did not reset')
  for(const {models,title} of [report.images.garden,report.images.reloaded]){
   assert.equal(models,states.length,'Expected every state to load in the visible garden')
   assert.doesNotMatch(title,/[1-9]\d* 种(?:缺图|回退)/)
  }
  for(const [id,n] of Object.entries(report.changedChannels))assert(n>12,'No visible change at '+id)
 }finally{
  fs.writeFileSync(path.join(output,'report.json'),JSON.stringify(report,null,2))
  console.log(report)
  await app.close()
 }
}
main().catch(e=>{console.error(e);process.exitCode=1})
