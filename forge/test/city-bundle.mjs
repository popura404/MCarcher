// Exercise a complete C1 renovation plus the independently sampled C7
// north ridge. The ridge is shifted 64 blocks north of its original origin
// to leave a gap beyond C1's external road. Both use the shipping compiler.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import {gunzipSync} from 'node:zlib'
import {bundle} from '../../tests/bundle.mjs'
import {planningContext} from '../../tests/fixtures/planning.mjs'
import {band,northHeight,scaleCatalog} from '../../tools/city-scale-site.mjs'
import {publishBundle} from '../../world/patch-bundle.cjs'
import {createFlatWorld} from '../../world/new-world.cjs'
import {openWorld} from '../../world/index.cjs'
import {coordinates,extractExample,writeExpectations} from './export-audit.mjs'
import {root} from './forge-runtime.mjs'

const {
 parseProject,fresh,compileBundle,compileWorld,previewNature,acceptNature,baseBiomes
}=bundle('export {fresh,parseProject} from "./src/model"\n'+
 'export {compileBundle} from "./src/patch-bundle"\n'+
 'export {compileWorld} from "./src/compile-worker"\n'+
 'export {previewNature,acceptNature} from "./src/terrain/plan"\n'+
 'export {baseBiomes} from "./src/registry"')

const visible=project=>project.objects.filter(o=>!o.hidden)
const sha256=bytes=>createHash('sha256').update(bytes).digest('hex')
const ridgeBounds={minX:-320,maxX:319,minZ:-320,maxZ:-219,minY:36,maxY:155}

async function loadProject(name,hashes){
 const data=await fs.readFile(path.join(root,'../docs/examples',name))
 hashes[name]=sha256(data)
 const p=parseProject(gunzipSync(data).toString('utf8'))
 assert.equal(p.world,undefined,'the fixture must be independent of any user save')
 assert.equal(p.ground,64)
 return p
}

async function ridge(catalog,scale){
 const layer=scale.objects.find(o=>o.id==='city-banded-ground')
 const source=layer?.nature?.parameters
 assert.equal(source?.kind,'heightmap')
 assert.equal(source.recipe.revision,2)
 const ctx=planningContext({project:{...fresh(),catalog}})
 const candidate=await previewNature(ctx,{name:'北岭地质样带',area:ridgeBounds,
  spec:{...source,field:{...source.field,z:ridgeBounds.minZ}}})
 assert.ok(candidate.ready,JSON.stringify(candidate.stats.problems))
 assert.equal(candidate.report.columns,640*102)
 const sample=await acceptNature(ctx,candidate)
 return {...sample.objects[0],id:'linked-north-ridge'}
}

// Keep every original road and the old factory. Prime all other needed
// chunks with their existing stone, so no terrain generation is needed
// during linked checks. No bootstrap row enters a construction packet.
async function originalSite(parent,site,reference,catalog){
 const w=await openWorld(reference)
 let coords,spawn,name
 try{
  coords=await coordinates(w)
  spawn=w.info.spawn
  name=w.info.name
 }finally{await w.close()}
 const start=await compileWorld({flat:64,name,zones:site.zones,items:visible(site),
  catalog:catalog.blocks,biomeCatalog:catalog.biomes})
 assert.deepEqual(start.problems,[])
 const existing=new Set()
 for(const bytes of start.patches){
  const data=JSON.parse(gunzipSync(bytes))
  for(const [x,,z] of data.changes)existing.add([x>>4,z>>4].join(','))
  for(const [x,,z] of data.biomeChanges??[])existing.add([x>>2,z>>2].join(','))
 }
 const changes=[]
 function prime(cx,cz){
  const id=[cx,cz].join(',')
  if(!existing.has(id))changes.push([cx*16,0,cz*16,0,-1])
  existing.add(id)
 }
 for(const [cx,cz] of coords){
  assert.ok((cz*16)>ridgeBounds.maxZ,'C1 must not overlap the geology sample')
  prime(cx,cz)
 }
 for(let cx=ridgeBounds.minX>>4;cx<=ridgeBounds.maxX>>4;cx++)
  for(let cz=ridgeBounds.minZ>>4;cz<=ridgeBounds.maxZ>>4;cz++)prime(cx,cz)
 const init=JSON.stringify({format:'mc-map-patch-1',dataVersion:3465,dimension:'minecraft:overworld',
  palette:['minecraft:stone'],changes})
 const info=await createFlatWorld({parent,folder:'original',name,ground:64,patch:[...start.patches,init],
  spawn,spawnRadius:0,modBlocks:catalog.blocks,modBiomes:catalog.biomes})
 assert.deepEqual(info.spawn,spawn,'the same spawn must be safe before and after construction')
 return info
}

