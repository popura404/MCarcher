// Independent, read-only inspection of the published city archives. All
// Anvil access is confined to a newly extracted temporary copy of the ZIP.
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {join,resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {gunzipSync} from 'node:zlib'
import {bundle} from '../tests/bundle.mjs'
import {temporary} from '../world/test/fixtures.cjs'
import {openWorld,blockAt,biomeAt} from '../world/index.cjs'
import {unpackTerrainWorld} from './nature-example.mjs'

const {parseProject,bounds,design,stateResolver,districtEntries,createGrid,materialResolver,
 emitNature,emitBiomes,buildGraph,routeSite,search}=bundle(`
 export {parseProject,bounds,design} from './src/model'
 export {stateResolver} from './src/registry'
 export {districtEntries} from './src/district-audit'
 export {createGrid} from './src/terrain/grid'
 export {materialResolver} from './src/terrain/properties'
 export {emitNature,emitBiomes} from './src/terrain/store'
 export {buildGraph} from './src/transport/graph'
 export {routeSite} from './src/transport/graph-site'
 export {search} from './src/transport/graph-search'
`)

const read=async file=>parseProject(gunzipSync(await readFile(file)).toString('utf8'))
const idAt=(x,y,z)=>[x,y,z].join(',')
const problem=(message,x,y,z)=>assert.fail(message+' @ '+idAt(x,y,z))
const contains=(a,x,y,z)=>x>=a.minX&&x<=a.maxX&&y>=a.minY&&y<=a.maxY&&z>=a.minZ&&z<=a.maxZ
const roads=p=>p.objects.filter(o=>o.kind==='road'&&!o.hidden)
const buildings=p=>p.objects.filter(o=>o.kind==='building'&&!o.hidden)
const layers=p=>p.objects.filter(o=>o.kind==='terrain'&&o.nature?.operation!=='plants')

/** Include explicit air, every block between floor and roof, all lighting,
 * bridge bearings, and both support layers under otherwise flat pavement. */
function inspectionColumns(p,source,spec){
 const {area}=spec
 const width=area.maxX-area.minX+1,size=width*(area.maxZ-area.minZ+1)
 const low=new Int16Array(size).fill(4096),high=new Int16Array(size).fill(-4096)
 const index=(x,z)=>(z-area.minZ)*width+x-area.minX
 const built=new Uint8Array(size)
 function cover(x,z,minY,maxY,occupied=false){
  const i=index(x,z)
  low[i]=Math.min(low[i],Math.max(area.minY,minY))
  high[i]=Math.max(high[i],Math.min(area.maxY,maxY))
  if(occupied)built[i]=1
 }
 assert.deepEqual(p.zones,source.zones)
 for(const old of source.objects)assert.deepEqual(p.objects.find(o=>o.id===old.id),old)
 const old=new Set(source.objects.map(o=>o.id))
 const additions=p.objects.filter(o=>!old.has(o.id))
 const reserved=[...p.zones,...spec.noBuild]
 // A merged junction can repaint voxels owned by an older approach.
 // Compare the final union outside the site, including explicit air.
 function fringe(project){
  const out=new Map()
  design(roads(project),(x,y,z,s)=>{
   if(!contains(area,x,y,z)||reserved.some(q=>contains(q,x,y,z)))out.set(idAt(x,y,z),s)
  })
  return out
 }
 const outside=fringe(source)
 assert.deepEqual(fringe(p),outside)
 let writes=0,quarts=0
 function cell(x,y,z){
  if(!contains(area,x,y,z))problem('新增设计超出选区',x,y,z)
  if(reserved.some(q=>contains(q,x,y,z)))problem('新增设计侵入保留区',x,y,z)
 }
 design(additions,(x,y,z)=>{
  cell(x,y,z)
  cover(x,z,y-2,y+2)
  writes++
 })
 emitBiomes(additions,(x,y,z)=>{
  for(let i=0;i<4;i++)for(let j=0;j<4;j++)for(let k=0;k<4;k++)cell(x+i,y+j,z+k)
  quarts++
 })
 for(const zone of reserved){
  for(let x=Math.max(area.minX,zone.minX);x<=Math.min(area.maxX,zone.maxX);x++)
   for(let z=Math.max(area.minZ,zone.minZ);z<=Math.min(area.maxZ,zone.maxZ);z++)cover(x,z,zone.minY,zone.maxY)
 }
 return {cover,index,low,high,writes,quarts,built,exteriorRoadCells:outside.size}
}

function inspectSurfaces(p,site,columns){
 const {cover,built,index}=columns,m=materialResolver(p.catalog?.blocks)
 let pavement=0,foundation=0,bearings=0,fixtures=0,canopy=0,trunks=0,posts=0
 function support(x,y,z){
  const state=site.final(x,y,z)
  if(!state||!m(state).support)problem('承重层异常 '+state,x,y,z)
  foundation++
 }
 for(const c of site.cells){
  const {x,y,z}=c
  const depth=c.structure==='ground'?2:1
  const clearance=['lane','shared'].includes(c.kind)?Math.max(3,c.clearance):2
  cover(x,z,y-depth,y+clearance,true)
  for(let j=0;j<=depth;j++)support(x,y-j,z)
  if(c.lamp)posts++
  else for(let j=1;j<=clearance;j++){
   const state=site.final(x,y+j,z)
   if(!state||!m(state).walkThrough)problem('道路净空遭占用 '+state,x,y+j,z)
  }
  pavement++
 }
 for(const r of roads(p))for(const w of r.network?.works??[]){
  if(!['pier','abutment'].includes(w.role))continue
  cover(w.x,w.z,w.lo-2,w.hi,true)
  for(let y=w.lo-2;y<=w.hi;y++)support(w.x,y,w.z)
  bearings++
 }
 for(const b of buildings(p)){
  const box=bounds(b)
  for(let x=box.minX;x<=box.maxX;x++)for(let z=box.minZ;z<=box.maxZ;z++){
   cover(x,z,b.y-2,box.maxY,true)
   for(let j=0;j<=2;j++)support(x,b.y-j,z)
  }
  if(b.assembly){
   for(const [slot,id] of Object.entries(b.assembly.slots)){
    const o=p.objects.find(o=>o.id===id)
    assert.equal(o?.binding?.parentId,b.id)
    assert.equal(o.binding.slot,slot)
    design([o],(x,y,z)=>{
     cover(x,z,y,y,true)
     fixtures++
    })
   }
  }
 }
 for(const o of p.objects)if(o.nature?.operation==='plants'){
  emitNature(o.nature,(x,y,z,s)=>{
   if(built[index(x,z)])problem('树冠或树干侵入道路、楼体或附件',x,y,z)
   if(s.includes('_leaves'))canopy++
   else if(s.includes('_log'))trunks++
  })
 }
 assert.ok(bearings&&fixtures&&canopy&&trunks&&posts)
 return {pavement,foundation,bearings,fixtures,canopy,trunks,posts}
}

/** Re-derive journeys from final portals, independently of the candidate
 * route summaries. Require whole end-to-end trips to the exterior, even
 * from the retained workshop. Also traverse the entire waterfront. */
function inspectTrips(p,spec,site,columns){
 const [north,west]=spec.connections
 const promenade=roads(p).find(o=>o.network?.grade==='L7')
 const arterial=roads(p).find(o=>o.network?.grade==='L2')
 const trips=buildings(p).map(b=>({
  id:b.id,building:b.id,from:{...districtEntries(b)[0].door,y:b.y},
  ...b.style==='warehouse'?{mode:'freight',to:west,toRoad:west.roadId}:
   {mode:'walk',to:promenade.points.at(-2),toRoad:promenade.id}
 }))
 trips.push({id:'north-west',mode:'vehicle',from:north,to:west,fromRoad:north.roadId,toRoad:west.roadId})
 for(const r of [promenade,arterial])for(const [a,b] of [[0,-1],[-1,0]]){
  trips.push({id:r.id+'-'+a,from:r.points.at(a),to:r.points.at(b),fromRoad:r.id,toRoad:r.id,
   mode:r===arterial?'vehicle':'walk'})
 }
 let crossingSteps=0,steps=0
 for(const trip of trips){
  const result=search(site,trip)
  assert.equal(result.reachable,true,trip.id+' '+JSON.stringify(result.issues))
  if(trip.id==='north-west')assert.ok(result.roads.some(id=>
   site.roads.get(id)?.network?.spans.some(s=>s.kind==='bridge')))
  let entered=false
  for(const [i,q] of result.path.entries()){
   const {x,y,z}=q,last=result.path[i-1],cell=site.at.get(idAt(x,y,z))
   if(i&&(Math.abs(last.x-x)+Math.abs(last.z-z)!==1||Math.abs(last.y-y)>1))problem('路线跳格',x,y,z)
   if(!cell&&entered)problem('中途脱离路网',x,y,z)
   if(cell){
    entered=true
    if(trip.mode==='walk'&&!['path','sidewalk','shared'].includes(cell.kind)){
     if(!cell.crossing)problem('行人借用车道且无过街标线',x,y,z)
     crossingSteps++
    }
   }
   columns.cover(x,z,y-2,y+3)
   steps++
  }
 }
 assert.ok(crossingSteps)
 return {trips:trips.length,doors:buildings(p).length,freight:trips.filter(q=>q.mode==='freight').length,steps,crossingSteps}
}

async function readBack(file,prefix,p,site,columns,example){
 const {grid}=site,b=grid.area
 const canonical=stateResolver(p.catalog?.blocks),states=new Map()
 const tmp=await temporary()
 try{
  const folder=join(tmp.dir,'audit')
  if(example){
   const {exportExampleWorld}=await import('./example-world.mjs')
   file=join(tmp.dir,'rebuilt.zip')
   await exportExampleWorld(example,file)
  }
  await unpackTerrainWorld(file,prefix,folder)
  const world=await openWorld(folder,'minecraft:overworld',{cacheMiB:8})
  let chunks=0,blocks=0,biomes=0,protectedBlocks=0
  try{
   for(let cx=b.minX>>4;cx<=b.maxX>>4;cx++)for(let cz=b.minZ>>4;cz<=b.maxZ>>4;cz++){
    const chunk=await world.getChunk(cx,cz,true)
    assert.ok(chunk&&!chunk.partial,'缺少完整区块 '+[cx,cz])
    chunks++
    for(let x=Math.max(cx*16,b.minX);x<=Math.min(cx*16+15,b.maxX);x++)
     for(let z=Math.max(cz*16,b.minZ);z<=Math.min(cz*16+15,b.maxZ);z++){
      const i=columns.index(x,z)
      for(let y=columns.low[i];y<=columns.high[i];y++){
       const base=site.final(x,y,z)
       if(!base)problem('复核对象地表未知',x,y,z)
       if(!states.has(base))states.set(base,canonical(base))
       const actual=blockAt(chunk,x,y,z)
       if(states.get(base)!==actual)problem('游戏方块差异 '+states.get(base)+' / '+actual,x,y,z)
       if(p.zones.some(q=>contains(q,x,y,z)))protectedBlocks++
       blocks++
      }
      if(x%4||z%4)continue
      for(let y=b.minY&~3;y<=b.maxY;y+=4){
       const expected=grid.biome(x,y,z),actual=biomeAt(chunk,x,y,z)
       if(expected!==actual)problem('游戏群系差异 '+expected+' / '+actual,x,y,z)
       biomes++
      }
     }
   }
   return {chunks,blocks,biomes,protectedBlocks,blockDifferences:0,biomeDifferences:0}
  }finally{await world.close()}
 }finally{await tmp.cleanup()}
}

function unchanged(p,sparse,big){
 const fixed=o=>o.kind==='road'||o.kind==='building'&&o.style!=='residential'
 assert.deepEqual(p.objects.filter(fixed),sparse.objects.filter(fixed))
 assert.deepEqual(layers(p),layers(sparse))
 assert.equal(buildings(sparse).filter(o=>o.style==='residential').length,big?56:7)
 function trees(q){
  const out=new Map()
  for(const t of q.objects)if(t.nature?.operation==='plants')
   emitNature(t.nature,(x,y,z,s)=>{if(x<0)out.set(idAt(x,y,z),s)})
  return out
 }
 const original=trees(p)
 assert.deepEqual(trees(sparse),original)
 return {retainedWestTreeBlocks:original.size,retainedObjects:p.objects.filter(fixed).length}
}

export async function auditCity(folder,big){
 const name=big?'scale':'city',file=extension=>join(folder,'v0.9-'+name+extension)
 const source=await read(file(big?'-site-r2.mcs':'-site.mcs')),p=await read(file('.mcs'))
 const sparse=unchanged(p,await read(file('-sparse.mcs')),big)
 const [{spec}]=p.cityPlans
 assert.equal(p.world,undefined)
 assert.equal(buildings(p).length,big?128:33)
 const columns=inspectionColumns(p,source,spec)
 const grid=createGrid({...p,objects:p.objects.filter(o=>o.kind==='terrain')},spec.area)
 const site=routeSite(p,grid,buildGraph(roads(p)))
 const surfaces=inspectSurfaces(p,site,columns)
 const journeys=inspectTrips(p,spec,site,columns)
 // The repository supplies editable projects. A custom export directory
 // still needs its own actual ZIP so damage to the export cannot be masked.
 const builtIn=resolve(folder)===fileURLToPath(new URL('../docs/examples',import.meta.url))
 const game=await readBack(file('.zip'),big?'MCarcher-Songsha':'MCarcher-Nanting',p,site,columns,
  builtIn?'v0.9-'+name:undefined)
 if(!big)assert.ok(game.protectedBlocks>0)
 return {name,sparse,newWrites:columns.writes,newBiomes:columns.quarts,
  exteriorRoadCells:columns.exteriorRoadCells,protectedWrites:0,outsideWrites:0,surfaces,journeys,game}
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const folder=resolve(process.argv.slice(2).find(a=>!a.startsWith('--'))??'docs/examples')
 const results=[]
 for(const big of process.argv.includes('--city')?[false]:process.argv.includes('--scale')?[true]:[false,true])
  results.push(await auditCity(folder,big))
 console.log(JSON.stringify(results,null,2))
}
