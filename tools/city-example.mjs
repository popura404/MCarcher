// Regenerate only in a new directory. Everything here is synthetic,
// including the outcrop used to extract the two versions of the recipe.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {mkdir,readFile,writeFile} from 'node:fs/promises'
import {join,resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {gzipSync,gunzipSync} from 'node:zlib'
import {bundle} from '../tests/bundle.mjs'
import {citySite,cityPrompt,planningContext} from '../tests/fixtures/city.mjs'
import {temporary} from '../world/test/fixtures.cjs'
import {createFlatWorld} from '../world/new-world.cjs'
import {scaleSite,reviseScaleSite} from './city-scale-site.mjs'
import {pack} from './urban-example.mjs'
import {unpackTerrainWorld,verifyTerrainWorld} from './nature-example.mjs'

const {serialize,parseProject,initialView,design,emitBiomes,planDistrict,replanDistrict,districtProject,
 groundBlock,stateResolver,compileWorld,hit}=bundle([
 "export {serialize,parseProject,initialView,design,hit} from './src/model'",
 "export {emitBiomes} from './src/terrain/store'",
 "export {planDistrict,replanDistrict} from './src/urban/plan'",
 "export {districtProject} from './src/urban/stage'",
 "export {groundBlock} from './src/eyedropper'",
 "export {stateResolver} from './src/registry'",
 "export {compileWorld} from './src/compile-worker'"
].join('\n'))
const hash=data=>createHash('sha256').update(data).digest('hex')
const prefix=big=>big?'MCarcher-Songsha':'MCarcher-Nanting'
const path=(dir,big,suffix)=>join(dir,'v0.9-'+(big?'scale':'city')+suffix)
const write=(file,bytes)=>writeFile(file,bytes,{flag:'wx'})
const view=big=>({...initialView(),x:0,y:64,z:big?24:18,angle:Math.PI+.22,pitch:.99,zoom:big?1.49:2.38})
const full=a=>({...a,minX:a.minX-32,minZ:a.minZ-32,minY:-64,maxY:319})

async function save(dir,big,suffix,p){
 assert.equal(p.world,undefined)
 const bytes=gzipSync(serialize(p,view(big)))
 const file=path(dir,big,suffix+'.mcs')
 await write(file,bytes)
 const saved=parseProject(gunzipSync(await readFile(file)).toString('utf8'))
 assert.equal(hash(serialize(saved,saved.view)),hash(serialize(parseProject(serialize(p,view(big))),view(big))))
 return {saved,record:{objects:p.objects.length,format:saved.format,bytes:bytes.length,sha256:hash(bytes)}}
}

/** An unbatched, whole-design projection. It shares neither patch palettes
 * nor the chunk writer. Include the two existing approach roads and the
 * full build height, including all unmodified blocks, biome cells and air. */
export function cityReference(p,area){
 const a=full(area),width=a.maxX-a.minX+1,depth=a.maxZ-a.minZ+1
 const volume=width*depth*(area.maxY-area.minY+1)
 const blocks=new Uint16Array(volume),biomes=new Uint16Array(volume/64)
 const index=(x,y,z)=>((y-area.minY)*depth+z-a.minZ)*width+x-a.minX
 const quart=(x,y,z)=>(((y-area.minY)>>2)*(depth>>2)+((z-a.minZ)>>2))*(width>>2)+((x-a.minX)>>2)
 const states=[null],table=new Map(),canonical=stateResolver(p.catalog?.blocks)
 function code(s){
  if(!table.has(s)){
   assert.ok(states.length<65536)
   table.set(s,states.push(s)-1)
  }
  return table.get(s)
 }
 const protectedAt=(x,y,z)=>p.zones.some(b=>hit(b,x,z)&&y>=b.minY&&y<=b.maxY)
 design(p.objects,(x,y,z,s)=>{
  if(!hit(a,x,z)||y<area.minY||y>area.maxY)assert.fail('设计越界 '+[x,y,z])
  if(!protectedAt(x,y,z))blocks[index(x,y,z)]=code(canonical(s))
 })
 emitBiomes(p.objects,(x,y,z,s)=>{
  if(!hit(a,x,z)||y<area.minY||y>area.maxY)assert.fail('群系越界 '+[x,y,z])
  biomes[quart(x,y,z)]=code(s)
 })
 const base=Array.from({length:384},(_,i)=>groundBlock(p.ground,i-64))
 return {
  block:(x,y,z)=>states[blocks[index(x,y,z)]]??base[y+64],
  biome:(x,y,z)=>states[biomes[quart(x,y,z)]]??'minecraft:plains'
 }
}

export async function verifyCityArchive(file,p,area,big){
 assert.equal(p.world,undefined)
 const tmp=await temporary()
 try{
  const folder=join(tmp.dir,'unpacked')
  await unpackTerrainWorld(file,prefix(big),folder)
  const result=await verifyTerrainWorld(folder,full(area),cityReference(p,area))
  assert.equal(result.chunks*98304,result.cells)
  assert.ok(result.river>0&&result.sources>0)
  return result
 }finally{await tmp.cleanup()}
}

export async function buildCityArchive(big,p,{area,connections},now){
 assert.equal(p.world,undefined)
 const report=await compileWorld({flat:p.ground,items:p.objects,zones:p.zones,name:p.name,
  catalog:p.catalog?.blocks,biomeCatalog:p.catalog?.biomes})
 assert.deepEqual(report.problems,[])
 const tmp=await temporary()
 try{
  // Pre-generate the untouched fringe of the rectangular inspection area.
  // Each such chunk gets exactly one unchanged stone block, never a
  // modification under the reserve or an additional overwrite.
  const seen=new Set()
  for(const bytes of report.patches){
   const pack=JSON.parse(gunzipSync(bytes))
   for(const [x,,z] of pack.changes)seen.add([x>>4,z>>4].join(','))
   for(const [x,,z] of pack.biomeChanges??[])seen.add([x>>2,z>>2].join(','))
  }
  const a=full(area),changes=[]
  for(let z=a.minZ>>4;z<=(a.maxZ>>4);z++)for(let x=a.minX>>4;x<=(a.maxX>>4);x++)
   if(!seen.has([x,z].join(',')))changes.push([x*16,0,z*16,0,-1])
  const patch=[...report.patches]
  if(changes.length)patch.push(JSON.stringify({format:'mc-map-patch-1',dimension:'minecraft:overworld',dataVersion:3465,palette:['minecraft:stone'],changes}))
  const spawn={x:connections[0].x,z:connections[0].z-12}
  const folder=prefix(big)
  const world=await createFlatWorld({parent:tmp.dir,name:p.name,folder,ground:p.ground,spawn,spawnRadius:0,now,
   patch,modBlocks:p.catalog?.blocks,modBiomes:p.catalog?.biomes})
  const bytes=await pack(world.path,folder)
  return {bytes,folder,chunks:world.chunks,batches:report.patches.length,fringe:changes.length,
   regions:world.regions,changes:world.changes-changes.length,biomes:world.biomeChanges}
 }finally{await tmp.cleanup()}
}

export async function exportCity(dir,big,p,spec){
 const {bytes,chunks,...summary}=await buildCityArchive(big,p,spec)
 const file=path(dir,big,'.zip')
 await write(file,bytes)
 const verified=await verifyCityArchive(file,p,spec.area,big)
 assert.equal(chunks,verified.chunks)
 return {...summary,bytes:bytes.length,sha256:hash(bytes),verified}
}

function review(c){
 assert.equal(c.ready,true,JSON.stringify(c.issues.filter(i=>i.level==='error').slice(0,4)))
 assert.deepEqual(c.placed,c.spec.counts)
 assert.ok(c.city.routes.every(r=>r.reachable))
 assert.equal(c.access.checked,c.access.passed)
 assert.equal(c.access.passed,Object.values(c.placed).reduce((a,b)=>a+b)+c.spec.keepIds.length)
 const {network,city,spec,survey,placed,construction}=c
 return {spec,algorithm:city.record.algorithm,objects:c.items.length,batches:c.batches.length,
  buildings:placed,access:c.access.passed,roads:network.roads.map(r=>[r.id,r.road.network.grade]),
  routes:city.routes.length,freight:city.routes.filter(r=>r.mode==='freight').length,
  walk:city.routes.filter(r=>r.mode==='walk').length,scores:city.scores,construction,
  before:city.before,survey,layers:city.layers.map(({id,stage,stats})=>({
   id,stage,changed:stats.changed,biomes:stats.biomes,chunks:stats.chunks,batches:stats.batches.length
  }))}
}

export function densityEdit(c,big=false){
 const wh=c.items.find(o=>o.kind==='building'&&o.style==='warehouse')
 const a=c.spec.area
 return {area:{...a,minX:0},lockAreas:[{...a,maxX:-1}],city:{lockIds:[wh.id]},
  uses:['residential'],counts:{residential:big?56:7},gap:big?4:8}
}

export async function makeCity(dir,big=false){
 const name=big?'松沙港 · 山前新区':'南汀机厂 · 沿河新街'
 let t,geology
 if(big){
  const first=await scaleSite(dir)
  const revised=await reviseScaleSite(first.project,dir)
  const v1=citySite(true,first.project)
  const base=await save(dir,true,'-site',v1.project)
  const prior=await planDistrict(planningContext(v1),v1.spec)
  const original=review(prior)
  t=citySite(true,revised.project)
  assert.throws(()=>districtProject(t.project,prior),/修订|变化/)
  geology={initial:base.record,sample:first.sample,profile:first.profile,revised:revised.profile,
   original,staleRejected:true}
 }else t=citySite()
 const source=await save(dir,big,big?'-site-r2':'-site',t.project)
 const ctx=planningContext(t,source.saved)
 const c=await planDistrict(ctx,t.spec)
 const automatic=review(c)
 const finished=await save(dir,big,'',{...districtProject(ctx.project,c),name})
 const edit=densityEdit(c,big)
 const variant=await replanDistrict(ctx,c,edit)
 const sparse=review(variant)
 const changed=await save(dir,big,'-sparse',{...districtProject(ctx.project,variant),name:name+' · 疏居'})
 assert.deepEqual(c.network,variant.network)
 assert.deepEqual(c.items.filter(o=>o.kind==='terrain'&&o.nature.operation!=='plants'),
  variant.items.filter(o=>o.kind==='terrain'&&o.nature.operation!=='plants'))
 console.log(name,'复核通过',automatic.access,sparse.access,'正在打包并独立回读')
 const game=await exportCity(dir,big,finished.saved,t)
 const result={name,...big?{geology}:{prompt:cityPrompt},source:source.record,finished:finished.record,changed:changed.record,
  automatic,edit,sparse,game}
 await write(path(dir,big,'.json'),JSON.stringify(result,null,2)+'\n')
 return result
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 if(!process.argv[2])throw Error('请指定新的样例输出目录')
 const dir=resolve(process.argv[2])
 await mkdir(dir)
 for(const big of process.argv.includes('--city')?[false]:process.argv.includes('--scale')?[true]:[false,true]){
  const data=await makeCity(dir,big)
  console.log(data.name,JSON.stringify(data.game))
 }
}
