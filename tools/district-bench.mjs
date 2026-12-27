// In-memory algorithm benchmark. No MCP transport, saves or real chunk I/O.
// Isolate fixtures by process so RSS high-water marks are comparable.
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {bundle} from '../tests/bundle.mjs'

const cases={one:1,ten:10,thirtyTwo:32,negativeSeam:1,missing:1,longRoad:1}
const runs=20
const ms=t=>Math.round(t*100)/100
async function repeat(run){
 const times=[]
 for(let i=0;i<runs;i++){
  const start=performance.now()
  await run()
  times.push(performance.now()-start)
 }
 times.sort((a,b)=>a-b)
 return {p50:ms((times[runs/2-1]+times[runs/2])/2),p95:ms(times[Math.ceil(.95*runs)-1])}
}

async function measure(name){
 const {fresh,SceneIndex,auditDistrict,generate,makeRoad,makeBuilding}=bundle(`
  export {fresh} from './src/model'
  export {SceneIndex} from './src/spatial'
  export {auditDistrict} from './src/district-audit'
  export * from './engine/index.ts'
 `)
 const n=cases[name],seam=name==='negativeSeam',span=name==='longRoad'?29_000_000:800
 const homes=Array.from({length:n},(_,i)=>makeBuilding('b'+i,seam?-10:i*20,64,seam?-21:0,
  {style:'residential',floors:5,width:17,depth:21}))
 const z=seam?11:32,objects=[makeRoad('r',[{x:-span,y:64,z},{x:span,y:64,z}]),...homes]
 const ids=homes.map(b=>b.id),cache=new Map()
 // A cached section is immutable. Results still use a fresh request-local
 // sampler and run the actual overlay and BFS on every call.
 function read(cx,cz){
  if(name==='missing'&&cx===0&&cz===1)return null
  const key=cx+','+cz
  if(!cache.has(key)){
   const blocks=new Uint16Array(4096)
   blocks.fill(1,0,256)
   cache.set(key,{cx,cz,palette:['minecraft:air','minecraft:stone'],sections:[{y:4,blocks}],blockEntities:[]})
  }
  return cache.get(key)
 }
 const vp={project:{...fresh(),objects},index:new SceneIndex(objects),world:{minY:-64,maxY:319,serial:1},
  restore(){},async readChunks(coords){return coords.map(([x,z])=>read(x,z))}}
 const full=()=>auditDistrict(vp,{ids})
 const start=performance.now(),first=await full(),cold=ms(performance.now()-start)
 assert.equal(name==='missing'?first.summary.unknown:first.summary.pass,n)
 const warm=await repeat(full)
 const entryOnly=await repeat(()=>auditDistrict(vp,{ids},undefined,true))
 const clips=first.buildings.map(b=>b.bounds)
 function raster(observe){
  let writes=0,tops=0
  const emit=()=>writes++
  if(observe)emit.roadSurface=()=>tops++
  for(const clip of clips)generate(vp.index.query(clip),emit,clip)
  assert.equal(writes,first.stats.writes)
  assert.equal(tops>0,observe)
 }
 // Compare the identical clipped generation workload with and without the
 // optional observer. Neither timing includes chunk reads or pathfinding.
 const withoutObserver=await repeat(()=>raster(false)),withObserver=await repeat(()=>raster(true))
 const result={cold,warm,entryOnly,withoutObserver,withObserver,...first.stats}
 if(n>1){
  let chunks
  const time=await repeat(async()=>{
   chunks=0
   for(const id of ids)chunks+=(await auditDistrict(vp,{ids:[id]})).stats.chunks
  })
  result.individual={...time,chunks}
 }
 if(n===32){
  const ctrl=new AbortController()
  let sent
  const scheduled=performance.now()
  const timer=setTimeout(()=>{sent=performance.now();ctrl.abort()},0)
  try{
   await assert.rejects(auditDistrict(vp,{ids},ctrl.signal),{name:'AbortError'})
   result.cancel={scheduleToAbort:ms(sent-scheduled),abortToReject:ms(performance.now()-sent)}
  }finally{clearTimeout(timer)}
 }
 result.peakRSSMiB=ms(process.resourceUsage().maxRSS/1024)
 return result
}

if(process.argv[2]){
 assert.ok(Object.hasOwn(cases,process.argv[2]))
 console.log(JSON.stringify(await measure(process.argv[2])))
}else{
 const result={node:process.version,runs,units:'ms',fixtures:{}}
 for(const name of Object.keys(cases)){
  const child=spawnSync(process.execPath,[import.meta.filename,name],{encoding:'utf8',windowsHide:true})
  if(child.status!==0)throw child.error??Error(child.stderr)
  result.fixtures[name]=JSON.parse(child.stdout)
 }
 console.log(JSON.stringify(result,null,2))
}
