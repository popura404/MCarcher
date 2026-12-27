// Synthetic landform demo. Only a new output directory is accepted.
import assert from 'node:assert/strict'
import {mkdir,readFile,writeFile} from 'node:fs/promises'
import {dirname,join,resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {gzipSync,gunzipSync} from 'node:zlib'
import {bundle} from '../tests/bundle.mjs'
import {planningContext} from '../tests/fixtures/planning.mjs'
import {at,box,seed} from '../tests/fixtures/nature.mjs'
import {terrainPNG} from '../tests/fixtures/terrain-sources.mjs'
import {temporary} from '../world/test/fixtures.cjs'
import {readHeight} from '../world/height.cjs'
import {exportTerrainExample} from './nature-example.mjs'

const {fresh,serialize,initialView,parseProject,previewNature,acceptNature,createGrid,
 noise,defaultRecipe,reviseRecipe,exportRecipe,parseRecipe}=bundle(`
 export {fresh,serialize,initialView,parseProject} from './src/model'
 export {previewNature,acceptNature} from './src/terrain/plan'
 export {createGrid} from './src/terrain/grid'
 export {noise} from './src/terrain/conditions'
 export {defaultRecipe,reviseRecipe,exportRecipe,parseRecipe} from './src/terrain/recipes'
`)
export const mixedArea=box(-96,95,-80,79,52,111)
const width=192,depth=160
const mix=(...pairs)=>pairs.map(([name,weight=1])=>({state:'minecraft:'+name,weight}))
const stations=[[-104,7,14],[-79,8,15],[-52,-8,18],[-32,-5,14],[-12,14,16],
 [10,12,19],[30,-7,13],[52,-11,17],[75,4,20],[104,6,22]]
const lakeRim=[[25,49],[31,38],[45,36],[52,40],[60,39],[69,48],[66,57],[56,62],[45,58],[31,59]]

function height(x,z){
 const n=(id,scale)=>noise(seed,id,x,z,scale)-.5
 const peak=(a,b,sx,sz)=>Math.exp(-(((x-a)/sx)**2+((z-b)/sz)**2))
 const valley=stations.findIndex(([u])=>u>=x)
 const [a,b]=stations[valley-1],[c,d]=stations[valley]
 const channel=b+(d-b)*(x-a)/(c-a)
 const bank=Math.max(0,Math.min(1,(Math.abs(z-channel)-10)/16))
 const north=25*peak(-61,-53,25,18)+17*peak(-28,-62,20,12)+27*peak(-2,-47,17,22)+
  25*peak(34,-60,25,14)+15*peak(73,-40,18,19)
 const south=14*peak(-67,39,23,15)+17*peak(-31,60,23,13)+11*peak(4,51,13,18)+10*peak(76,39,12,16)
 const rugged=(1+.46*n('ridge',12)+.16*n('crag',4))*(north+south)
 const relief=rugged+1.5+4*n('rolling',22)+2*n('soil',8)
 const lake=Math.max(0,Math.min(1,(Math.hypot((x-47)/23,(z-49)/14)-1)/.8))
 return 64+Math.max(0,Math.min(34,Math.round(bank*lake*relief)))
}

function alpineRecipe(){
 const base=defaultRecipe()
 const layers=structuredClone(base.layers)
 const skin=layers.find(l=>l.role==='surface')
 skin.rules.push({id:'ridge-snow',priority:16,when:{elevation:[86,319],slope:[0,43]},
   material:mix(['snow_block',6],['calcite',1])},
  {id:'weathered-crest',priority:15,when:{elevation:[81,319],slope:[25,90]},
   material:mix(['stone',4],['andesite',2],['diorite'])})
 return reviseRecipe(base,{name:'云脊河湾 · 积雪山顶与砾岸',layers})
}

/** The public PNG and JSON are sufficient to regenerate the first layer.
 * Subsequent operations are ordinary author-editable tool requests. */
export function mixedRequests(image,recipe){
 const area=mixedArea
 const both={material:mix(['sand',8],['gravel']),thickness:2,width:5,
  shallows:mix(['gravel',2],['clay',3]),shallowDepth:1}
 const forest={kind:'plants',mode:'tree',spacing:5,density:.045,height:[4,7],crown:2,slope:[0,34]}
 return [
  ['山体 · 灰度高程与风化地层',{kind:'heightmap',recipe,baseY:area.minY,
   field:{...image,min:0,max:255,x:area.minX,z:area.minZ,sampling:'nearest',invert:false}}],
  ['群系 · 山地林带',{kind:'biome',mode:'surface',id:'minecraft:forest',
   stroke:{path:[at(-82,-50),at(-24,-43),at(20,-57),at(77,-48)],radius:22}}],
  ['群系 · 南坡草甸',{kind:'biome',mode:'surface',id:'minecraft:meadow',
   stroke:{path:[at(-78,48),at(-32,44),at(2,46)],radius:23}}],
  ['西溪 · 变宽河道、内弯沙岸与外弯砾滩',{kind:'river',seed,level:63,recipe,
   points:stations.map(([x,z,width])=>({x,z,width,depth:4,bankSlope:.7})),
   outlets:[{edge:'west',min:-3,max:17},{edge:'east',min:-8,max:20}],
   shore:{...both,inner:mix(['sand',12],['clay']),outer:mix(['gravel',3],['andesite'])},
   biome:'minecraft:river'}],
  ['月湾 · 封闭湖泊与缓岸',{kind:'lake',seed,level:63,depth:5,bankSlope:.6,
   boundary:lakeRim.map(([x,z])=>at(x,z)),origin:at(48,47),shore:both,
   bed:mix(['clay',4],['gravel']),biome:'minecraft:river'}],
  ['观景步道 · 混合表层笔刷',{kind:'brush',mode:'paint',radius:1.6,hardness:.75,seed,
   path:[at(-43,44),at(-27,39),at(-12,43),at(1,38),at(9,37),at(21,43),at(29,35),at(40,29)],
   material:mix(['coarse_dirt',5],['gravel',2],['rooted_dirt'])}],
  ['北坡 · 云杉林',{...forest,seed,elevation:[67,81],density:.085,
   trunk:'minecraft:spruce_log',leaves:'minecraft:spruce_leaves[persistent=true]',height:[5,8],
   stroke:{path:[at(-81,-37),at(-28,-52),at(35,-50),at(80,-41)],radius:29}}],
  ['谷地 · 橡树林',{...forest,seed:seed+1,elevation:[65,73],density:.025}],
  ['南坡 · 白桦林',{...forest,seed:seed+2,elevation:[68,80],height:[5,7],
   trunk:'minecraft:birch_log',leaves:'minecraft:birch_leaves[persistent=true]',
   stroke:{path:[at(-75,37),at(-40,63),at(3,53)],radius:19}}],
  ['岸边 · 低矮灌木',{kind:'plants',mode:'shrub',seed:seed+3,density:.01,crown:1,spacing:4,
   elevation:[64,67],original:['minecraft:grass_block']}],
  ['草甸 · 草丛与野花',{kind:'plants',mode:'grass',seed:seed+4,density:.09,elevation:[64,75],
   original:['minecraft:grass_block'],grass:mix(['grass',13],['poppy'],['dandelion'],['azure_bluet'])}]
 ]
}

export async function generateMixedExample(folder){
 const root=resolve(folder),area=mixedArea
 await mkdir(dirname(root),{recursive:true})
 await mkdir(root)
 const tmp=await temporary()
 const filename=suffix=>join(root,'v0.7-mixed'+suffix)
 const write=(suffix,data)=>writeFile(filename(suffix),data,{flag:'wx'})
 const heights=new Uint16Array(width*depth)
 for(let i=0;i<heights.length;i++)heights[i]=height(area.minX+i%width,area.minZ+Math.floor(i/width))*257
 try{
  await write('.png',terrainPNG(width,depth,16,heights))
  await write('-recipe.json',exportRecipe(alpineRecipe())+'\n')
  const image=readHeight(await readFile(filename('.png')))
  const recipe=parseRecipe(await readFile(filename('-recipe.json'),'utf8'))
  const layers=[]
  let p=fresh('云脊河湾 · 自然地貌')
  for(const [name,spec] of mixedRequests(image,recipe)){
   const start=performance.now()
   const ctx=planningContext({project:p})
   const c=await previewNature(ctx,{area,name,spec})
   assert.ok(c.ready,name+' '+JSON.stringify(c.stats.problems))
   assert.ok(c.stats.changed+c.stats.biomes>0)
   p=await acceptNature(ctx,structuredClone(c))
   const {changed,biomes,skipped,filled,cut,replaced,chunks}=c.stats
   const {shoreline,wetColumns,maxDepth,planted}=c.report
   layers.push({name,kind:spec.kind,ms:Math.round(performance.now()-start),
    changed,biomes,skipped,filled,cut,replaced,chunks,shoreline,wetColumns,maxDepth,planted})
  }
  const grid=createGrid(p,area)
  p.marks=[[-61,-53,'主峰 · 雪岩交界'],[0,14,'中游 · 四格水深'],[48,47,'月湾 · 林间湖'],
   [-35,-38,'北坡 · 云杉林'],[8,37,'山径 · 河谷远眺']].map(([x,z,name])=>({
    x,y:grid.column(x,z).top,z,name
   }))
  const camera={...initialView(),x:0,y:70,z:0,angle:.23,pitch:.8,zoom:4.15}
  const bytes=gzipSync(serialize(p,camera))
  await write('.mcs',bytes)
  const saved=parseProject(gunzipSync(await readFile(filename('.mcs'))).toString('utf8'))
  assert.deepEqual(JSON.parse(serialize(saved,saved.view)),JSON.parse(serialize(p,camera)))
  assert.equal(saved.world,undefined)
  const output=createGrid(saved,area)
  let wet=0,min=Infinity,max=-Infinity,sources=0,spawn
  for(let i=0;i<heights.length;i++){
   const x=area.minX+i%width,z=area.minZ+Math.floor(i/width)
   const c=output.column(x,z)
   assert.ok(!c.unknown&&c.ground!==null,[x,z].join())
   min=Math.min(min,c.ground);max=Math.max(max,c.ground)
   if(c.water!==null){assert.equal(c.water,63);wet++;sources+=c.depth}
   if(!spawn&&z===37&&Math.abs(x-9)<4&&c.top===c.ground&&output.rule(x,c.ground,z)==='brush-paint')spawn={x,z}
  }
  assert.ok(spawn)
  const start=performance.now()
  const world=await exportTerrainExample(tmp.dir,root,'mixed','MCarcher-Riverbend',saved,area,spawn)
  assert.equal(world.verified.sources,sources)
  const report={version:'0.7.0',command:'node tools/mixed-example.mjs .qa/new-mixed',seed,area,width,depth,
   projectBytes:bytes.length,min,max,wet,sources,layers,exportAndVerifyMs:Math.round(performance.now()-start),world}
  await write('.json',JSON.stringify(report,null,2)+'\n')
  return report
 }finally{await tmp.cleanup()}
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 if(process.argv.length!==3)throw Error('用法  node tools/mixed-example.mjs <新目录>')
 console.log(JSON.stringify(await generateMixedExample(process.argv[2]),null,2))
}
