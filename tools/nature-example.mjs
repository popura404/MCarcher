// Reproduce the two terrain paths from a synthetic Java 1.20.1 save.
// No existing save or project path is accepted as input.
import assert from 'node:assert/strict'
import {mkdir,open,readFile,readdir,writeFile} from 'node:fs/promises'
import {dirname,join,resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {gzipSync,gunzipSync} from 'node:zlib'
import {createHash} from 'node:crypto'
import {bundle} from '../tests/bundle.mjs'
import {planningContext} from '../tests/fixtures/planning.mjs'
import {seed} from '../tests/fixtures/nature.mjs'
import {makeValley,terrainPNG,valleyArea as area,valleyState,surfaceY} from '../tests/fixtures/terrain-sources.mjs'
import {openWorld,blockAt,biomeAt} from '../world/index.cjs'
import {createFlatWorld} from '../world/new-world.cjs'
import {readHeight} from '../world/height.cjs'
import {archive,temporary} from '../world/test/fixtures.cjs'
import {centralDir,readRaw} from '../world/jar.cjs'

const {
 fresh,serialize,parseProject,initialView,createGrid,readGrid,inspectGrid,
 previewNature,natureProject,acceptNature,compareTerrain,parseRecipe,exportRecipe,reviseRecipe,compileWorld
}=bundle(`
 export {fresh,serialize,parseProject,initialView} from './src/model'
 export {createGrid} from './src/terrain/grid'
 export {readGrid,inspectGrid} from './src/terrain/inspect'
 export {previewNature,natureProject,acceptNature} from './src/terrain/plan'
 export {compareTerrain} from './src/terrain/sources'
 export {parseRecipe,exportRecipe,reviseRecipe} from './src/terrain/recipes'
 export {compileWorld} from './src/compile-worker'
`)

const file=(folder,suffix)=>join(folder,'v0.7-'+suffix)
const write=(folder,suffix,data)=>writeFile(file(folder,suffix),data,{flag:'wx'})
const camera={...initialView(),x:0,y:65,z:0,angle:.39,pitch:.69,zoom:10}
const hash=bytes=>createHash('sha256').update(bytes).digest('hex')
const marks=[
 {name:'浅滩与河心 · 1 至 4 格深',x:0,y:63,z:0},
 {name:'花岗岩悬挑',x:21,y:73,z:-17},
 {name:'洞穴剖面',x:-22,y:57,z:16},
 {name:'积雪坡',x:-22,y:68,z:-17},
 {name:'林冠与砖顶',x:0,y:72,z:15}
]

async function saveProject(folder,key,project,name,view=camera){
 const p={...project,name}
 assert.equal(p.world,undefined)
 const text=serialize(p,view)
 const suffix=key+'.mcs'
 await write(folder,suffix,gzipSync(text))
 const bytes=await readFile(file(folder,suffix))
 const saved=parseProject(gunzipSync(bytes).toString('utf8'))
 assert.deepEqual(JSON.parse(serialize(saved,saved.view)),JSON.parse(text))
 return {saved,bytes:bytes.length}
}

async function pack(folder,prefix){
 const files=[[prefix+'/level.dat',await readFile(join(folder,'level.dat'))]]
 for(const filename of (await readdir(join(folder,'region'))).sort()){
  assert.match(filename,/^r\.-?\d+\.-?\d+\.mca$/)
  files.push([prefix+'/region/'+filename,await readFile(join(folder,'region',filename))])
 }
 return archive(files)
}

/** Reopen the ZIP, not the directory that produced it. Only the two types
 * of Anvil entries authored by this tool may enter the disposable folder. */
export async function unpackTerrainWorld(path,prefix,destination){
 await mkdir(destination)
 await mkdir(join(destination,'region'))
 const fd=await open(path)
 try{
  const {selected,at}=await centralDir(fd,(await fd.stat()).size,()=>true)
  let total=0
  for(const entry of selected){
   assert.ok(entry.name.startsWith(prefix+'/'))
   const name=entry.name.slice(prefix.length+1)
   assert.match(name,/^(?:level\.dat|region\/r\.-?\d+\.-?\d+\.mca)$/)
   assert.ok((total+=entry.len)<=256*1024*1024)
   await writeFile(join(destination,name),await readRaw(fd,entry,at),{flag:'wx'})
  }
 }finally{await fd.close()}
}

export function valleyReference(){
 return {
  block:(x,y,z)=>valleyState(x,y,z),
  biome:(x,y,z)=>(y>>2)===15&&surfaceY(x&~3,z&~3)<63?'minecraft:river':'minecraft:plains'
 }
}

/** Compare the entire selected volume, including both kinds of air, dry
 * cells below water level and untouched biomes. Report the first mismatch
 * with both states rather than trusting the exporter's counts. */
export async function verifyTerrainWorld(folder,b,expected){
 const world=await openWorld(folder,'minecraft:overworld',{cacheMiB:8})
 let chunks=0,cells=0,air=0,caveAir=0,sources=0,quarts=0,river=0
 try{
  assert.equal(world.info.dataVersion,3465)
  for(let cz=b.maxZ>>4;cz>=(b.minZ>>4);cz--)for(let cx=b.maxX>>4;cx>=(b.minX>>4);cx--){
   const c=await world.getChunk(cx,cz,true)
   assert.ok(c&&!c.partial,'区块缺失 '+[cx,cz])
   chunks++
   for(let z=Math.max(cz*16,b.minZ);z<=Math.min(cz*16+15,b.maxZ);z++)
    for(let x=Math.max(cx*16,b.minX);x<=Math.min(cx*16+15,b.maxX);x++)
     for(let y=b.minY;y<=b.maxY;y++){
      const state=blockAt(c,x,y,z),wanted=expected.block(x,y,z)
      if(wanted!==state)assert.equal(state,wanted,'方块不符 '+[x,y,z]+'，预期 '+wanted+'，实际 '+state)
      if(state==='minecraft:air')air++
      if(state==='minecraft:cave_air')caveAir++
      if(state==='minecraft:water[level=0]')sources++
      cells++
      if(!(x%4||y%4||z%4)){
       const id=biomeAt(c,x,y,z),target=expected.biome(x,y,z)
       if(id!==target)assert.equal(id,target,'群系不符 '+[x,y,z]+'，预期 '+target+'，实际 '+id)
       if(id==='minecraft:river')river++
       quarts++
      }
     }
  }
  const {x,y,z}=world.info.spawn,c=await world.getChunk(x>>4,z>>4,true)
  assert.ok(c&&!c.partial)
  assert.equal(blockAt(c,x,y,z),'minecraft:air')
  assert.equal(blockAt(c,x,y+1,z),'minecraft:air')
  assert.doesNotMatch(blockAt(c,x,y-1,z),/air|water|lava/)
  return {dataVersion:world.info.dataVersion,spawn:world.info.spawn,chunks,cells,air,caveAir,
   sources,quarts,river,blockDifferences:0,biomeDifferences:0}
 }finally{await world.close()}
}

async function verifyArchive(tmp,root,key,prefix,source,b,expected){
 const suffix=key+'.zip',zip=await pack(source,prefix)
 await write(root,suffix,zip)
 const readback=join(tmp,'readback-'+key)
 await unpackTerrainWorld(file(root,suffix),prefix,readback)
 return {prefix,zipBytes:zip.length,verified:await verifyTerrainWorld(readback,b,expected)}
}

/** Compile what was actually re-opened. Pass the batch list straight to
 * createFlatWorld so the archive exercises the shipping compiler. */
export async function exportTerrainExample(tmp,root,key,prefix,p,b,spawn={x:0,z:16}){
 assert.equal(p.world,undefined)
 const plan=await compileWorld({flat:p.ground,name:p.name,zones:p.zones,items:p.objects.filter(o=>!o.hidden),
  catalog:p.catalog?.blocks,biomeCatalog:p.catalog?.biomes})
 assert.deepEqual(plan.problems,[])
 const result=await createFlatWorld({parent:tmp,folder:prefix,name:p.name,ground:p.ground,
  patch:plan.patches,spawn,spawnRadius:0,modBlocks:p.catalog?.blocks,modBiomes:p.catalog?.biomes})
 return {batches:plan.patches.length,chunks:result.chunks,regions:result.regions,
  writes:result.changes,biomeWrites:result.biomeChanges,
  ...await verifyArchive(tmp,root,key,prefix,result.path,b,createGrid(p,b))}
}

function compare(source,output,full){
 const {flags,delta,...result}=compareTerrain(source,output,area,undefined,full)
 assert.equal(result.unknown,0)
 assert.equal(result.elevation,0)
 if(!full)assert.equal(result.material,0)
 const maxError=delta.reduce((v,d)=>Math.max(v,Math.abs(d)),0)
 if(!full){delete result.changed;delete result.cells}
 return {...result,maxError,columns:flags.length}
}

async function checkedCandidate(ctx,request,world){
 const original=serialize(ctx.project,camera)
 const c=await previewNature(ctx,request)
 assert.ok(c.ready,JSON.stringify(c.stats.problems))
 assert.equal(c.stats.skipped,0)
 const preview=natureProject(ctx.project,c)
 if(world)await world.invalidate()
 const final=await acceptNature(ctx,structuredClone(c))
 assert.equal(serialize(ctx.project,camera),original)
 assert.deepEqual(final,preview)
 return {project:final,stats:c.stats,evidenceChunks:c.evidence.length}
}

// A second extraction at a quart-aligned integer offset exercises the
// actual placement path. Keep the originals independent for the precision
// checks, since moving the image also moves global random samples.
async function sideBySide(ctx,world,spec){
 const shift=x=>({...area,minX:area.minX+x,maxX:area.maxX+x})
 const left=await checkedCandidate(ctx,{name:'左 · 逐格复制',independent:true,area:shift(-40),
  spec:{kind:'snapshot',bounds:area,copyBiomes:true,lossless:true,offset:{x:-40,y:0,z:0}}},world)
 const right=await checkedCandidate(planningContext({project:left.project}),{
  name:'右 · 按高程重建',area:shift(40),spec:{...spec,field:{...spec.field,x:area.minX+40}}})
 const project={...right.project,marks:[
  {name:'左 · 原貌',x:-40,y:64,z:0},{name:'右 · 规则重建',x:40,y:64,z:0},
  {name:'左 · 洞穴',x:-62,y:57,z:16},{name:'右 · 对应地下位置',x:18,y:57,z:16}
 ]}
 const bounds={...area,minX:shift(-40).minX,maxX:shift(40).maxX}
 return {project,bounds}
}

/** Learn one profile per elevation band from real columns. The surface
 * image supplies no water or caves. Add a separately sampled source-water
 * layer and use a discrete wet mask to delimit the connected valley. */
export async function extractValleyInputs(grid,root){
 const {map}=inspectGrid(grid,{kind:'map'})
 const {width,depth,heights,water}=map
 const h16=terrainPNG(width,depth,16,Uint16Array.from(heights,y=>y*257))
 const h8=terrainPNG(width,depth,8,heights)
 const wet=terrainPNG(width,depth,8,Uint8Array.from(water,d=>d?255:0))
 await write(root,'heightmap.png',h16)
 await write(root,'heightmap-8.png',h8)
 await write(root,'wet.png',wet)
 const {recipe:sample}=inspectGrid(grid,{kind:'extract',options:{
  id:'valley-strata',name:'河谷 · 表土与三层岩石',depth:11,seed,bins:{elevation:[63,71]},includeWater:false,extendLast:true
 }})
 assert.ok(sample.layers.length>=4)
 const source=grid.block(0,63,0)
 assert.equal(source,'minecraft:water[level=0]')
 const recipe=reviseRecipe(sample,{layers:[
  {id:'water',role:'water',thickness:'base',material:[{state:source,weight:1}]},...sample.layers
 ]})
 assert.equal(recipe.layers.filter(l=>l.role==='water').length,1)
 await write(root,'recipe.json',exportRecipe(recipe)+'\n')
 const read=async suffix=>readHeight(await readFile(file(root,suffix)))
 const image=await read('heightmap.png')
 assert.deepEqual(image,await read('heightmap-8.png'))
 const exchanged=parseRecipe(await readFile(file(root,'recipe.json'),'utf8'))
 assert.deepEqual(exchanged,recipe)
 return {kind:'heightmap',baseY:area.minY,waterY:63,recipe:exchanged,
  field:{...image,x:area.minX,z:area.minZ,min:0,max:255,invert:false,sampling:'nearest'},
  wet:{...await read('wet.png'),sampling:'nearest'}}
}

export async function generateNatureExamples(folder){
 const root=resolve(folder)
 await mkdir(dirname(root),{recursive:true})
 await mkdir(root)
 const tmp=await temporary()
 try{
  const source=await makeValley(tmp.dir)
  const before=hash(await pack(source.path,'MCarcher-Valley'))
  const original=await verifyArchive(tmp.dir,root,'source','MCarcher-Valley',source.path,area,valleyReference())
  const p=fresh('河谷 · 空白场地')
  p.marks=[{name:'西北角 · 取样起点',x:-32,y:64,z:-24},{name:'东南角 · 取样终点',x:31,y:64,z:23}]
  const site=await saveProject(root,'site',p,p.name)
  const world=await openWorld(source.path)
  let grid,snapshot,spec,pair
  try{
   const {name,dimension,dataVersion}=world.info
   const project={...fresh(name),world:{path:'valley',name,dimension,dataVersion}}
   const ctx=planningContext({project,world:world.info,readChunks:(coords,detail)=>world.getChunks(coords,detail)})
   grid=await readGrid(ctx,area)
   spec=await extractValleyInputs(grid,root)
   snapshot=await checkedCandidate(ctx,{area,name:'河谷 · 原貌与地下剖面',independent:true,
    spec:{kind:'snapshot',bounds:area,copyBiomes:true,lossless:true}},world)
   pair=await sideBySide(ctx,world,spec)
  }finally{await world.close()}
  assert.equal(hash(await pack(source.path,'MCarcher-Valley')),before,'读取改变了源存档')
  const snapshotFile=await saveProject(root,'snapshot',{...snapshot.project,marks},'河谷 · 存档三维原貌')
  const heightmap=await checkedCandidate(planningContext({project:site.saved}),{area,spec,name:'取样配方与湿区'})
  const imageFile=await saveProject(root,'heightmap',{...heightmap.project,
   marks:[marks[0],{...marks[1],name:'花岗岩高地'}]},'河谷 · 高度图重建')
  const pairFile=await saveProject(root,'comparison',pair.project,'河谷 · 原貌与规则重建',
   {...camera,angle:.12,pitch:.85,zoom:5.2})
  const copy=createGrid(snapshotFile.saved,area),rebuilt=createGrid(imageFile.saved,area)
  const fidelity=compare(grid,copy,true)
  assert.equal(fidelity.changed,0)
  const surface=compare(grid,rebuilt,false)
  const volume=compare(grid,rebuilt,true)
  let missingBiomes=0,wrongWater=0
  for(let z=area.minZ;z<=area.maxZ;z++)for(let x=area.minX;x<=area.maxX;x++){
   const g=grid.column(x,z),r=rebuilt.column(x,z)
   if(g.water!==r.water||g.depth!==r.depth)wrongWater++
   if(x%4||z%4)continue
   for(let y=area.minY;y<=area.maxY;y+=4){
    assert.equal(grid.biome(x,y,z),copy.biome(x,y,z),'独立原貌群系 '+[x,y,z])
    if(grid.biome(x,y,z)!==rebuilt.biome(x,y,z))missingBiomes++
   }
  }
  assert.equal(wrongWater,0)
  const rebuiltZip=await exportTerrainExample(tmp.dir,root,'heightmap','MCarcher-Heightmap',imageFile.saved,area)
  const snapshotZip=await exportTerrainExample(tmp.dir,root,'snapshot','MCarcher-Snapshot',snapshotFile.saved,area)
  const pairZip=await exportTerrainExample(tmp.dir,root,'comparison','MCarcher-Comparison',pairFile.saved,pair.bounds)
  assert.deepEqual(snapshotZip.verified,original.verified)
  const report={
   version:'0.7.0',command:'node tools/nature-example.mjs .qa/new-valley',algorithm:1,seed,area,
   source:{...original,unchanged:true},siteBytes:site.bytes,
   comparison:{projectBytes:pairFile.bytes,area:pair.bounds,leftOffset:-40,rightOffset:40,world:pairZip},
   snapshot:{projectBytes:snapshotFile.bytes,evidenceChunks:snapshot.evidenceChunks,
    stats:snapshot.stats,comparison:fidelity,world:snapshotZip},
   heightmap:{projectBytes:imageFile.bytes,
    input:{bits:[8,16],min:0,max:255,wetMaskBits:8,waterY:spec.waterY,baseY:spec.baseY},
    recipe:{id:spec.recipe.id,revision:spec.recipe.revision,layers:spec.recipe.layers.length,
     dependencies:spec.recipe.dependencies},
    stats:heightmap.stats,surface,wrongWater,volume,missingBiomes,world:rebuiltZip,
    note:'高度图只提供裸地高程。水体由独立遮罩与水位决定，地下按样本分层生成。洞穴、悬挑、树木、屋顶、积雪与群系未由灰度图还原。volume 统计相对来源的差异，world.verified 统计导出相对工程的差异。'}
  }
  await write(root,'nature.json',JSON.stringify(report,null,2)+'\n')
  return report
 }finally{await tmp.cleanup()}
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 if(process.argv.length!==3)throw Error('用法  node tools/nature-example.mjs <新目录>')
 const report=await generateNatureExamples(process.argv[2])
 console.log(JSON.stringify(report,null,2))
}
