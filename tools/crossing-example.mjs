// Generate and independently read back the public crossing example.
// All work happens in a new directory and a private, disposable test save.
import assert from 'node:assert/strict'
import {mkdir,readFile,readdir,writeFile} from 'node:fs/promises'
import {dirname,join,resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {gzipSync,gunzipSync} from 'node:zlib'
import {createHash} from 'node:crypto'
import {bundle} from '../tests/bundle.mjs'
import {planningContext} from '../tests/fixtures/planning.mjs'
import {at,box,seed} from '../tests/fixtures/nature.mjs'
import {createFlatWorld} from '../world/new-world.cjs'
import {archive,temporary} from '../world/test/fixtures.cjs'
import {unpackTerrainWorld,verifyTerrainWorld} from './nature-example.mjs'

const {
 fresh,serialize,initialView,parseProject,design,previewNature,acceptNature,createGrid,noise,
 defaultRecipe,reviseRecipe,previewNetwork,networkProject,buildGraph,checkRoutes,
 gradedRoad,chainage,compileWorld,emitBiomes,stateResolver,groundBlock
}=bundle(`
 export {fresh,serialize,initialView,parseProject,design} from './src/model'
 export {previewNature,acceptNature} from './src/terrain/plan'
 export {createGrid} from './src/terrain/grid'
 export {noise} from './src/terrain/conditions'
 export {defaultRecipe,reviseRecipe} from './src/terrain/recipes'
 export {previewNetwork,networkProject} from './src/transport/plan'
 export {buildGraph,checkRoutes} from './src/transport/graph'
 export {gradedRoad,chainage} from './engine/graded.ts'
 export {compileWorld} from './src/compile-worker'
 export {emitBiomes} from './src/terrain/store'
 export {stateResolver} from './src/registry'
 export {groundBlock} from './src/eyedropper'
`)

export const area=box(-160,159,-96,95,56,119)
const width=320,depth=192
const name='岚江岭 · 叠桥与山隧',stem='v0.8-crossing'
export const prefix='MCarcher-Lanjiang'
const view={...initialView(),x:0,y:69,z:-3,angle:.22,pitch:.89,zoom:3.12}
const point=(x,y,z)=>({x,y,z})
const base='minecraft:smooth_stone',band='minecraft:cyan_terracotta',paved='minecraft:gray_concrete'
const section=[
 {kind:'sidewalk',width:2},{kind:'cycle',width:2,material:band,direction:'reverse'},
 {kind:'lane',width:7},{kind:'cycle',width:2,material:band,direction:'forward'},
 {kind:'sidewalk',width:2}
]
const highway='lanjiang',flyover='eastbank',ramp='south-ramp'
const rail='minecraft:light_gray_concrete'
const elevated={foundation:'minecraft:polished_andesite',rail,pierSpacing:16}
export function networkSpec(includeRamp=true){
 const main={id:highway,grade:'L3',ends:['external','external'],controls:[point(-144,67,-18),point(144,67,-18)],
  options:{name:'岚江路 · 江桥与云门隧道',material:paved,sidewalkMaterial:base,section,lampSpacing:20,
   spans:[{from:38,to:90,kind:'bridge',keepWater:true,foundation:'minecraft:stone_bricks',rail:'minecraft:cyan_terracotta'},
    {from:192,to:256,kind:'tunnel',lampSpacing:8,light:'minecraft:sea_lantern'}]}}
 const upper={id:flyover,grade:'L4',ends:['external','external'],controls:[point(-8,77,-82),point(-8,77,82)],
  options:{name:'东岸高架 · 南北线',material:'minecraft:black_concrete',layer:1,
   markingMaterial:'minecraft:yellow_concrete',spans:[{from:0,to:164,kind:'viaduct',...elevated}]}}
 const controls=[point(26,67,-18),point(26,67,-8),point(26,75,44),point(8,77,44),point(-8,77,44)]
 const options={name:'栖松弯 · 单向上匝道',shape:'rounded',radius:12,maxSlope:1/6,connector:'ramp',
  direction:'forward',material:paved,markingMaterial:'minecraft:yellow_concrete'}
 const length=chainage(gradedRoad(ramp,controls,'L5',options))
 const link={id:ramp,grade:'L5',controls,endLayers:[0,1],
  options:{...options,spans:[{from:0,to:length,kind:'ramp',...elevated}]}}
 const roads=[main,upper]
 if(includeRamp)roads.push(link)
 const routes=[
  {id:'west-east',mode:'vehicle',from:point(-132,67,-18),to:point(132,67,-18),fromRoad:highway,toRoad:highway},
  {id:'north-south',mode:'vehicle',from:point(-8,77,-70),to:point(-8,77,70),fromRoad:flyover,toRoad:flyover}
 ]
 if(includeRamp)routes.push(upward())
 return {area,roads,routes}
}
function upward(){
 return {id:'entry',mode:'vehicle',from:point(-36,67,-18),to:point(-8,77,70),fromRoad:highway,toRoad:flyover}
}

const channel=[
 [-100,-110,24],[-86,-86,26],[-67,-64,23],[-80,-48,30],[-80,-38,32],[-80,-28,32],
 [-80,-8,32],[-80,4,32],[-80,14,30],[-101,35,25],[-112,55,27],[-94,81,20],[-92,108,23]
]
const mix=(...items)=>items.map(([id,weight=1])=>({state:'minecraft:'+id,weight}))
const clamp=v=>Math.max(0,Math.min(1,v))
const blend=(a,b,t)=>a+(b-a)*clamp(t)
function height(x,z){
 const dist=(x0,z0,sx,sz)=>((x-x0)/sx)**2+((z-z0)/sz)**2
 const peak=(...args)=>Math.exp(-dist(...args))
 const n=(id,s)=>noise(seed,id,x,z,s)-.5
 const rough=1+.32*n('wind',16)+.12*n('outcrop',5)
 const low=67+3*n('foothill',30)+1.6*n('grit',10)
 const high=23*peak(-139,-47,21,44)+15*peak(-130,67,24,25)+16*peak(-36,61,14,28)+
  19*peak(-36,-72,17,20)+16*peak(29,-69,23,18)+14*peak(133,70,22,23)
 const ridge=32*peak(74,-24,33,40)+22*peak(99,-53,27,21)+22*peak(104,6,24,19)+
  15*peak(60,10,20,18)+13*peak(139,-49,18,35)
 let h=low+(high+ridge)*rough
 // Blend the valley floor into the riverbank. The central straight reach
 // leaves all 32 wet columns and the two approach bearing stations distinct.
 const j=channel.findIndex(q=>q[1]>z),[a,b]=channel[j-1],[c,d]=channel[j]
 const river=blend(a,c,(z-b)/(d-b))
 h=blend(64,h,(Math.abs(x-river)-16)/13)
 h=blend(64,h,(Math.sqrt(dist(89,55,30,22))-1)/.8)
 // Shallow cuts at either portal preserve the actual ridge overhead.
 const land=x>=48&&x<112?Math.max(76,h):67
 h=blend(land,h,(Math.abs(z+18)-10)/13)
 const infield=Math.max(Math.abs(x-8)-26,0)
 if(x<48)h=blend(67,h,infield/10)
 return Math.max(64,Math.min(109,Math.round(h)))
}
function terrainRequests(){
 const recipe=defaultRecipe(),layers=structuredClone(recipe.layers)
 const surface=layers.find(l=>l.role==='surface')
 surface.rules.push(
  {id:'silver-cap',priority:23,when:{elevation:[94,319],slope:[0,46]},material:mix(['snow_block',9],['calcite'])},
  {id:'silver-crag',priority:22,when:{elevation:[85,319],slope:[37,90]},material:mix(['stone',6],['andesite',2],['diorite'])},
  {id:'mossy-ledge',priority:20,when:{elevation:[74,89],slope:[20,34]},material:mix(['grass_block',10],['moss_block'])}
 )
 const rock=reviseRecipe(recipe,{name:'云门岭 · 青苔岩棚与积雪山脊',seed,layers})
 const heights=new Uint16Array(width*depth)
 for(let i=0;i<heights.length;i++)heights[i]=257*height(area.minX+i%width,area.minZ+Math.floor(i/width))
 const shore={material:mix(['sand',9],['gravel']),thickness:2,width:4,
  shallows:mix(['clay',4],['gravel']),shallowDepth:1}
 const trees={kind:'plants',mode:'tree',seed,spacing:5,density:.072,height:[5,8],crown:2,slope:[0,36],elevation:[65,90]}
 const north=[at(-145,-41),at(-115,-69),at(-49,-70),at(-35,-51)]
 const east=[at(38,-64),at(73,-51),at(117,-62),at(145,-52)]
 const copse=[at(59,19),at(86,24),at(115,40),at(132,72)]
 const south=[at(-144,53),at(-73,24),at(-46,24),at(-42,74)]
 const rim=[[62,51],[68,39],[83,38],[94,43],[105,42],[113,51],[110,60],[98,68],[83,66],[72,69],[62,64]]
 return [
  ['岚江盆地 · 高程与地层',{kind:'heightmap',baseY:58,recipe:rock,
   field:{x:area.minX,z:area.minZ,width,depth,heights,min:0,max:255,sampling:'nearest',invert:false}}],
  ['山北 · 针叶林群系',{kind:'biome',mode:'surface',id:'minecraft:taiga',
   stroke:{path:[...north,at(0,-65),...east],radius:22}}],
  ['山南 · 低山草甸',{kind:'biome',mode:'surface',id:'minecraft:meadow',stroke:{path:copse,radius:24}}],
  ['岚江 · 三十二格保留航道',{kind:'river',seed,level:63,recipe:rock,biome:'minecraft:river',
   points:channel.map(([x,z,width])=>({x,z,width,depth:4,bankSlope:.62})),
   outlets:[{edge:'north',min:-122,max:-62},{edge:'south',min:-114,max:-70}],
   shore:{...shore,inner:mix(['sand',16],['clay']),outer:mix(['gravel',5],['andesite'])}}],
  ['曲玉湖 · 林缘浅滩',{kind:'lake',seed,level:63,depth:5,bankSlope:.68,biome:'minecraft:river',
   boundary:rim.map(([x,z])=>at(x,z)),origin:at(88,53),shore,bed:mix(['clay',4],['gravel'])}],
  ['南坡 · 湖畔石径',{kind:'brush',mode:'paint',seed,radius:1.4,hardness:.84,
   path:[at(49,71),at(57,63),at(56,53),at(63,37),at(77,31),at(95,36),at(110,34),at(122,49),at(120,61)],
   material:mix(['coarse_dirt',6],['andesite'],['gravel',2])}],
  ['西岭 · 云杉林',{...trees,stroke:{path:north,radius:15},trunk:'minecraft:spruce_log',
   leaves:'minecraft:spruce_leaves[persistent=true]'}],
  ['东岭 · 高山针叶林',{...trees,stroke:{path:east,radius:15},trunk:'minecraft:spruce_log',
   leaves:'minecraft:spruce_leaves[persistent=true]'}],
  ['江湾 · 落叶林',{...trees,density:.047,height:[4,6],stroke:{path:south,radius:14}}],
  ['湖东 · 白桦林',{...trees,density:.063,stroke:{path:copse,radius:15},
   trunk:'minecraft:birch_log',leaves:'minecraft:birch_leaves[persistent=true]'}],
  ['桥下 · 河谷野花',{kind:'plants',mode:'grass',seed,density:.18,original:['minecraft:grass_block'],
   stroke:{path:[at(-50,-49),at(-23,-56),at(24,-53)],radius:14},
   grass:mix(['grass',12],['poppy'],['dandelion'],['azure_bluet'])}]
 ]
}

export async function crossingSite(){
 let p=fresh('岚江岭 · 山水底图')
 const layers=[]
 for(const [id,[name,spec]] of terrainRequests().entries()){
  const ctx=planningContext({project:p})
  const c=await previewNature(ctx,{area,name,spec})
  assert.ok(c.ready,name+' '+JSON.stringify(c.stats.problems.slice(0,6)))
  assert(c.stats.changed+c.stats.biomes>0,name)
  p=await acceptNature(ctx,structuredClone(c))
  // The fixture is reproducible even though the editor normally uses UUIDs.
  p.objects.at(-1).id='lanjiang-terrain-'+String(id+1).padStart(2,'0')
  const {changed,biomes,cut,filled,skipped}=c.stats
  const {maxDepth,wetColumns,planted}=c.report
  layers.push({name,kind:spec.kind,changed,biomes,cut,filled,skipped,maxDepth,wetColumns,planted})
 }
 const grid=createGrid(p,area)
 p.marks=[[-80,-18,'岚江 · 保留航道'],[48,-18,'云门岭 · 西坡'],[84,-24,'岩脊 · 积雪山巅'],[86,52,'曲玉湖']].map(
  ([x,z,name])=>({x,y:grid.column(x,z).top,z,name}))
 return {site:p,layers}
}

const roadMarks=[
 [-80,67,-18,'岚江桥 · 三十二格航道'],[-8,67,-18,'岚江路 · 下穿净空'],
 [-8,77,-18,'东岸高架 · 上层'],[26,71,20,'栖松弯 · 单向上行'],
 [48,67,-18,'云门隧道 · 西口'],[80,67,-18,'云门隧道 · 灯带与衬砌']
].map(([x,y,z,name])=>({x,y,z,name}))
const brief=({id,mode,reachable,length,roads,issues})=>({id,mode,reachable,length,roads,codes:issues.map(i=>i.code)})

export async function applyCrossing(site){
 const input=serialize(site,view),ctx=planningContext({project:site}),grid=createGrid(site,area)
 const plain=await previewNetwork(ctx,networkSpec(false))
 assert.ok(plain.ready,JSON.stringify(plain.issues))
 const isolated=networkProject(site,plain)
 assert(plain.routes.every(r=>r.reachable))
 const [unlinked]=checkRoutes(isolated,grid,[upward()],plain.graph)
 assert(!unlinked.reachable)
 const c=await previewNetwork(ctx,networkSpec())
 assert.ok(c.ready,JSON.stringify(c.issues))
 assert.deepEqual(c.issues,[])
 const plan=networkProject(site,c)
 assert.equal(serialize(site,view),input)
 const final={...plan,name,marks:[...roadMarks,...site.marks]}
 const r=upward(),reverse={...r,id:'backwards',from:r.to,to:r.from,fromRoad:r.toRoad,toRoad:r.fromRoad}
 const [returnTrip]=checkRoutes(final,grid,[reverse],c.graph)
 assert(!returnTrip.reachable)
 assert(c.routes.every(result=>result.reachable))
 assert.deepEqual(c.routes.at(-1).roads,[highway,ramp,flyover])
 // Independent one-cell shortage. This route cannot reach the upper deck
 // with a rise of ten cells and a one-in-six maximum gradient.
 const short=gradedRoad('short',[point(0,67,0),point(59,77,0)],'L5',
  {maxSlope:1/6,direction:'forward',connector:'ramp'})
 const shortfall=buildGraph([short]).issues.find(issue=>issue.code==='RAMP_SLOPE')
 assert.equal(shortfall?.shortfall,1)
 const {algorithm,cut,fill,piers,works,batches}=c
 const roads=c.roads.map(road=>({
  id:road.id,grade:road.network.grade,layer:road.network.layer,chainage:chainage(road),
  direction:road.network.direction,maxSlope:road.network.maxSlope,spans:road.network.spans,
  structuralVoxels:road.network.works.reduce((n,w)=>n+w.hi-w.lo+1,0)
 }))
 const review={algorithm,cut,fill,piers,works,batches,roads,graph:c.graph,
  before:[...plain.routes,unlinked].map(brief),after:[...c.routes,returnTrip].map(brief),shortfall}
 return {final,review}
}

/** An independent, dense reference to the project after reopening.
 * It uses the ordinary whole-scene renderer, not the compiler's compressed
 * patches or its batch clipping. Cell zero means unmodified host terrain. */
export function crossingReference(p){
 assert.equal(p.world,undefined)
 assert.deepEqual(p.zones,[])
 const volume=width*depth*(area.maxY-area.minY+1)
 const blockIds=new Uint16Array(volume),quartIds=new Uint16Array(volume/64)
 const resolve=stateResolver(p.catalog?.blocks)
 const index=new Map(),names=[null]
 function id(s){
  if(!index.has(s)){
   assert(names.length<=65535)
   index.set(s,names.push(s)-1)
  }
  return index.get(s)
 }
 const blockIndex=(x,y,z)=>((y-area.minY)*depth+z-area.minZ)*width+x-area.minX
 const quartIndex=(x,y,z)=>((y-area.minY>>2)*(depth>>2)+(z-area.minZ>>2))*(width>>2)+(x-area.minX>>2)
 const within=(x,y,z)=>x>=area.minX&&x<=area.maxX&&z>=area.minZ&&z<=area.maxZ&&y>=area.minY&&y<=area.maxY
 design(p.objects,(x,y,z,s)=>{
  if(!within(x,y,z))assert.fail('设计越界 '+[x,y,z])
  blockIds[blockIndex(x,y,z)]=id(resolve(s))
 })
 emitBiomes(p.objects,(x,y,z,s)=>{
  if(!within(x,y,z))assert.fail('群系越界 '+[x,y,z])
  quartIds[quartIndex(x,y,z)]=id(s)
 })
 const flat=Array.from({length:384},(_,i)=>groundBlock(p.ground,i-64))
 return {
  block(x,y,z){return names[blockIds[blockIndex(x,y,z)]]??flat[y+64]},
  biome(x,y,z){return names[quartIds[quartIndex(x,y,z)]]??'minecraft:plains'}
 }
}
export const wholeWorld={...area,minY:-64,maxY:319}

/** Geometry checks independent of the generated work list. */
export function inspectCrossing(site,model){
 const expected=crossingReference(model),original=createGrid(site,area)
 const get=expected.block
 let wet=0,sourceCells=0,bore=0,lights=0,walls=0,overlap=0
 for(let z=-26;z<=-10;z++){
  let width=0
  for(let x=-106;x< -54;x++){
   const c=original.column(x,z)
   if(c.water===null)continue
   width++;wet++
   assert.equal(c.water,63)
   for(let y=c.ground+1;y<=63;y++){
    assert.equal(get(x,y,z),'minecraft:water[level=0]')
    sourceCells++
   }
   for(let y=64;y<=65;y++)assert.equal(get(x,y,z),'minecraft:air')
   assert.equal(get(x,66,z),'minecraft:stone_bricks')
  }
  assert.equal(width,32,'保留水道断面 Z='+z)
 }
 for(let x=48;x<112;x++){
  for(let z=-25;z<=-11;z++){
   assert(original.column(x,z).ground>=74)
   assert.equal(get(x,66,z),'minecraft:stone_bricks')
   for(let y=68;y<=72;y++){assert.equal(get(x,y,z),'minecraft:air');bore++}
   const roof=get(x,73,z)
   assert(['minecraft:stone_bricks','minecraft:polished_andesite','minecraft:sea_lantern'].includes(roof))
   if(roof==='minecraft:sea_lantern')lights++
  }
  for(const z of [-26,-10])for(let y=66;y<=73;y++){
   const s=get(x,y,z)
   if(y===68)assert.equal(s,'minecraft:polished_basalt[axis=y]')
   else assert(['minecraft:stone_bricks','minecraft:polished_andesite'].includes(s))
   walls++
  }
 }
 assert.equal(lights,8)
 for(let z=-25;z<=-11;z++)for(let x=-12;x<=-4;x++){
  for(const y of [67,77])assert.notEqual(get(x,y,z),'minecraft:air')
  assert.equal(get(x,76,z),'minecraft:polished_andesite')
  for(let y=68;y<=75;y++)assert.equal(get(x,y,z),'minecraft:air')
  overlap++
 }
 return {channelWidth:32,wet,sourceCells,waterLost:0,tunnelLength:64,clearanceCells:bore,lights,
  walls,lowerY:67,upperY:77,overlapColumns:overlap}
}

const hash=bytes=>createHash('sha256').update(bytes).digest('hex')
async function save(root,suffix,project){
 const file=join(root,stem+suffix)
 const text=serialize(project,view)
 const bytes=gzipSync(text)
 await writeFile(file,bytes,{flag:'wx'})
 const saved=parseProject(gunzipSync(await readFile(file)).toString('utf8'))
 assert.deepEqual(JSON.parse(serialize(saved,saved.view)),JSON.parse(text))
 return {saved,bytes:bytes.length,sha256:hash(bytes)}
}
async function exportGame(tmp,root,p){
 const plan=await compileWorld({items:p.objects,zones:p.zones,flat:p.ground,name:p.name})
 assert.deepEqual(plan.problems,[])
 const world=await createFlatWorld({parent:tmp,folder:prefix,name:p.name,ground:p.ground,
  patch:plan.patches,spawn:{x:-80,z:-12},spawnRadius:0})
 assert.equal(world.chunks,width*depth/256)
 const files=[[prefix+'/level.dat',await readFile(join(world.path,'level.dat'))]]
 for(const file of (await readdir(join(world.path,'region'))).sort()){
  assert.match(file,/^r\.-?\d+\.-?\d+\.mca$/)
  files.push([prefix+'/region/'+file,await readFile(join(world.path,'region',file))])
 }
 const zip=archive(files),path=join(root,stem+'.zip')
 await writeFile(path,zip,{flag:'wx'})
 const copy=join(tmp,'reopened')
 await unpackTerrainWorld(path,prefix,copy)
 const verified=await verifyTerrainWorld(copy,wholeWorld,crossingReference(p))
 assert.equal(verified.chunks,world.chunks)
 return {prefix,zipBytes:zip.length,sha256:hash(zip),batches:plan.patches.length,chunks:world.chunks,
  regions:world.regions,writes:world.changes,biomeWrites:world.biomeChanges,verified}
}
export async function generateCrossing(folder){
 const root=resolve(folder)
 await mkdir(dirname(root),{recursive:true})
 await mkdir(root)
 const tmp=await temporary()
 try{
  const {site,layers}=await crossingSite()
  const source=await save(root,'-site.mcs',site)
  const {final,review}=await applyCrossing(source.saved)
  const target=await save(root,'.mcs',final)
  const checks=inspectCrossing(source.saved,target.saved)
  const world=await exportGame(tmp.dir,root,target.saved)
  const report={version:'0.8.0',command:'node tools/crossing-example.mjs .qa/new-crossing',
   seed,area,width,depth,site:{bytes:source.bytes,sha256:source.sha256},
   project:{bytes:target.bytes,sha256:target.sha256},layers,review,checks,world}
  await writeFile(join(root,stem+'.json'),JSON.stringify(report,null,2)+'\n',{flag:'wx'})
  return report
 }finally{await tmp.cleanup()}
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 if(process.argv.length!==3)throw Error('用法  node tools/crossing-example.mjs <新目录>')
 const {checks,world}=await generateCrossing(process.argv[2])
 console.log(JSON.stringify({checks,world},null,2))
}