// Verify the rotated three-state profile independently for every column.
// This check uses the original height function, not the compiler's output.
function verifyRidge(packets){
 const order=['y','z','x'].map(band)
 const count=640*102
 const masks=new Uint8Array(count)
 let terrain=0,city=0
 for(const p of Object.values(packets)){
  for(const [x,y,z,next,old] of p.changes){
   assert.ok(old>=0,'linked block needs an expected state')
   if(z>ridgeBounds.maxZ){city++;continue}
   const i=(z-ridgeBounds.minZ)*640+x-ridgeBounds.minX
   assert.ok(i>=0&&i<count)
   terrain++
   const h=northHeight(x,z+64),depth=h-y
   const state=p.palette[next]
   if(depth>=3&&depth<=5){
    assert.equal(state,order[depth-3])
    masks[i]|=1<<(depth-3)
   }else assert.ok(!state.startsWith('mcarcher_strata:'))
  }
  for(const [,,z,,old] of p.biomeChanges??[])assert.ok(old>=0&&z*4>ridgeBounds.maxZ)
 }
 assert.ok(masks.every(m=>m===7),'missing banded stone in the linked ridge')
 assert.ok(city>0&&terrain>500000)
 return {bounds:ridgeBounds,columns:count,modded:count*3,order,terrainBlocks:terrain,cityBlocks:city}
}

export async function createCityBundle(parent,original,config,referenceArchive){
 const hashes={}
 const site=await loadProject('v0.9-city-site.mcs',hashes)
 const city=await loadProject('v0.9-city.mcs',hashes)
 const scale=await loadProject('v0.9-scale.mcs',hashes)
 const buildings=p=>visible(p).filter(o=>o.kind==='building').length
 assert.equal(buildings(site),1)
 assert.equal(buildings(city),33)
 assert.equal(buildings(scale),128)
 const reference=path.join(parent,'city')
 await extractExample(referenceArchive,reference)
 const expected=await writeExpectations(reference,path.join(parent,'game','city-expected.bin'))
 const catalog={...await scaleCatalog(),biomes:baseBiomes}
 const info=await originalSite(parent,site,reference,catalog)
 assert.equal(info.path,original)
 const items=[...visible(city),await ridge(catalog,scale)]
 const w=await openWorld(original)
 let preview
 try{
  const query={world:w.info,items,old:[],zones:city.zones,op:'patch',name:city.name,
   catalog:catalog.blocks,biomeCatalog:catalog.biomes}
  preview=await compileBundle(query,coords=>w.getChunks(coords,true))
 }finally{await w.close()}
 assert.ok(preview.parts.length>=2)
 assert.ok(preview.count>500000&&preview.biomeCount>0)
 const dir=await publishBundle(path.join(parent,'export'),preview)
 const guide=await fs.readFile(path.join(dir,'施工与回退顺序.txt'),'utf8')
 assert.equal(guide.replace(/^\uFEFF/,''),preview.instructions)
 const packets={},sizes={}
 for(const part of preview.parts){
  assert.ok(part.count<=500000)
  const name=path.basename(part.name,'.json')
  const raw=await fs.readFile(path.join(dir,part.name))
  assert.equal(raw.toString('utf8'),part.text)
  const packet=JSON.parse(raw)
  packets[name]=packet
  sizes[name]={count:part.count,biomeCount:part.biomeCount,chunks:part.chunks,sha256:sha256(raw)}
  await fs.writeFile(path.join(config,part.name),raw,{flag:'wx'})
 }
 assert.ok(Object.values(packets).some(p=>p.changes.length&&p.biomeChanges?.length),'no mixed package')
 const geology=verifyRidge(packets)
 return {linked:{history:preview.history,packets,catalog},input:{
  name:info.name,ground:64,bundle:sizes,city:{...expected,hashes,geology,
   buildings:buildings(city),
   changes:preview.count,biomeChanges:preview.biomeCount}
 }}
}
