import test from 'node:test'
import assert from 'node:assert/strict'
import {bundle} from './bundle.mjs'

const {compileBundle,compile,verifyHistory,valid,makePrefab,baseBlocks,serialize,parseProject,fresh,initialView}=bundle(`
 export * from './src/patch-bundle'
 export {compile} from './src/compile-worker'
 export {verifyHistory} from './src/verify'
 export {makePrefab} from './engine/index.ts'
 export {baseBlocks} from './src/registry'
 export {valid,serialize,parseProject,fresh,initialView} from './src/model'
`)

const air='minecraft:air',stone='minecraft:stone',dirt='minecraft:dirt',granite='minecraft:granite'
const river='minecraft:river',plains='minecraft:plains'
const world={dimension:'minecraft:overworld',minY:-64,maxY:319}
const query=(items,extra={})=>({op:'patch',old:[],zones:[],items,world,name:'负坐标分包',...extra})
function field(id,x,z,width,depth,y,top,material=granite){
 return valid({kind:'terrain',id,name:id,x,y,z,width,depth,min:top,max:top,sourceWidth:1,sourceDepth:1,
  heights:new Uint16Array(1),material,water:false,sea:63,invert:false})
}

// Real packed NatureLayer, with a known independent index for each quart.
// Only the synthetic in-memory save below is ever "applied" to.
function climate(x,z,nx,nz,minY=-64,maxY=319){
 const width=nx*16,depth=nz*16
 const area={minX:x,minZ:z,maxX:x+width-1,maxZ:z+depth-1,minY,maxY}
 const chunks=[]
 for(let cz=z>>4;cz<(z+depth)>>4;cz++)for(let cx=x>>4;cx<(x+width)>>4;cx++){
  const values=[]
  for(let i=0;i<16;i++)for(let y=minY>>2;y<=maxY>>2;y++)values.push(i,y,0)
  chunks.push({cx,cz,columns:new Int32Array(257).fill(257),palette:[],rules:[],
   biomes:new Int32Array(values),biomePalette:[river,plains],originalBiomes:new Int32Array(values.length/3).fill(1)})
 }
 const nature={version:1,operation:'biome',revision:1,seed:1997,area,chunks,
  parameters:{kind:'biome',id:river,mode:'band',minY,maxY,required:true}}
 return valid({...field('river',x,z,width,depth,minY,minY),max:maxY,nature})
}

function base(){
 const chunks=new Map(),reads=new Map()
 function chunk(cx,cz){
  const k=cx+','+cz
  if(!chunks.has(k))chunks.set(k,{cx,cz,dataVersion:3465,status:'minecraft:full',partial:false,palette:[air],
   sections:[],blockEntities:[],heights:new Int16Array(256),top:new Uint16Array(256),colors:new Uint32Array(256),
   biomes:Array.from({length:24},(_,s)=>({y:s-4,palette:[plains],cells:new Uint8Array(64)}))})
  return chunks.get(k)
 }
 const read=async coords=>{
  assert(coords.length<=24)
  return coords.map(([cx,cz])=>{
   const k=[cx,cz].join(',')
   reads.set(k,(reads.get(k)??0)+1)
   return chunk(cx,cz)
  })
 }
 function put(x,y,z,state,biome=false,expected){
  const c=chunk(x>>4,z>>4)
  let section=c.sections.find(s=>s.y===y>>4)
  if(!biome&&!section)c.sections.push(section={y:y>>4,blocks:new Uint16Array(4096)})
  const b=c.biomes[(y>>4)+4],cells=biome?b.cells:section.blocks,palette=biome?b.palette:c.palette
  const pos=biome?(y>>2&3)*16+(z>>2&3)*4+(x>>2&3):(y&15)*256+(z&15)*16+(x&15)
  if(expected!==undefined)assert.equal(palette[cells[pos]],expected)
  if(!palette.includes(state))palette.push(state)
  cells[pos]=palette.indexOf(state)
 }
 function apply(part,inverse=false){
  const packet=JSON.parse(part.text)
  assert.equal(packet.dataVersion,3465)
  assert.equal(packet.dimension,world.dimension)
  assert.equal(part.biomeCount,packet.biomeChanges?.length??0)
  assert.equal(part.count,packet.changes.length+part.biomeCount)
  assert.equal(packet.format,part.biomeCount?'mc-map-patch-2':'mc-map-patch-1')
  assert(part.count<=500000&&Buffer.byteLength(part.text)<=64*1024*1024)
  const keys=new Set()
  for(const bio of [false,true]){
   const p=bio?packet.biomePalette:packet.palette,scale=bio?4:1
   for(const [x,y,z,to,from] of (bio?packet.biomeChanges:packet.changes)??[]){
    assert(p[to]&&p[from]&&to!==from)
    keys.add([x*scale>>4,z*scale>>4].join(','))
    put(x*scale,y*scale,z*scale,p[inverse?from:to],bio,p[inverse?to:from])
   }
  }
  assert.equal(keys.size,part.chunks)
  return keys
 }
 return {read,reads,chunks,chunk,put,apply}
}

