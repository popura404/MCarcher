// An authored site with no roads. The only construction step between the
// two projects is a single automatic network request for the whole site.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {mkdir,readFile,writeFile} from 'node:fs/promises'
import {dirname,join,resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {gzipSync,gunzipSync} from 'node:zlib'
import {bundle} from '../tests/bundle.mjs'
import {planningContext} from '../tests/fixtures/planning.mjs'
import {at,box,seed} from '../tests/fixtures/nature.mjs'
import {temporary} from '../world/test/fixtures.cjs'
import {createFlatWorld} from '../world/new-world.cjs'
import {verifyTerrainWorld,unpackTerrainWorld} from './nature-example.mjs'
import {pack} from './urban-example.mjs'

const {fresh,initialView,serialize,parseProject,makeBuilding,compileBoxes,design,
 listStyles,paintStyle,districtEntries,previewNature,acceptNature,createGrid,noise,
 defaultRecipe,reviseRecipe,previewNetwork,networkProject,checkRoutes,
 chainage,gradedCells,GRADES,compileWorld,emitBiomes,stateResolver,groundBlock,readNBT,
 canonicalState,derivedPrefabs,checkRange,Layer,chimney,waterTower,van,kiosk,parking,lettering}=bundle([
 "export {fresh,initialView,serialize,parseProject,design} from './src/model'",
 "export {makeBuilding,chainage,gradedCells,GRADES} from './engine/index.ts'",
 "export {readNBT} from './engine/nbt.ts'",
 "export {compileBoxes} from './src/structure'",
 "export {Layer} from './src/districts/site'",
 "export {chimney,waterTower,van} from './src/districts/industry'",
 "export {kiosk,parking,lettering} from './src/districts/details'",
 "export {canonicalState} from './engine/states'",
 "export {derivedPrefabs} from './src/assembly-data'",
 "export {checkRange} from './src/design-limits'",
 "export {listStyles} from './src/styles/presets'",
 "export {paintStyle} from './src/styles/paint'",
 "export {districtEntries} from './src/district-audit'",
 "export {previewNature,acceptNature} from './src/terrain/plan'",
 "export {createGrid} from './src/terrain/grid'",
 "export {noise} from './src/terrain/conditions'",
 "export {defaultRecipe,reviseRecipe} from './src/terrain/recipes'",
 "export {previewNetwork,networkProject} from './src/transport/plan'",
 "export {checkRoutes} from './src/transport/graph'",
 "export {compileWorld} from './src/compile-worker'",
 "export {emitBiomes} from './src/terrain/store'",
 "export {stateResolver} from './src/registry'",
 "export {groundBlock} from './src/eyedropper'"
].join('\n'))

const stem='v0.8-network',name='青湾 · 滨河机厂与工人新村'
export const prefix='MCarcher-Qingwan',area=box(-160,159,-80,175,52,119)
const width=320,depth=256
const view={...initialView(),x:0,y:67,z:51,angle:Math.PI+.31,pitch:.89,zoom:3.15}
const q=(x,z,y=64)=>({x,y,z})
const hash=bytes=>createHash('sha256').update(bytes).digest('hex')
const mix=(...pairs)=>pairs.map(([id,weight=1])=>({state:'minecraft:'+id,weight}))
const ref=({id,revision})=>({id,revision})
const park=q(94,122)
const baseSpecs=[
 ['factory','一车间 · 老机修厂',30,120,29,19,2,'plant'],
 ['home','青湾新村 · 1 号楼',-49,100,25,13,4,'garden'],
 ['dispatch','二车间 · 总装库',66,111,23,17,2,'parapet'],
 ['row-2','青湾新村 · 2 号楼',-94,117,19,17,5,'parapet'],
 ['row-3','青湾新村 · 3 号楼',-22,126,19,15,4,'plant'],
 ['row-4','青湾新村 · 4 号楼',-113,88,21,15,3,'garden'],
 ['row-5','青湾新村 · 5 号楼',-61,71,15,15,3,'parapet']
]
export function buildings(p){
 const [industrial,residential]=listStyles(p)
 return baseSpecs.map(([id,name,x,z,width,depth,floors,crown],i)=>{
  const store=i===0||i===2
  const b=makeBuilding(id,x-(width>>1),64,z,{name,style:store?'warehouse':'residential',
   rotation:180,width,depth,floors,crown,bay:4,finish:store?'industrial':'warm',autoLayout:'program'})
  const painted=paintStyle(b,store?industrial:residential)
  if(!store&&i>1&&i%2)painted.facade='loggia'
  if(id==='home')painted.assembly={recipe:'cn-residence',version:1,slots:{front:'home-front',east:'home-east'}}
  if(i===0||i===1)painted.locked=true
  return painted
 })
}

const entry=b=>{
 const doors=districtEntries(b)
 const {door}=doors[Math.floor(doors.length/2)]
 return {...door,y:b.y}
}
export function networkRequest(p){
 const [industrial,residential]=listStyles(p)
 const grades=Object.fromEntries(GRADES.map(g=>[g,
  ['L3','L4','L5'].includes(g)?{style:ref(industrial)}:
   ['L1','L2'].includes(g)?{style:ref(residential)}:{}]))
 const demands=baseSpecs.map(([building])=>{
  const b=p.objects.find(v=>v.id===building)
  return {...entry(b),building,kind:b.style==='warehouse'?'freight':'home'}
 })
 const targets=[...demands.slice(0,2),{...park,kind:'park'},{...q(0,107),kind:'village'},...demands.slice(2)]
 return {area,auto:{connections:[q(-130,0),q(130,0)],grades,targets,seed,
  rampDirection:'forward',prefer:'bridge',keepWater:true}}
}

const river=[
 [-160,-39,18],[-133,-42,20],[-95,-34,15],[-59,-45,20],[-34,-40,18],
 [-22,-22,14],[-11,5,12],[1,12,14],[15,6,12],[27,-20,13],
 [41,-39,18],[66,-45,19],[114,-34,16],[143,-42,20],[159,-42,18]
]
const lake=[[110,104],[119,98],[132,99],[143,110],[147,125],[140,141],[128,148],
 [114,144],[105,134],[104,121]].map(([x,z])=>at(x,z))
function elevation(x,z){
 const peak=(cx,cz,u,v)=>Math.exp(-(((cx-x)/u)**2+((cz-z)/v)**2))
 const rough=1+.34*(noise(seed,'cliff',x,z,13)-.5)+.18*(noise(seed,'rock',x,z,4)-.5)
 const ridge=19*peak(-103,-77,34,15)+11*peak(-59,-75,28,11)+
  15*peak(-8,-68,31,18)+9*peak(35,-77,25,12)+17*peak(112,-78,36,15)
 const southern=14*peak(-116,162,33,17)+10*peak(-53,157,25,12)+9*peak(60,170,37,12)
 const rim=7*peak(-151,74,10,22)+6*peak(151,62,9,28)
 // Keep the prepared building pads level. Hills meet the alluvium
 // through a smooth shoulder, with a lower terrace on the inside bend.
 let h=64+rough*(ridge+southern+rim)
 if(z>42&&z<151&&x>-132&&x<139)h=64
 for(let j=1;j<river.length;j++){
  const [a,b,w]=river[j-1],[u,v,k]=river[j]
  const dx=u-a,dz=v-b,t=Math.min(1,Math.max(0,((x-a)*dx+(z-b)*dz)/(dx*dx+dz*dz)))
  const radius=(w+t*(k-w))/2,offset=Math.hypot(x-a-t*dx,z-b-t*dz)-radius
  const slope=Math.min(1,Math.max(0,(offset-1)/7))
  h=Math.min(h,61+3*slope+Math.max(0,offset-7)**2/12)
 }
 return Math.round(h)
}
function natureRequests(){
 const base=defaultRecipe(),layers=structuredClone(base.layers)
 layers.find(q=>q.role==='surface').rules.push(
  {id:'rock-face',priority:18,when:{elevation:[69,110],slope:[29,90]},
   material:mix(['andesite',7],['stone',4],['mossy_cobblestone'])},
  {id:'woodland',priority:17,when:{elevation:[70,110],slope:[0,29]},
   material:mix(['grass_block',8],['moss_block',2],['podzol'])})
 const recipe=reviseRecipe(base,{seed,name:'青湾 · 砾岩坡与冲积台地',layers})
 const heights=new Uint16Array(width*depth)
 for(let i=0;i<heights.length;i++)heights[i]=257*elevation(i%width+area.minX,Math.floor(i/width)+area.minZ)
 const shore={width:2,thickness:2,shallowDepth:1,material:mix(['sand',6],['clay']),
  shallows:mix(['clay',4],['gravel'])}
 const north=[at(-142,-64),at(-102,-65),at(-72,-69),at(-30,-64),at(10,-59),at(61,-67),at(110,-62),at(142,-65)]
 const back=[at(-138,128),at(-126,151),at(-95,155),at(-52,152),at(-14,156),at(14,162)]
 const fringe=[at(45,163),at(89,153),at(123,159),at(149,146)]
 const gardens=[at(116,67),at(127,83),at(147,96)]
 const trees={kind:'plants',mode:'tree',seed,spacing:5,density:.068,height:[5,8],crown:2,
  slope:[0,40],elevation:[63,88]}
 const birch={...trees,trunk:'minecraft:birch_log',leaves:'minecraft:birch_leaves[persistent=true]'}
 return [
  ['冲积平地 · 北岭与南丘',{kind:'heightmap',baseY:58,recipe,
   field:{x:area.minX,z:area.minZ,width,depth,heights,min:0,max:255,sampling:'nearest',invert:false}}],
  ['北岭 · 针叶林群系',{kind:'biome',mode:'surface',id:'minecraft:taiga',stroke:{path:north,radius:16}}],
  ['南丘 · 草甸群系',{kind:'biome',mode:'surface',id:'minecraft:meadow',stroke:{path:[...back,...fringe],radius:14}}],
  ['曲江 · 回水湾与沙洲',{kind:'river',seed,level:60,recipe,biome:'minecraft:river',
   points:river.map(([x,z,width])=>({x,z,width,depth:3,bankSlope:.68})),
   outlets:[{edge:'west',min:-59,max:-19},{edge:'east',min:-61,max:-23}],
   shore:{...shore,inner:mix(['sand',10],['clay']),outer:mix(['gravel',5],['andesite'])}}],
  ['东园 · 月牙湖',{kind:'lake',seed,level:63,depth:4,bankSlope:.67,biome:'minecraft:river',
   boundary:lake,origin:at(126,119),shore,bed:mix(['clay',5],['gravel'])}],
  ['北坡 · 云杉林',{...trees,stroke:{path:north,radius:12},
   trunk:'minecraft:spruce_log',leaves:'minecraft:spruce_leaves[persistent=true]'}],
  ['南丘 · 栎树林',{...trees,stroke:{path:back,radius:10}}],
  ['湖岸 · 白桦林',{...birch,stroke:{path:fringe,radius:8}}],
  ['东园 · 林荫坡',{...trees,stroke:{path:gardens,radius:11}}],
  ['西侧 · 防护林',{...birch,stroke:{path:[at(-141,34),at(-146,78),at(-144,113)],radius:7}}],
  ['新村 · 西院花木',{...trees,height:[4,6],density:.13,spacing:4,
   stroke:{path:[at(-85,60),at(-87,78),at(-86,102)],radius:3.5}}],
  ['新村 · 中院绿地',{...birch,height:[4,6],density:.13,spacing:4,
   stroke:{path:[at(-37,56),at(-35,72),at(-35,86)],radius:6}}],
  ['新村 · 花草地',{kind:'plants',mode:'grass',seed,density:.17,original:['minecraft:grass_block'],
   stroke:{path:[at(-123,112),at(-112,130),at(-112,144)],radius:8},
   grass:mix(['grass',9],['dandelion'],['poppy'],['azure_bluet'])}],
  ['东园 · 湖滨花甸',{kind:'plants',mode:'grass',seed,density:.2,original:['minecraft:grass_block'],
   stroke:{path:[at(90,147),at(108,151),at(136,152)],radius:5},
   grass:mix(['grass',9],['cornflower'],['poppy'],['oxeye_daisy'])}]
 ]
}
export async function landscape(){
 let project=fresh(name+' · 规划底图')
 const layers=[]
 for(const [i,[name,spec]] of natureRequests().entries()){
  const ctx=planningContext({project})
  const c=await previewNature(ctx,{name,area,spec})
  assert.ok(c.ready,name+' '+JSON.stringify(c.stats.problems.slice(0,5)))
  assert.ok(c.stats.changed+c.stats.biomes>0,name)
  project=await acceptNature(ctx,c)
  const id='qingwan-'+String(i+1).padStart(2,'0')
  project.objects.at(-1).id=id
  const {changed,biomes,skipped}=c.stats,{wetColumns,planted}=c.report
  layers.push({id,name,kind:spec.kind,changed,biomes,skipped,wetColumns,planted})
 }
 return {project,layers}
}

const steel='iron_block',grey='polished_andesite',stripe='yellow_concrete'
const white='white_concrete',light='sea_lantern',stone='smooth_stone'
const leaves='azalea_leaves[persistent=true]'
function industrialYards(add){
 add('动力场 · 砖烟囱、双锅炉与蒸汽管廊',a=>{
  a.ground(8,69,26,95,'andesite')
  a.outline(9,70,25,94,0,stripe)
  chimney(a.at(15,87))
  for(const x of [13,21]){
   for(let y=1;y<=12;y++)a.oval(x,75,3,3,y,y%5?white:grey)
   a.oval(x,75,3,3,13,'smooth_stone_slab')
   a.dot(x,14,75,light)
   a.box(x,8,78,x,8,85,'cut_copper')
   a.post(x,81,1,7,grey)
  }
  a.box(13,8,85,21,8,85,'cut_copper')
 })
 add('厂牌 · 一厂装卸口',a=>{
  for(const x of [20,40])a.post(x,119,1,12,'polished_blackstone')
  lettering(a.at(30,119,180),12,'一厂','red_concrete')
 })
 add('供水站 · 桁架水塔与围栏',a=>{
  a.ground(43,64,60,84,'stone_bricks')
  a.outline(44,65,59,83,0,white)
  waterTower(a.at(51,74))
  for(const z of [65,83])a.box(43,1,z,60,1,z,'iron_bars[east=true,west=true]')
 })
 add('装运区 · 轨道式门吊与彩色货箱',a=>{
  a.ground(41,87,62,109,'andesite')
  a.outline(41,87,62,109,0,stripe)
  const paint=['red_terracotta','cyan_concrete','blue_terracotta','yellow_terracotta']
  for(const [i,x] of [45,53].entries())for(const [j,z] of [89,99].entries()){
   const top=i===j?5:1
   for(let y=1;y<=top;y+=4){
    a.box(x,y,z,x+4,y+3,z+7,paint[(i+2*j+(y-1)/2)%4])
    a.box(x,y,z,x+4,y+3,z,grey)
    for(const k of [1,3])a.box(x+k,y,z,x+k,y+3,z,steel)
   }
  }
  for(const x of [43,60]){
   a.box(x,1,88,x,1,108,'polished_blackstone')
   for(const z of [94,102]){
    a.box(x-1,1,z-1,x+1,2,z+1,grey)
    a.post(x,z,3,14,stripe)
    a.box(42,13,z,61,14,z,stripe)
   }
   a.box(x,13,94,x,13,102,stripe)
  }
  a.box(54,15,94,57,17,97,white)
  a.box(54,16,94,57,16,97,'cyan_stained_glass')
  a.box(49,14,94,50,14,102,steel)
  for(const z of [96,100])a.post(49,z,8,13,'chain[axis=y]')
  a.box(48,7,96,50,8,100,stripe)
  for(const x of [43,60])for(const z of [94,102])a.dot(x,15,z,light)
 })
 add('一车间 · 货车等候区',a=>{
  a.ground(12,99,27,116,grey)
  for(const x of [13,19,25])a.ground(x,100,x,111,stripe)
  van(a.at(16,102),'red_concrete')
  van(a.at(22,101),'cyan_concrete')
  for(const x of [15,21])a.ground(x,114,x+2,114,white)
 })
 add('二车间 · 绿篱与装卸车位',a=>{
  a.ground(76,73,88,102,'andesite')
  for(const z of [74,80,86,92,98])a.ground(78,z,87,z,stripe)
  for(const [i,z] of [77,83,95].entries())van(a.at(86,z,90),[stripe,'blue_concrete',white][i])
  a.box(88,1,73,88,1,102,leaves)
  for(const z of [75,83,91,99])a.tree(88,z,true)
 })
}

function community(add){
 add('工人新村 · 中庭花池与长椅',a=>{
  const b=a.at(-72,99)
  b.ground(-6,-9,6,10,'moss_block')
  b.ground(-6,-1,6,1,'polished_diorite')
  b.ground(-1,-9,1,10,'polished_diorite')
  b.oval(0,0,4,4,0,stone)
  b.oval(0,0,3,3,1,white)
  b.oval(0,0,2,2,1,'light_blue_stained_glass')
  b.post(0,0,2,4,'exposed_cut_copper')
  b.dot(0,5,0,light)
  b.bench(0,-6);b.at(0,7,180).bench(0,0)
  for(const x of [-4,4])for(const z of [-7,8])b.tree(x,z,true)
 })
 add('新村 · 红土球场与灯杆',a=>{
  a.ground(-19,64,-6,95,'green_terracotta')
  a.ground(-18,66,-7,93,'orange_terracotta')
  a.outline(-18,66,-7,93,0,white)
  a.oval(-13,80,3,3,0,white)
  a.oval(-13,80,2,2,0,'orange_terracotta')
  a.ground(-18,80,-7,80,white)
  for(const [z,k] of [[65,1],[94,-1]]){
   a.ground(-15,z+2*k,-11,z+6*k,'blue_terracotta')
   a.outline(-16,z+k,-10,z+7*k,0,white)
   a.post(-13,z,1,5,steel)
   a.box(-15,4,z+k,-11,6,z+k,white)
   a.box(-13,4,z,-13,4,z+k,steel)
   a.dot(-13,4,z+2*k,'red_concrete')
   a.post(-19,z,1,6,grey);a.dot(-19,7,z,light)
  }
 })
 add('新村 · 小卖部与早点铺',a=>{
  a.ground(-11,110,10,122,'stone_bricks')
  kiosk(a.at(-6,118,180),'red_concrete')
  kiosk(a.at(5,118,180),'cyan_concrete')
  for(const x of [-8,6])a.bench(x,112)
  for(const x of [-10,9])a.tree(x,113,true)
 })
 add('新村 · 树荫车场',a=>{
  a.ground(-74,121,-38,137,'andesite')
  parking(a.at(-73,122),7,['blue_terracotta',white,'','red_concrete',steel,'','green_terracotta'])
  a.box(-74,1,137,-38,1,137,leaves)
  for(let x=-71;x<=-40;x+=6)a.tree(x,135)
 })
 add('东园 · 望湖台与歇山亭',a=>{
  a.ground(91,125,101,132,'spruce_planks')
  a.box(101,1,125,101,1,132,'dark_oak_fence[north=true,south=true]')
  for(const z of [125,132]){
   a.post(100,z,1,3,'stripped_spruce_log[axis=y]')
   a.dot(100,4,z,light)
  }
  const b=a.at(85,129)
  b.ground(-5,-5,5,5,'polished_diorite')
  b.outline(-5,-5,5,5,0,grey)
  for(const x of [-4,4])for(const z of [-4,4]){
   b.post(x,z,1,5,'red_terracotta')
   b.dot(x,1,z,'stone_bricks')
   b.dot(x,6,z,'gold_block')
   b.dot(x,7,z,'dark_prismarine')
  }
  b.outline(-5,-5,5,5,5,'stripped_spruce_log[axis=x]')
  for(let j=0;j<5;j++){
   const w=5-j,d=Math.max(1,w-1)
   b.box(-w,6+j,-d,w,6+j,d,'dark_prismarine')
   b.box(-d,6+j,-w,d,6+j,w,'dark_prismarine')
  }
  b.dot(0,5,0,light)
  b.post(0,11,0,12,'exposed_cut_copper')
  b.bench(0,-3)
 })
 add('东园 · 沿轴树阵与花坛',a=>{
  for(const x of [86,102]){
   a.ground(x-2,54,x+2,68,'moss_block')
   a.outline(x-2,54,x+2,68,1,leaves)
   for(const z of [56,62,67])a.tree(x,z)
   for(const z of [58,64])a.box(x-1,1,z,x+1,1,z+1,'flowering_azalea_leaves[persistent=true]')
  }
 })
}

function prepare(p){
 const used=new Map(),natural=createGrid(p,area)
 const inspect=part=>{
  checkRange(part,p,area)
  const columns=new Set()
  design([part],(x,_,z)=>{
   const k=x+','+z
   if(columns.has(k))return
   const col=natural.column(x,z)
   if(col.ground!==64||col.water!==null||col.top!==64)assert.fail(part.id+' 台地未清空 '+k)
   if(used.has(k))assert.fail(part.id+' / '+used.get(k)+' 重叠 '+k)
   columns.add(k)
  })
  for(const k of columns)used.set(k,part.id)
  p.objects.push(part)
 }
 for(const b of buildings(p)){
  inspect(b)
  for(const part of derivedPrefabs(b,{cells:0,writes:0,volume:0}))inspect(part)
 }
 let index=0
 function add(name,paint){
  const a=new Layer()
  paint(a)
  const boxes=a.boxes.map(([x,y,z,X,Y,Z,m])=>[x,y,z,X,Y,Z,canonicalState(m)])
  const part=compileBoxes('detail-'+(++index),q(0,0),name,boxes,{cells:0,writes:0,volume:0})
  inspect({...part,manual:true})
 }
 industrialYards(add)
 community(add)
}

export async function networkSite(){
 const {project,layers}=await landscape()
 prepare(project)
 const marks=[
  ['曲江桥位 · 保留水面',q(-12,3,60)],['工业区 · 装卸口',q(34,119)],['供水站 · 水塔',q(51,74,92)],
  ['职工新村 · 封阳台与门斗',q(-49,98)],['新村 · 小卖部',q(0,112)],
  ['东园 · 望湖台',q(96,128)],['北岭 · 云杉林',q(-101,-68,80)]
 ]
 project.marks=marks.map(([name,point])=>({name,...point}))
 return {project,layers}
}

const position=({x,y,z})=>x+','+y+','+z
const marks=[
 ['西口 · 快速路出口',-110,0],['单向匝道 · 集散路',-74,36],['曲江桥 · 回水湾',0,0],
 ['工业支路 · 货运',34,80],['市场巷 · 混行',0,104],['新村 · 斑马线',-49,36],['东园 · 步行入口',94,122]
].map(([name,x,z])=>({name,...q(x,z)}))

/** Read the authored layers without consulting compiled patches. Indices
 * are dense only between the design limits, with the normal flat-world
 * substrate outside them. Every checked point uses world coordinates. */
export function networkReference(p){
 assert.equal(p.world,undefined)
 assert.deepEqual(p.zones,[])
 const size=width*depth*(area.maxY-area.minY+1)
 const solids=new Uint16Array(size),quarts=new Uint16Array(size/64)
 const resolve=stateResolver(p.catalog?.blocks)
 const states=[null],lookup=new Map()
 const id=state=>{
  if(!lookup.has(state)){
   assert.ok(states.length<65536)
   lookup.set(state,states.push(state)-1)
  }
  return lookup.get(state)
 }
 const index=(x,y,z)=>((y-area.minY)*depth+z-area.minZ)*width+x-area.minX
 const quart=(x,y,z)=>(((y-area.minY)>>2)*(depth>>2)+((z-area.minZ)>>2))*(width>>2)+((x-area.minX)>>2)
 const ensure=(x,y,z)=>{
  if(x<area.minX||x>area.maxX||z<area.minZ||z>area.maxZ||y<area.minY||y>area.maxY)
   assert.fail('设计超出核对范围 '+[x,y,z])
 }
 design(p.objects,(x,y,z,m)=>{ensure(x,y,z);solids[index(x,y,z)]=id(resolve(m))})
 emitBiomes(p.objects,(x,y,z,m)=>{ensure(x,y,z);quarts[quart(x,y,z)]=id(m)})
 const flat=Array.from({length:384},(_,i)=>groundBlock(p.ground,i-64))
 return {
  block:(x,y,z)=>states[solids[index(x,y,z)]]??flat[y+64],
  biome:(x,y,z)=>states[quarts[quart(x,y,z)]]??'minecraft:plains'
 }
}

function physicalPaths(routes,roads,cells,get){
 const grade=new Map(roads.map(o=>[o.id,o.network.grade]))
 const paving=new Map(cells.map(c=>[position(c),c]))
 return routes.map(r=>{
  const {id,mode,path,roads:ids,length}=r
  assert.ok(r.reachable&&path.length>1,JSON.stringify(r.issues))
  assert.equal(length,path.length-1)
  let over=0
  for(const [i,p] of path.entries()){
   const {x,y,z}=p
   if(i)assert.equal(Math.abs(x-path[i-1].x)+Math.abs(z-path[i-1].z),1)
   const c=paving.get(position(p))
   if(mode==='walk'&&c){
    assert.ok(c.crossing||['path','sidewalk','shared'].includes(c.kind))
    if(c.crossing&&c.kind==='lane')over++
   }
   assert.doesNotMatch(get(x,y,z),/air|water|lava/)
   for(let dy=1;dy<=(mode==='freight'?3:2);dy++){
    const state=get(x,y+dy,z)
    if(mode==='walk'&&(i===0||i===length)&&state.includes('_door['))continue
    if(state!=='minecraft:air')assert.fail('通路 '+id+' 在 '+[x,y+dy,z]+' 受阻 '+state)
   }
  }
  return {id,mode,length,from:path[0],to:path.at(-1),roads:ids,grades:ids.map(k=>grade.get(k)),
   ...(mode==='walk'?{crosswalkLaneCells:over}:{})}
 })
}

function inspectBridge(grid,main,cells,get){
 const holdings=main.network.works
 const supports=holdings.filter(w=>w.role==='abutment'||w.role==='pier')
 const banks=new Set()
 for(const w of supports){
  assert.equal(grid.column(w.x,w.z).water,null)
  if(w.role==='abutment')banks.add(w.x)
 }
 assert.equal(banks.size,2)
 let wet=0,water=0
 for(const {x,y,z,structure} of cells){
  const c=grid.column(x,z)
  if(c.water===null)continue
  assert.equal(structure,'bridge')
  for(let h=c.ground+1;h<=c.water;h++){
   assert.equal(get(x,h,z),'minecraft:water[level=0]')
   water++
  }
  for(const h of [c.water+1,c.water+2])assert.equal(get(x,h,z),'minecraft:air')
  assert.equal(get(x,y-1,z),'minecraft:stone_bricks')
  wet++
 }
 assert.ok(wet>100)
 return {abutments:[...banks].sort((a,b)=>a-b),wetColumns:wet,retainedWaterBlocks:water,
  waterLost:0,minimumChannelClearance:2}
}

export async function applyNetwork(site){
 const input=serialize(site,view)
 assert.equal(site.world,undefined)
 assert.equal(site.objects.some(o=>o.kind==='road'),false)
 const spec=networkRequest(site)
 const review=await previewNetwork(planningContext({project:site}),spec)
 assert.ok(review.ready,JSON.stringify(review.issues.slice(0,5)))
 assert.deepEqual(review.issues,[])
 assert.equal(review.alternatives.find(o=>o.chosen).strategy,'bridge')
 assert.equal(review.access.passed,baseSpecs.length)
 const next=networkProject(site,review)
 const final={...next,name,marks:[...marks,...site.marks]}
 assert.equal(serialize(site,view),input)
 const {roads,graph,alternatives,cut,fill,piers,works,batches,algorithm}=review
 const retained=site.objects.map(o=>o.id)
 for(const o of site.objects)assert.deepEqual(final.objects.find(q=>q.id===o.id),o)
 assert.deepEqual(final.objects.filter(o=>!retained.includes(o.id)),roads)
 assert.deepEqual(new Set(roads.map(o=>o.network.grade)),new Set(GRADES))
 assert.equal(roads.filter(r=>r.network.connector==='ramp').length,1)
 assert.equal(roads.find(r=>r.network.connector==='ramp').network.direction,'forward')
 const gate=review.routes.find(r=>r.id==='gate-0'),home=review.routes.find(r=>r.id==='walk-1')
 const grid=createGrid(site,area)
 const [wrong,back]=checkRoutes(final,grid,[
  {id:'against-ramp',mode:'freight',building:'factory',from:gate.path.at(-1),to:spec.auto.connections[0]},
  {id:'park-home',mode:'walk',building:'home',from:park,to:home.path[0]}
 ],graph)
 assert.ok(!wrong.reachable&&wrong.issues.length)
 assert.equal(wrong.issues[0].code,'ROAD_DIRECTION')
 assert.ok(back.reachable,JSON.stringify(back.issues))
 const cells=gradedCells(roads),{block}=networkReference(final)
 assert.ok(cells.every(c=>!c.lamp||c.kind!=='lane'&&!c.junction&&!c.crossing))
 const routes=physicalPaths([...review.routes,back],roads,cells,block)
 assert.deepEqual(routes.find(r=>r.id===gate.id).grades,['L1','L3','L2','L3','L4','L5'])
 assert.deepEqual(home.path.at(-1),park)
 assert.ok(routes.find(r=>r.id===home.id).crosswalkLaneCells>0)
 const bridge=inspectBridge(grid,roads.find(o=>o.network.grade==='L1'),cells,block)
 const access=review.access.buildings.map(({id,entryWidth,openWidth,status})=>({id,entryWidth,openWidth,status}))
 const summary={
  algorithm,spec,alternatives,cut,fill,piers,works,batches,access,
  roads:roads.map(o=>({id:o.id,name:o.name,grade:o.network.grade,direction:o.network.direction,
   style:o.network.style??null,connector:o.network.connector??null,length:chainage(o),width:o.width+2*o.sidewalk,
   controls:o.network.controls,spans:o.network.spans})),
  junctions:graph.nodes.filter(n=>n.roads.length>1),crossings:roads.flatMap(r=>r.network.crossings),
  routes,reverseFreight:{reachable:false,issue:wrong.issues[0]},bridge,
  surface:cells.length,lampPosts:cells.filter(c=>c.lamp).length,insetLights:cells.filter(c=>c.insetLight).length
 }
 return {final,summary}
}

const file=(root,suffix)=>join(root,stem+suffix)
async function save(root,suffix,p){
 const text=serialize(p,view),data=gzipSync(text)
 await writeFile(file(root,suffix),data,{flag:'wx'})
 const reopened=parseProject(gunzipSync(await readFile(file(root,suffix))).toString('utf8'))
 assert.deepEqual(JSON.parse(serialize(reopened,reopened.view)),JSON.parse(text))
 return {reopened,record:{bytes:data.length,sha256:hash(data),format:reopened.format,
  objects:reopened.objects.length,bookmarks:reopened.marks.length}}
}

/** Inspect the packaged artifact, including the original soil and air not
 * listed by the construction batch. Never follow a linked save path. */
export async function verifyNetworkArchive(path,p){
 assert.equal(p.world,undefined)
 const tmp=await temporary()
 try{
  const copy=join(tmp.dir,'reopened')
  await unpackTerrainWorld(path,prefix,copy)
  const {Data}=await readNBT(await readFile(join(copy,'level.dat')))
  assert.equal(Data.LevelName,p.name)
  assert.equal(Data.WorldGenSettings.dimensions['minecraft:overworld'].generator.type,'minecraft:flat')
  const full={...area,minY:-64,maxY:319}
  const verified=await verifyTerrainWorld(copy,full,networkReference(p))
  assert.equal(verified.chunks,width*depth/256)
  assert.equal(verified.cells,width*depth*384)
  assert.ok(verified.sources>0&&verified.river>0)
  return verified
 }finally{await tmp.cleanup()}
}

async function exportGame(root,p){
 assert.equal(p.world,undefined)
 const plan=await compileWorld({items:p.objects,zones:p.zones,flat:p.ground,name:p.name})
 assert.deepEqual(plan.problems,[])
 const tmp=await temporary()
 try{
  const world=await createFlatWorld({parent:tmp.dir,folder:prefix,name:p.name,ground:p.ground,
   patch:plan.patches,spawn:{x:-49,z:91},spawnRadius:0})
  const zip=await pack(world.path,prefix)
  const path=file(root,'.zip')
  await writeFile(path,zip,{flag:'wx'})
  const verified=await verifyNetworkArchive(path,p)
  assert.equal(world.chunks,verified.chunks)
  return {prefix,zipBytes:zip.length,sha256:hash(zip),batches:plan.patches.length,
   chunks:world.chunks,regions:world.regions,writes:world.changes,biomeWrites:world.biomeChanges,verified}
 }finally{await tmp.cleanup()}
}

export async function generateNetwork(folder){
 const root=resolve(folder)
 await mkdir(dirname(root),{recursive:true})
 await mkdir(root)
 const {project,layers}=await networkSite()
 const before=await save(root,'-site.mcs',project)
 const {final,summary}=await applyNetwork(before.reopened)
 const after=await save(root,'.mcs',final)
 const world=await exportGame(root,after.reopened)
 const authored={
  terrain:layers,
  buildings:project.objects.filter(o=>o.kind==='building').map(o=>({id:o.id,name:o.name,style:o.style,locked:!!o.locked})),
  linked:project.objects.filter(o=>o.binding).map(o=>({id:o.id,name:o.name,binding:o.binding})),
  manual:project.objects.filter(o=>o.manual).map(o=>({id:o.id,name:o.name})),
  roads:project.objects.filter(o=>o.kind==='road').length
 }
 const report={version:'0.8.0',command:'node tools/network-example.mjs .qa/new-network',seed,area,
  site:before.record,project:after.record,authored,automatic:summary,world}
 await writeFile(file(root,'.json'),JSON.stringify(report,null,2)+'\n',{flag:'wx'})
 return report
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 if(process.argv.length!==3)throw Error('用法  node tools/network-example.mjs <新目录>')
 const {automatic,world}=await generateNetwork(process.argv[2])
 console.log({roads:automatic.roads.length,routes:automatic.routes.length,world})
}
