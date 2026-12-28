// Build a fresh Anvil outcrop and learn its vertical profile through the
// same read-only extraction and heightfield paths used by the desktop app.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {mkdir,readFile,readdir,writeFile} from 'node:fs/promises'
import {join,resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {bundle} from '../tests/bundle.mjs'
import {planningContext} from '../tests/fixtures/planning.mjs'
import {terrainPNG} from '../tests/fixtures/terrain-sources.mjs'
import {archive,temporary} from '../world/test/fixtures.cjs'
import {openWorld} from '../world/index.cjs'
import {createFlatWorld} from '../world/new-world.cjs'
import {readHeight} from '../world/height.cjs'

const {
 fresh,readGrid,inspectGrid,createGrid,previewNature,acceptNature,parseRecipe,exportRecipe,
 mapRecipe,baseBlocks,loadCatalog,materialResolver
}=bundle('export {fresh} from "./src/model"\n'+
 'export {readGrid,inspectGrid} from "./src/terrain/inspect"\n'+
 'export {createGrid} from "./src/terrain/grid"\n'+
 'export {previewNature,acceptNature} from "./src/terrain/plan"\n'+
 'export {parseRecipe,exportRecipe,mapRecipe} from "./src/terrain/recipes"\n'+
 'export {baseBlocks,loadCatalog} from "./src/registry"\n'+
 'export {materialResolver} from "./src/terrain/properties"')

export const scaleBounds={minX:-320,maxX:319,minZ:-256,maxZ:255,minY:36,maxY:155}
export const sampleBounds={minX:-16,maxX:15,minZ:-16,maxZ:15,minY:58,maxY:67}
export const stoneID='mcarcher_strata:banded_stone'
export const band=axis=>stoneID+'[axis='+axis+']'
export const axes=['y','x','z']
const sha256=bytes=>createHash('sha256').update(bytes).digest('hex')
const file=(dir,key)=>join(dir,'v0.9-'+key)
const write=(dir,key,bytes)=>writeFile(file(dir,key),bytes,{flag:'wx'})

/** A real Forge 1.20.1 registry capture, with only the one add-on entry
 * retained. It is merged with the normal bundled vanilla block registry. */
export async function scaleCatalog(){
 const data=JSON.parse(await readFile(new URL('../forge/src/strata/catalog.json',import.meta.url),'utf8'))
 const entries=loadCatalog(data)
 assert.deepEqual([...entries.keys()],[stoneID])
 const blocks=[...baseBlocks,...entries.values()]
 const lookup=materialResolver(blocks)
 for(const axis of axes){
  const m=lookup(band(axis))
  assert.ok(m.verified&&m.support&&m.paintable&&!m.blockEntity&&!m.gravity&&!m.fluid&&!m.walkThrough)
 }
 return {blocks,names:{[stoneID]:'纹层岩'}}
}

async function pack(folder){
 const prefix='MCarcher-Strata/'
 const entries=[[prefix+'level.dat',await readFile(join(folder,'level.dat'))]]
 for(const f of (await readdir(join(folder,'region'))).sort()){
  assert.match(f,/^r\.-?\d+\.-?\d+\.mca$/)
  entries.push([prefix+'region/'+f,await readFile(join(folder,'region',f))])
 }
 return archive(entries)
}

export async function sampleStrata(dir,catalog){
 const tmp=await temporary()
 try{
  const changes=[]
  for(let z=-16;z<16;z++)for(let x=-16;x<16;x++)for(let i=0;i<axes.length;i++)
   changes.push([x,61-i,z,i,-1])
  const original=await createFlatWorld({parent:tmp.dir,folder:'outcrop',name:'纹层岩 · 地层采样',ground:64,
   spawn:{x:0,z:0},spawnRadius:0,modBlocks:catalog.blocks,
   patch:{format:'mc-map-patch-1',dimension:'minecraft:overworld',dataVersion:3465,palette:axes.map(band),changes}})
  const zip=await pack(original.path)
  const world=await openWorld(original.path)
  let recipe
  try{
   const {name,dimension,dataVersion}=world.info
   const project={...fresh(name),catalog,world:{path:'outcrop',name,dimension,dataVersion}}
   const ctx=planningContext({project,world:world.info,readChunks:(coords,detail)=>world.getChunks(coords,detail)})
   const grid=await readGrid(ctx,sampleBounds,{},0)
   recipe=inspectGrid(grid,{kind:'extract',options:{id:'city-banded',name:'北岭 · 纹层岩',
    depth:7,seed:1997,includeWater:false,extendLast:true}}).recipe
  }finally{await world.close()}
  assert.equal(sha256(await pack(original.path)),sha256(zip),'取样改变了原始世界')
  assert.deepEqual(recipe.layers.map(l=>[l.thickness,l.material]),[
   [1,'minecraft:grass_block[snowy=false]'],[2,'minecraft:dirt'],
   ...axes.map(a=>[1,band(a)]),['base','minecraft:stone']
  ].map(([t,state])=>[t,[{state,weight:1024}]]))
  await write(dir,'strata-source.zip',zip)
  await write(dir,'scale-recipe.json',exportRecipe(recipe,catalog.blocks)+'\n')
  const parsed=parseRecipe(await readFile(file(dir,'scale-recipe.json'),'utf8'),catalog.blocks)
  assert.deepEqual(parsed,recipe)
  return {recipe:parsed,sample:{sha256:sha256(zip),bounds:sampleBounds,chunks:original.chunks,
   columns:1024,states:axes.map(band),modded:changes.length,sourceUnchanged:true}}
 }finally{await tmp.cleanup()}
}

const ease=u=>u<=0?0:u>=1?1:u*u*(3-2*u)
/** Keep the bridge approach centred at x=19 level all the way to the
 * northern boundary. Smooth ramps elsewhere join the surrounding plain. */
export function northHeight(x,z){
 if(z>=-154||Math.abs(x-19)<=20)return 64
 const envelope=ease((z+256)/29)*ease((-154-z)/42)*ease((Math.abs(x-19)-20)/42)*
  ease(Math.min(x+320,319-x)/32)
 const spine=z+210+10*Math.sin(x/46)+3*Math.cos(x/17)
 const ridge=Math.exp(-Math.pow(spine/34,2))
 const relief=16+4*Math.sin(x/20+z/38)+3*Math.cos(x/39)+2*Math.sin((x+z)/17)
 return 64+Math.round(envelope*ridge*relief)
}

async function heightSpec(dir,recipe){
 const heights=new Uint16Array(640*512)
 for(let z=-256,i=0;z<256;z++)for(let x=-320;x<320;x++)heights[i++]=northHeight(x,z)*257
 const png=terrainPNG(640,512,16,heights)
 await write(dir,'scale-heightmap.png',png)
 const image=await readHeight(await readFile(file(dir,'scale-heightmap.png')))
 assert.deepEqual(image.heights,heights)
 return {kind:'heightmap',baseY:58,recipe,field:{...image,x:-320,z:-256,min:0,max:255,invert:false,sampling:'nearest'}}
}

async function applySite(project,spec,replaceId){
 const ctx=planningContext({project})
 const c=await previewNature(ctx,{name:'北岭 · 高程与纹层岩',area:scaleBounds,spec,replaceId})
 assert.ok(c.ready,JSON.stringify(c.stats.problems))
 assert.equal(c.stats.skipped,0)
 assert.equal(c.report.columns,640*512)
 assert.equal(c.report.unknown+c.report.unmatched,0)
 const updated=await acceptNature(ctx,c)
 if(!replaceId)updated.objects[0]={...updated.objects[0],id:'city-banded-ground'}
 return updated
}

/** Verify every sampled column, including the join between the imported
 * rock at Y=58 and the unmodified stone of the superflat base below it. */
export function verifyScaleSite(project,order=axes){
 const grid=createGrid(project,scaleBounds),resolveState=materialResolver(project.catalog.blocks)
 const expected=['minecraft:grass_block[snowy=false]','minecraft:dirt','minecraft:dirt',
  ...order.map(band),'minecraft:stone']
 for(const s of [...expected,'minecraft:bedrock'])assert.equal(resolveState(s).support,true,s)
 const mismatch=(x,y,z,s)=>assert.equal(grid.block(x,y,z),s,'地层不符 '+[x,y,z])
 let peak=64,hills=0,columns=0,modded=0
 for(let z=-256;z<256;z++)for(let x=-320;x<320;x++){
  const h=northHeight(x,z),column=grid.column(x,z)
  if(column.unknown||column.ground!==h||column.top!==h||column.water!==null)
   assert.fail('地表、承重或水位异常 '+[x,h,z])
  peak=Math.max(peak,h)
  if(h>64)hills++
  for(let y=h;y>=57;y--){
   const state=expected[h-y]??'minecraft:stone'
   if(grid.block(x,y,z)!==state)mismatch(x,y,z,state)
   if(state.startsWith('mcarcher_strata:'))modded++
  }
  if(grid.block(x,-64,z)!=='minecraft:bedrock')mismatch(x,-64,z,'minecraft:bedrock')
  columns++
 }
 assert.equal(modded,columns*3)
 return {columns,hills,peak,modded,order:[...order],profileDifferences:0}
}

export async function scaleSite(dir){
 await mkdir(dir,{recursive:true})
 const catalog=await scaleCatalog()
 const {recipe,sample}=await sampleStrata(dir,catalog)
 const spec=await heightSpec(dir,recipe)
 const project=await applySite({...fresh('北岭 · 联合规划场地'),ground:64,catalog},spec)
 return {project,sample,recipe,profile:verifyScaleSite(project)}
}

/** Actual recipe revision: rotate the middle and lower bands by 90°.
 * Recompute from the initial site before placing roads or reserving lots. */
export async function reviseScaleSite(project,dir){
 const layer=project.objects.find(o=>o.id==='city-banded-ground')
 assert.equal(layer?.nature?.operation,'heightmap')
 const spec=layer.nature.parameters
 assert.equal(spec.recipe.revision,1)
 const recipe=mapRecipe(spec.recipe,{[band('x')]:band('z'),[band('z')]:band('x')},project.catalog.blocks)
 const revised=await applySite(project,{...spec,recipe},layer.id)
 assert.equal(revised.objects.find(o=>o.id===layer.id).nature.revision,layer.nature.revision+1)
 if(dir)await write(dir,'scale-recipe-r2.json',exportRecipe(recipe,project.catalog.blocks)+'\n')
 return {project:revised,recipe,profile:verifyScaleSite(revised,['y','z','x'])}
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 if(!process.argv[2])throw Error('请指定新的输出目录')
 const dir=resolve(process.argv[2])
 await mkdir(dir)
 const {project,sample,profile}=await scaleSite(dir)
 const revised=await reviseScaleSite(project,dir)
 console.log(JSON.stringify({sample,profile,revised:revised.profile},null,2))
}