test('single-file compatibility and sparse removed owners preserve the original history',async()=>{
 const src=base()
 const old=[{ids:['gone','hidden'],status:'applied',palette:[air,stone],
  changes:[[-2000000,71,2,1,0,1,0],[2000000,66,3,1,0,1,1]],
  biomes:{palette:[plains,river],changes:[[-16,-4,-4,1,0,1,0]]}}]
 src.put(-2000000,71,2,stone)
 src.put(2000000,66,3,stone)
 src.put(-16,-4,-4,river,true)
 const q=query([field('ground',16,-5,4,2,64,67)],{old,hidden:['hidden']})
 const before=structuredClone(q)
 const direct=await compile(q,src.read)
 src.reads.clear()
 const result=await compileBundle(q,src.read)
 assert.deepEqual(q,before)
 assert.equal(result.parts.length,1)
 assert.equal(result.parts[0].text,direct.text)
 assert.deepEqual(result.history,direct.history)
 assert.deepEqual([result.count,result.biomeCount],[34,1])
 assert.equal(src.reads.size,3)
 assert([...src.reads.values()].every(n=>n===2))
 src.apply(result.parts[0])
 assert.equal((await verifyHistory(result.history,src.read)).different,0)
 src.apply(result.parts[0],true)
})

test('524,288 solid edits with a sparse structure, history, protected column and biome cells split by net ownership',async()=>{
 const src=base()
 const site=field('ground',-128,-64,256,128,64,79)
 const structure=makePrefab('sparse',-128,80,-64,{width:256,depth:128,height:1,name:'两端',
  palette:[stone],blocks:[0,0,32767,0],warnings:[]})
 const mark={id:'keep',name:'保留',minX:-1,maxX:-1,minY:64,maxY:79,minZ:-1,maxZ:-1}
 const old=[{ids:['gone','before'],palette:[air,stone,granite],status:'applied',
  changes:[[1000000,70,0,1,0,1,0],[30,78,4,1,2,1,1]],
  biomes:{palette:[plains,'minecraft:desert'],changes:[[0,64,0,0,1,0,1]]}}]
 src.put(1000000,70,0,stone)
 src.put(30,78,4,stone)
 // One existing target is a no-op. Overwrites never count twice.
 src.put(-127,64,-64,stone)
 const q=query([site,field('duplicate',0,0,2,2,64,79),climate(-16,-16,2,2,64,67),structure],{old,zones:[mark]})
 const before=structuredClone(q)
 const result=await compileBundle(q,src.read)
 assert.deepEqual(q,before)
 assert.equal(result.parts.length,2)
 assert.equal(result.history.length,2)
 assert.deepEqual(result.history.map(h=>h.changes.length+(h.biomes?.changes.length??0)),result.parts.map(p=>p.count))
 // Both halves start with different state indexes. A user's original
 // terrain can differ from the most recently observed saved state.
 function historyAt(x,y,z,biome=false){
  for(const h of result.history){
   const cells=biome?h.biomes:h
   const row=cells?.changes.find(r=>r[0]===x&&r[1]===y&&r[2]===z)
   if(row)return [h.ids[row[6]],...row.slice(3,6).map(i=>cells.palette[i])]
  }
 }
 assert.deepEqual(historyAt(1000000,70,0),['gone',air,air,stone])
 assert.deepEqual(historyAt(30,78,4),['ground',dirt,granite,stone])
 assert.deepEqual(historyAt(0,64,0,true),['river',river,'minecraft:desert',plains])
 assert.equal(result.biomeCount,63)
 assert.equal(result.count,524288-16+2+63)
 assert.equal(src.reads.size,129)
 assert([...src.reads.values()].every(n=>n===2))
 assert.match(result.instructions,/施工顺序/)
 const [positive,reverse]=result.instructions.split('回退顺序')
 const [a,b]=result.parts.map(p=>p.name)
 assert(positive.indexOf(a)<positive.indexOf(b)&&reverse.indexOf(a)>reverse.indexOf(b))
 assert.equal((result.instructions.match(/\/mapstudio check /g)??[]).length,2)
 assert.equal((result.instructions.match(/\/mapstudio apply /g)??[]).length,2)
 assert.equal((result.instructions.match(/\/mapstudio undo /g)??[]).length,4)

 const seen=new Map()
 for(const [index,part] of result.parts.entries()){
  assert.match(part.name,/^[A-Za-z0-9_-]{1,64}\.json$/)
  for(const k of src.apply(part)){
   assert(!seen.has(k),'duplicate chunk '+k)
   seen.set(k,index)
  }
  if(!index){
   const first=await verifyHistory(result.history,src.read)
   assert.equal(first.applied,part.count)
   assert.equal(first.waiting,result.count-part.count)
   assert.equal(first.different+first.unavailable,0)
   assert.equal(first.patches.filter(h=>h.status==='applied').reduce((n,h)=>n+h.changes.length+(h.biomes?.changes.length??0),0),part.count)
  }
 }
 assert.equal(seen.get('-8,-4'),seen.get('7,3'),'both ends of the structure belong together')
 assert.equal(seen.size,129)
 const applied=await verifyHistory(result.history,src.read)
 assert.equal(applied.applied,result.count)
 assert.equal(applied.different+applied.unavailable+applied.waiting,0)
 // Independent expected values, including the hole and negative quart.
 for(let x=-128;x<128;x++)for(let z=-64;z<64;z++){
  const c=src.chunk(x>>4,z>>4),section=c.sections.find(s=>s.y===4)
  for(let y=64;y<=79;y++)assert.equal(c.palette[section.blocks[(y&15)*256+(z&15)*16+(x&15)]],
   x===-1&&z===-1?air:y===79?granite:y>75?dirt:stone)
 }
 for(const part of [...result.parts].reverse())src.apply(part,true)
 const reverted=await verifyHistory(result.history,src.read)
 assert.equal(reverted.waiting,result.count)
 assert.equal(reverted.different+reverted.unavailable,0)
})

