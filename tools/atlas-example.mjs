// A reproducible comparison plate. No save path or project path is accepted.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {mkdir,readFile,writeFile} from 'node:fs/promises'
import {join,resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {gzipSync,gunzipSync} from 'node:zlib'
import {bundle} from '../tests/bundle.mjs'
import {planningContext} from '../tests/fixtures/planning.mjs'
import {openWorld,blockAt,biomeAt} from '../world/index.cjs'
import {createFlatWorld} from '../world/new-world.cjs'
import {temporary} from '../world/test/fixtures.cjs'
import {pack} from './urban-example.mjs'
import {unpackTerrainWorld} from './nature-example.mjs'

const {fresh,serialize,parseProject,initialView,design,makePrefab,GRADES,
 preset,chainage,gradedCells,previewNetwork,networkProject,compileWorld,readNBT,groundBlock,stateResolver}=bundle([
 "export {fresh,serialize,parseProject,initialView,design} from './src/model'",
 "export {makePrefab,GRADES,preset,chainage,gradedCells} from './engine/index.ts'",
 "export {previewNetwork,networkProject} from './src/transport/plan'",
 "export {compileWorld} from './src/compile-worker'",
 "export {readNBT} from './engine/nbt.ts'",
 "export {groundBlock} from './src/eyedropper'",
 "export {stateResolver} from './src/registry'"
].join('\n'))

const SEED=1997,PREFIX='MCarcher-Road-Atlas'
const hash=data=>createHash('sha256').update(data).digest('hex')
const view={...initialView(),x:2,y:64,z:-6,angle:0,pitch:1.25,zoom:2.1}
const point=(x,z)=>({x,y:64,z})
const light=c=>c.lamp||c.insetLight
const spawn={x:145,z:-104}
const file=(root,suffix)=>join(root,'v0.8-atlas'+suffix)
const plate=['red','orange','yellow','lime','cyan','blue','purple']
const digits=['010110010010111','111001111100111','111001111001111','101101111001001',
 '111100111001111','111100111101111','111001010010010']

function marker(i,z){
 const width=13,depth=9,name='L'+(i+1)+' · '+preset(GRADES[i]).name
 const palette=['gray_concrete','white_concrete',plate[i]+'_concrete'].map(id=>'minecraft:'+id)
 const blocks=[]
 for(let j=0;j<depth;j++)for(let x=0;x<width;x++){
  const y=j-2
  const letter=y>=0&&y<5&&(x===3||y===4&&x>=3&&x<6||
   x>=7&&x<10&&digits[i][y*3+x-7]==='1')
  if((x===0||x===12)&&(j===0||j===8))continue
  blocks.push(j*width+x,letter?1:x<2?2:0)
 }
 return makePrefab('key-'+(i+1),-252,64,z-4,{name,width,depth,height:1,palette,blocks,warnings:[]})
}

// Low planting and a compass rose leave all four entrances visible.
// The design seed fixes each moss patch without touching a game RNG.
function garden(x,z,seed){
 const width=19,height=2,blocks=[]
 const palette=['smooth_stone','moss_block','green_concrete','white_concrete','orange_concrete']
  .map(id=>'minecraft:'+id)
 let random=seed
 for(let y=0;y<2;y++)for(let i=-9;i<=9;i++)for(let j=-9;j<=9;j++){
  const d=Math.hypot(j,i),index=(y*width+i+9)*width+j+9
  if(d>9.5)continue
  if(!y)blocks.push(index,d>8.5?0:1)
  else if(Math.abs(j)+Math.abs(i)<=5&&Math.min(Math.abs(j),Math.abs(i))<=1)
   blocks.push(index,i<0&&Math.abs(i)>Math.abs(j)?4:3)
  else if(d>=6&&d<=8.5){
   random=(Math.imul(1664525,random)+1013904223)>>>0
   if(random%5)blocks.push(index,random%3?1:2)
  }
 }
 return makePrefab('compass',x-9,64,z-9,{name:'环心花坛 · 橙色指北',width,height,depth:width,palette,blocks,warnings:[]})
}

export function atlasLayout(){
 const project=fresh('方域 · 七级道路图册')
 const area={minX:-264,maxX:263,minZ:-144,maxZ:143,minY:32,maxY:112}
 const roads=[],routes=[]
 const bookmark=(name,p)=>project.marks.push({name,...p})
 function add(id,grade,name,controls,settings={},ends=['external','end']){
  const options={name,...settings}
  roads.push({id,grade,controls,options,...(ends?{ends}:{})})
 }
 const rows=[-103,-67,-39,-17,1,17,32]
 for(const [i,grade] of GRADES.entries()){
  const z=rows[i],name=grade+' · '+preset(grade).name
  project.objects.push(marker(i,z))
  add('axis-'+grade,grade,name+' · 直段',[point(-215,z),point(-119,z)])
  // (89,36) is a nearest integer slant to 96. The unrounded chainage
  // 96.005208... is included in the report, as well as the editor length.
  add('bias-'+grade,grade,name+' · 斜段',[point(-76,z-18),point(13,z+18)])
  bookmark(name+' · 96 格对照',point(-100,z))
 }
 const allWays=(key,tips)=>{
  for(const [i,from] of tips.entries())for(const [j,to] of tips.entries()){
   if(i!==j)routes.push({id:key+'-'+i+'-'+j,from,to,mode:'vehicle'})
  }
 }
 const meet=(id,name,x,z,branches)=>{
  const at=([u,v])=>point(x+u,z+v),tips=[]
  for(const [i,[start,end]] of branches.entries()){
   const a=at(start),b=at(end),branch=start[0]===0&&start[1]===0
   const settings={}
   if(id==='cross')settings.crossings=[-9,9].map(d=>({
    ...at(i?[0,d]:[d,0]),id:'zebra-'+i+'-'+d,width:3
   }))
   add(id+'-'+i,'L4',name+' · '+(i+1),[a,b],settings,[branch?'open':'external','external'])
   if(!branch)tips.push(a)
   tips.push(b)
  }
  allWays(id,tips)
  bookmark(name,point(x,z))
 }
 const O=[0,0],W=[-29,0],E=[29,0],N=[0,-29],S=[0,29],NE=[23,-23],SE=[23,23],NW=[-23,-23]
 meet('tee','丁字路口',67,-95,[[W,E],[O,N]])
 meet('cross','十字路口 · 四处过街',145,-95,[[W,E],[N,S]])
 meet('fork','Y 形路口',223,-95,[[O,W],[O,NE],[O,SE]])
 meet('skew','斜交路口',67,-8,[[W,E],[NW,SE]])
 meet('multi','五岔路口',145,-8,[[W,E],[N,S],[O,NE]])
 const hub=point(223,-8),tips=[]
 project.objects.push(garden(hub.x,hub.z,SEED))
 add('ring','L4','四臂环岛 · 顺时针',[hub,point(hub.x+17,hub.z)],{shape:'roundabout',direction:'forward'},null)
 for(const [i,[x,z]] of [[1,0],[0,1],[-1,0],[0,-1]].entries()){
  const tip=point(hub.x+32*x,hub.z+32*z)
  add('ring-'+i,'L4','环岛 · '+'东南西北'[i]+'口',[point(hub.x+17*x,hub.z+17*z),tip],{},['open','external'])
  tips.push(tip)
 }
 allWays('ring',tips)
 bookmark('四臂环岛 · 顺时针',point(223,9))
 for(const [i,end] of ['end','circle','tee'].entries()){
  const x=67+i*78,name=['合法尽端','圆形回车场','T 形回车场'][i]
  add('turn-'+end,'L4',name,[point(x,113),point(x,55)],{},['external',end])
  bookmark(name,point(x,55))
 }
 add('curve','L4','跨区块 S 弯 · 分段加宽、换色和加灯',
  [[-247,92],[-219,78],[-178,110],[-152,90]].map(([x,z])=>point(x,z)),
  {shape:'smooth',spans:[{from:30,to:80,kind:'ground',material:'minecraft:gray_concrete',lampSpacing:9,
   section:[{kind:'sidewalk',width:2},{kind:'lane',width:7},{kind:'sidewalk',width:2}]}]})
 add('arc','L5','三点圆弧',[point(-132,105),point(-110,83),point(-88,105)],{shape:'arc'})
 add('rounded','L5','切线圆角',[point(-69,104),point(-69,77),point(-42,77)],{shape:'rounded',radius:14})
 add('circle','L6','窄路圆环 · 半径 16',[point(-10,92),point(6,92)],{shape:'circle'},null)
 add('inner','L7','步道圆环 · 半径 8',[point(-10,92),point(-2,92)],{shape:'circle'},null)
 bookmark('S 弯 · 人工覆盖',point(-198,94))
 bookmark('圆弧与圆角',point(-78,90))
 bookmark('两级窄路圆环',point(-10,92))
 routes.push({id:'walk',mode:'walk',from:point(136,-99),to:point(136,-91)})
 routes.push({id:'curb-axis',mode:'walk',from:point(-212,4),to:point(-122,4)})
 routes.push({id:'curb-bias',mode:'walk',from:point(-73,-13),to:point(8,20)})
 return {project,spec:{area,roads,routes},seed:SEED}
}

export async function planAtlas(site=atlasLayout()){
 const {project,spec,seed}=site
 assert.equal(project.world,undefined)
 const old=serialize(project,view)
 const review=await previewNetwork(planningContext({project}),spec)
 assert.ok(review.ready,JSON.stringify(review.issues))
 assert.deepEqual(review.issues,[])
 assert.equal(review.routes.length,71)
 assert.ok(review.routes.every(r=>r.reachable))
 for(const r of review.routes){
  assert.equal(r.path.length,r.length+1)
  for(let i=1;i<r.path.length;i++){
   const a=r.path[i-1],b=r.path[i]
   assert.equal(Math.abs(a.x-b.x)+Math.abs(a.z-b.z),1)
   assert.equal(a.y,b.y)
  }
 }
 const next=networkProject(project,review)
 assert.equal(serialize(project,view),old)
 const accepted=serialize(next,view)
 const reopened=parseProject(accepted)
 assert.equal(reopened.format,'mc-map-studio-4')
 assert.deepEqual(JSON.parse(serialize(reopened,reopened.view)),JSON.parse(accepted))
 const roads=reopened.objects.filter(o=>o.kind==='road')
 const cells=gradedCells(roads)
 const grades=GRADES.map((grade,i)=>{
  const axis=roads.find(r=>r.id==='axis-'+grade),bias=roads.find(r=>r.id==='bias-'+grade)
  assert.equal(chainage(axis),96)
  assert.equal(Math.round(chainage(bias)),96)
  const width=[29,21,15,9,7,3,2][i]
  const surface=cells.filter(c=>c.roadId===axis.id),slant=cells.filter(c=>c.roadId===bias.id)
  for(let d=0;d<=96;d++)assert.equal(surface.filter(c=>c.x===axis.points[0].x+d).length,width)
  const lamps=surface.filter(light).length,diagonalLamps=slant.filter(light).length
  assert.equal(lamps,[8,10,12,14,16,0,0][i])
  assert.equal(diagonalLamps,lamps,grade+' 斜向灯位')
  return {grade,width,bands:axis.network.section.map(q=>q.kind+' '+q.width),length:96,
   diagonalLength:chainage(bias),lampSpacing:lamps?axis.lampSpacing:null,lamps,diagonalLamps,
   surface:surface.length,diagonalSurface:slant.length}
 })
 const misplaced=cells.filter(c=>light(c)&&(c.kind==='lane'||c.junction||c.crossing))
 assert.equal(misplaced.length,0)
 const nodes=review.graph.nodes.filter(n=>n.roads.length>1)
 assert.deepEqual(nodes.map(n=>n.kind).sort(),['T','Y','cross','multi','roundabout','roundabout','roundabout','roundabout','skew'])
 const {algorithm,cut,fill,works,batches}=review
 const routes=review.routes.map(({id,mode,length,roads})=>({id,mode,length,roads}))
 return {project:reopened,siteText:old,projectText:accepted,
  report:{version:'0.8.0',seed,algorithm,area:spec.area,objects:reopened.objects.length,bookmarks:reopened.marks.length,
   roads:roads.length,cut,fill,works,batches,grades,junctions:nodes,turnarounds:['end','circle','tee'],
   crossings:roads.flatMap(r=>r.network.crossings),routes,passed:routes.length,issues:review.issues,
   surface:cells.length,lamps:cells.filter(light).length,lampPosts:cells.filter(c=>c.lamp).length,
   insetLights:cells.filter(c=>c.insetLight).length,misplacedLamps:misplaced.length}}
}

/** Reopen the archive under a fresh test directory. Check every block and
 * quart of every authored chunk, including the untouched layers below. */
export async function verifyAtlas(path,project){
 const expected=new Map(),resolve=stateResolver(project.catalog?.blocks)
 design(project.objects,(x,y,z,state)=>{
  const key=(x>>4)+','+(z>>4)
  if(!expected.has(key))expected.set(key,new Map())
  expected.get(key).set(y*256+(z&15)*16+(x&15),resolve(state))
 })
 const tmp=await temporary()
 try{
  const root=join(tmp.dir,'atlas')
  await unpackTerrainWorld(path,PREFIX,root)
  const {Data}=await readNBT(await readFile(join(root,'level.dat')))
  assert.equal(Data.LevelName,project.name)
  assert.equal(Data.WorldGenSettings.dimensions['minecraft:overworld'].generator.type,'minecraft:flat')
  const world=await openWorld(root,'minecraft:overworld',{cacheMiB:8})
  try{
   assert.equal(world.info.dataVersion,3465)
   let cells=0,air=0,lamps=0,quarts=0,authored=0,explicitAir=0
   for(const [key,positions] of expected){
    const [cx,cz]=key.split(',').map(Number)
    const chunk=await world.getChunk(cx,cz,true)
    assert.ok(chunk&&!chunk.partial,'区块未完整写入 '+key)
    const layers=new Set()
    authored+=positions.size
    for(const [index,state] of positions){
     layers.add(Math.floor(index/256))
     if(state==='minecraft:air')explicitAir++
    }
    for(let y=-64;y<=319;y++){
     const base=groundBlock(project.ground,y),modified=layers.has(y)
     for(let col=0;col<256;col++){
      const x=cx*16+(col&15),z=cz*16+(col>>4)
      const wanted=modified?positions.get(y*256+col)??base:base
      const actual=blockAt(chunk,x,y,z)
      if(actual!==wanted)assert.equal(actual,wanted,'存档回读差异 '+[x,y,z].join())
      if(actual==='minecraft:air')air++
      if(actual==='minecraft:sea_lantern')lamps++
      cells++
      if(!(x%4||z%4||y%4)){
       assert.equal(biomeAt(chunk,x,y,z),'minecraft:plains')
       quarts++
      }
     }
    }
   }
   const {x,y,z}=world.info.spawn
   assert.deepEqual({x,y,z},{...spawn,y:65})
   const c=await world.getChunk(x>>4,z>>4,true)
   assert.notEqual(blockAt(c,x,y-1,z),'minecraft:air')
   for(const h of [y,y+1])assert.equal(blockAt(c,x,h,z),'minecraft:air')
   return {dataVersion:world.info.dataVersion,spawn:world.info.spawn,chunks:expected.size,
    cells,air,solid:cells-air,authored,explicitAir,lamps,quarts,blockDifferences:0,biomeDifferences:0}
  }finally{await world.close()}
 }finally{await tmp.cleanup()}
}

export async function buildAtlas(folder){
 const root=resolve(folder)
 await mkdir(root)
 const {projectText,siteText,report}=await planAtlas()
 const write=(suffix,data)=>writeFile(file(root,suffix),data,{flag:'wx'})
 const siteBytes=gzipSync(siteText),projectBytes=gzipSync(projectText)
 await write('-site.mcs',siteBytes)
 await write('.mcs',projectBytes)
 const project=parseProject(gunzipSync(await readFile(file(root,'.mcs'))).toString('utf8'))
 const {ground:flat,name,objects:items,zones}=project
 assert.equal(project.world,undefined)
 const plan=await compileWorld({flat,name,zones,items})
 assert.deepEqual(plan.problems,[])
 const tmp=await temporary()
 try{
  const result=await createFlatWorld({parent:tmp.dir,folder:PREFIX,name,ground:flat,spawn,spawnRadius:0,patch:plan.patches})
  const zip=await pack(result.path,PREFIX)
  await write('.zip',zip)
  const verified=await verifyAtlas(file(root,'.zip'),project)
  assert.equal(verified.lamps,report.lamps)
  assert.equal(verified.chunks,result.chunks)
  assert.equal(verified.authored,result.changes)
  const world={prefix:PREFIX,batches:plan.patches.length,writes:result.changes,
   chunks:result.chunks,regions:result.regions,zipBytes:zip.length,sha256:hash(zip),verified}
  const summary={...report,site:{bytes:siteBytes.length,sha256:hash(siteBytes)},
   project:{bytes:projectBytes.length,sha256:hash(projectBytes)},world}
  await write('.json',JSON.stringify(summary,null,2)+'\n')
  return summary
 }finally{await tmp.cleanup()}
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 if(process.argv.length!==3)throw Error('用法  node tools/atlas-example.mjs <新目录>')
 const {roads,passed,world}=await buildAtlas(process.argv[2])
 console.log({roads,passed,world})
}