test('repeated overwrites count once and an already restored empty partition retires its history',async()=>{
 const src=base()
 const fields=Array.from({length:123},(_,i)=>field('edit-'+i,-16,-16,16,16,64,79))
 const old=[{ids:['removed','hidden'],palette:[air,stone],status:'pending',
  changes:[[2000000,71,2,1,0,1,0],[2000000,72,2,1,0,1,1]],
  biomes:{palette:[plains,river],changes:[[2000000,72,4,1,0,1,0],[-2000000,72,4,1,0,1,1]]}}]
 src.put(2000000,72,2,stone)
 const result=await compileBundle(query(fields,{old,hidden:['hidden']}),src.read)
 assert.equal(result.parts.length,1)
 assert.equal(result.count,4096)
 assert.equal(result.parts[0].chunks,1)
 assert.equal(src.reads.size,2)
 assert.equal(result.history.length,2,'one retained old packet and one current packet')
 assert.deepEqual(result.history.flatMap(h=>h.changes.filter(([x])=>x===2000000)),[old[0].changes[1]])
 assert.deepEqual(result.history[0].biomes.changes,[old[0].biomes.changes[1]])
 assert.equal(result.history[0].status,'pending')
 assert(!result.history.some(h=>!h.changes.length&&!h.biomes?.changes.length))
 assert.equal(old[0].changes.length,2)
})

test('pure biome bundles span negative coordinates, full vertical sections and over half a million unique quarts',async()=>{
 const src=base(),layer=climate(-144,-160,17,20)
 const result=await compileBundle(query([layer]),src.read)
 assert.equal(result.parts.length,2)
 assert.equal(result.count,17*20*1536)
 assert.equal(result.biomeCount,result.count)
 assert.equal(result.history.length,2)
 assert.deepEqual(result.history.map(h=>h.biomes.changes.length),result.parts.map(p=>p.count))
 const keys=new Set()
 for(const p of result.parts){
  const doc=JSON.parse(p.text)
  assert.deepEqual(doc.changes,[])
  assert.deepEqual(doc.palette,[])
  assert.deepEqual(doc.biomePalette,[river,plains])
  for(const k of src.apply(p)){
   assert(!keys.has(k));keys.add(k)
  }
 }
 assert.equal(keys.size,340)
 for(const c of src.chunks.values()){
  for(const b of c.biomes)for(const index of b.cells)assert.equal(b.palette[index],river)
 }
 for(const p of [...result.parts].reverse())src.apply(p,true)
})

test('65,536 non-air variants plus the original air force separate local palettes despite low row count',async()=>{
 const values=Array.from({length:256},(_,i)=>String(i))
 const catalog=[...baseBlocks,{id:'qa:panel',defaultState:'qa:panel[a=0,b=0]',
  properties:{a:values,b:values},blockEntity:false}]
 function panel(id,x,offset){
  const palette=[],blocks=[]
  for(let i=0;i<32768;i++){
   palette.push('qa:panel[a='+(offset+(i>>8))+',b='+(i&255)+']')
   blocks.push(i,i)
  }
  return makePrefab(id,x,64,-64,{name:id,width:256,height:1,depth:128,palette,blocks,warnings:[]})
 }
 const src=base()
 const q=query([panel('west',-512,0),panel('east',256,128)],{catalog})
 const plan=await compileBundle(q,src.read)
 assert.equal(plan.count,65536)
 assert.equal(plan.parts.length,2)
 for(const p of plan.parts){
  const packet=JSON.parse(p.text)
  assert.equal(packet.palette.length,32769)
  assert.equal(packet.changes.length,32768)
  assert.equal(packet.format,'mc-map-patch-1')
  src.apply(p)
 }
 assert.equal((await verifyHistory(plan.history,src.read,catalog)).applied,65536)
})

test('late biome mutation rejects the entire bundle including pending histories already checked',async()=>{
 const src=base()
 const q=query([field('ground',-128,-64,256,128,64,79)])
 const before=serialize({...fresh(),objects:q.items,patches:q.old},initialView())
 await assert.rejects(compileBundle(q,async coords=>{
  const list=await src.read(coords)
  if(src.reads.get('7,3')===2)src.put(124,64,60,river,true)
  return list
 }),/区块 7,3 .*发生变化/)
 assert.equal(src.reads.get('-8,-4'),2)
 assert.equal(serialize({...fresh(),objects:q.items,patches:q.old},initialView()),before)
})

test('over-limit water, falling sand, attachments and structures cannot be cut into unsafe files',async()=>{
 const src=base()
 // One connected body touches every chunk. An individual valid package
 // cannot contain it; even the earlier dry rows must never be returned.
 const water=valid({...field('wet',-128,-64,256,128,64,64),water:true,sea:79})
 await assert.rejects(compileBundle(query([water]),src.read),/水体或流体.*50 万.*无法安全分包/)
 // Existing gravity and attached blocks count too, including replacement.
 const site=field('fill',-128,-64,256,128,64,79)
 for(let x=-128;x<128;x+=16)for(let z=-64;z<64;z+=16)
  src.put(x,64,z,x<0?'minecraft:sand':'minecraft:torch')
 await assert.rejects(compileBundle(query([site]),src.read),/重力材料|依附方块/)
 // A prefab made entirely from solid stone is still one author's structure.
 const n=256*128*16,blocks=new Array(2*n)
 for(let i=0;i<n;i++){blocks[2*i]=i;blocks[2*i+1]=0}
 const structure=makePrefab('giant',-128,64,-64,{name:'厂房',height:16,depth:128,width:256,blocks,palette:[stone],warnings:[]})
 await assert.rejects(compileBundle(query([structure]),base().read),/结构或联动对象.*giant.*无法安全分包/)
})

test('caller cancellation, ownership, stale cells and absent registries fail without changing the project',async()=>{
 const src=base(),q=query([field('small',-3,-3,8,8,64,64)])
 await assert.rejects(compileBundle({...q,world:undefined},src.read),/关联/)
 await assert.rejects(compileBundle({...q,flat:64},src.read),/关联/)
 await assert.rejects(compileBundle(q,async coords=>coords.map(()=>null)),/缺失/)
 await assert.rejects(compileBundle(q,async coords=>(await src.read(coords)).reverse()),/缺失/)
 const bad=field('bad',-3,-3,8,8,64,64,'mod:missing')
 await assert.rejects(compileBundle(query([bad]),src.read),/mod:missing/)
 await assert.rejects(compileBundle(query([climate(-16,0,1,1,64,67)],{biomeCatalog:[plains]}),src.read),/群系目录缺失/)
 const move=makePrefab('move',-2,64,0,{name:'移动选区',width:9,height:1,depth:1,palette:[air,stone],
  blocks:[0,0,8,1],warnings:[]},{includeAir:true,manual:true,selectionMove:true})
 await assert.rejects(compileBundle(query([move],{area:{minX:0,maxX:9,minY:60,maxY:70,minZ:0,maxZ:0}}),src.read),/移动选区/)
 const original=structuredClone(q),abort=new AbortController()
 await assert.rejects(compileBundle(q,async coords=>{
  const loaded=await src.read(coords)
  abort.abort()
  return loaded
 },abort.signal),{name:'AbortError'})
 assert.deepEqual(q,original)
 const entity={x:0,y:64,z:0,id:'minecraft:chest'}
 src.chunk(0,0).blockEntities.push(entity)
 await assert.rejects(compileBundle(q,src.read),/方块实体/)
 src.chunk(0,0).blockEntities.pop()
 const old=[{ids:['small'],palette:[dirt,stone],changes:[[0,64,0,1,0,1,0]],status:'applied'}]
 await assert.rejects(compileBundle({...q,old},src.read),/外部修改/)
 const ok=await compileBundle({...q,old,confirmed:{'0,64,0':air}},src.read)
 const saved=parseProject(serialize({...fresh(),objects:q.items,patches:ok.history},initialView()))
 assert.deepEqual(saved.patches,ok.history)
 assert.deepEqual(q,original)
})
