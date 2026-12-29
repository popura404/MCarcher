import test from 'node:test'
import assert from 'node:assert/strict'
import {bundle} from './bundle.mjs'

const {auditDistrict,districtEntries,districtSampler,SceneIndex,makeRoad,makeBuilding,fresh,generate,compileBoxes,
 readAgentBlocks,indexHistory,restorePreview}=bundle(`
 export * from './src/district-audit'
 export * from './src/district-sample'
 export {readAgentBlocks} from './src/agent-sample'
 export {SceneIndex} from './src/spatial'
 export {indexHistory,restorePreview} from './src/baseline'
 export {fresh} from './src/model'
 export {compileBoxes} from './src/structure'
 export * from './engine/index.ts'
`)
const p=(x,y,z)=>({x,y,z}),air='minecraft:air',bricks='minecraft:bricks',stone='minecraft:stone'
const box=(minX,minY,minZ,maxX=minX,maxY=minY,maxZ=minZ)=>({minX,minY,minZ,maxX,maxY,maxZ})
const home=makeBuilding('home',0,64,0,{style:'residential',width:21,depth:21,floors:5})
const street=makeRoad('street',[p(-50,64,32),p(50,64,32)])
const objects=[street,home]
const shape=(id,...boxes)=>compileBoxes(id,p(0,0,0),'SECRET',boxes,{cells:0,volume:0,writes:0})
const one=(id,x,y,z,state=bricks)=>shape(id,[x,y,z,x,y,z,state])
const wall=one('wall',10,65,21)
function ctx(items=objects,w,props={}){
 const project={...fresh(),objects:items,...props}
 const rows=indexHistory(project.patches),hidden=new Set(items.filter(o=>o.hidden).map(o=>o.id))
 return {project,index:new SceneIndex(items),world:w,async readChunks(){assert.fail('unexpected IO')},
  restore(c){restorePreview(c,rows.get([c.cx,c.cz].join()),hidden,project.zones,w.minY)}}
}
const audit=(extra=[],options={})=>auditDistrict(ctx([...objects,...extra]),{ids:['home'],...options})
const world=()=>({minY:-64,maxY:319,serial:42})
function chunk(cx,cz){
 const blocks=new Uint16Array(4096)
 blocks.fill(1,0,256)
 return {cx,cz,partial:false,palette:[air,stone],sections:[{y:4,blocks}],blockEntities:[],
  top:new Uint16Array(256),heights:new Int16Array(256),colors:new Uint32Array(256)}
}

test('district uses feet, horizontal edges and final road ownership. Entry-only samples nine positions',async()=>{
 const vp=ctx(),old=structuredClone(vp.project),r=await auditDistrict(vp,{ids:['home'],includePath:true})
 assert.deepEqual(r.summary,{pass:1,fail:0,unknown:0,not_applicable:0})
 assert.equal(r.complete,true)
 const b=r.buildings[0]
 assert.deepEqual(b.entry,p(10,65,20))
 assert.deepEqual(b.start,p(10,65,21))
 assert.deepEqual(b.target,p(10,65,27))
 assert.deepEqual(b.path,[b.start,b.target])
 assert.equal(b.distance,6);assert.equal(b.roadId,'street')
 assert.deepEqual(vp.project,old)
 const local=await auditDistrict(vp,{ids:['home']},undefined,true)
 assert.equal(local.stats.samples,9);assert.equal(local.stats.visited,0)
 assert.equal(local.buildings[0].distance,null)
 assert.equal(local.entryOnly,true)
 assert.equal((await auditDistrict(ctx([home,{...street,points:[p(-50,64,26),p(50,64,26)]}]),{ids:['home']})).buildings[0].distance,0)
})

test('entry diagnostics distinguish feet, head, missing support, overwritten door, and incomplete clearance',async()=>{
 for(const [x,y,z,state,code] of [
  [10,65,21,bricks,'ENTRY_BLOCKED'],[10,66,21,bricks,'ENTRY_BLOCKED'],[10,64,21,air,'ENTRY_UNSUPPORTED'],
  [10,66,19,bricks,'ENTRY_BLOCKED'],[10,66,20,air,'ENTRY_BLOCKED'],[10,65,20,'minecraft:iron_door','ENTRY_BLOCKED'],
  [10,64,21,'mod:unknown','UNKNOWN_COLLISION'],[10,65,21,'minecraft:oak_slab','UNKNOWN_COLLISION']
 ]){
  const r=await audit([one('change',x,y,z,state)])
  assert.equal(r.buildings[0].status,code==='UNKNOWN_COLLISION'?'unknown':'fail',state)
  const issue=r.issues[0]
  assert.equal(issue.code,code);assert.deepEqual(issue.at,p(x,y,z))
  assert.equal(issue.blockerId,'change');assert.equal(issue.source,'design')
  if(z<21)assert.ok(r.issues.some(i=>i.code==='OBJECT_OVERWRITE'&&i.previousId==='home'))
 }
 const shop={...home,style:'shop'},[a,b]=districtEntries(shop)
 const left=one('left',a.outside.x,65,21),right=one('right',b.outside.x,65,21,'mod:unknown')
 const partial=await auditDistrict(ctx([street,shop,left]),{ids:['home']})
 assert.equal(partial.buildings[0].status,'pass')
 assert.equal(partial.buildings[0].openWidth,1)
 assert.deepEqual(partial.buildings[0].start,b.outside)
 assert.equal(partial.issues[0].code,'ENTRY_PARTIAL')
 const mixed=await auditDistrict(ctx([street,shop,left,right]),{ids:['home']})
 assert.equal(mixed.buildings[0].status,'unknown')
 assert.equal(mixed.complete,false)
 assert.ok(!mixed.issues.some(i=>i.code==='ENTRY_BLOCKED'))
 const loading=await auditDistrict(ctx([street,{...home,style:'warehouse'}]),{ids:['home']})
 assert.equal(loading.buildings[0].openWidth,5)
})

test('offset entrances rotate about the unrotated footprint, including negative chunk seams',async()=>{
 for(const [rotation,x,z,dx,dz] of [[0,12,12,0,1],[90,0,12,-1,0],[180,8,0,0,-1],[270,12,8,1,0]]){
  const building={...home,x:-16,z:-16,rotation,doorOffset:2,depth:13}
  const at=p(x-16+dx,65,z-16+dz)
  assert.deepEqual(districtEntries(building)[0].outside,at)
  const r=await auditDistrict(ctx([building,one('block',at.x,at.y,at.z)]),{ids:['home']})
  assert.equal(r.buildings[0].status,'fail');assert.deepEqual(r.issues[0].at,at)
  assert.equal(r.issues[0].blockerId,'block')
 }
})

test('walk around gaps, never diagonally through corners or vertically onto a bridge',async()=>{
 const gap=shape('short',[9,65,22,11,65,22,bricks])
 const detour=await audit([gap],{includePath:true})
 assert.equal(detour.buildings[0].distance,8)
 assert.ok(detour.buildings[0].path.length>2)
 const sealed=shape('cage',[9,65,21,9,65,21,bricks],[11,65,21,11,65,21,bricks],[10,65,22,10,65,22,bricks])
 const r=await audit([sealed])
 assert.equal(r.buildings[0].status,'fail');assert.equal(r.issues[0].code,'NO_WALKABLE_PATH')
 const fence=shape('long',[-15,65,22,45,65,22,bricks])
 const edge=await audit([fence])
 assert.equal(edge.buildings[0].status,'unknown');assert.equal(edge.issues[0].code,'SEARCH_LIMIT')
 const bridge=makeRoad('overpass',[p(-50,67,32),p(50,67,32)])
 const above=await auditDistrict(ctx([bridge,home]),{ids:['home']})
 assert.equal(above.buildings[0].status,'unknown')
 assert.equal((await audit([bridge])).buildings[0].roadId,'street')
})

test('a straight stair can reach another level only with the correct direction and overhead clearance',async()=>{
 const raised={...street,points:[p(-50,65,32),p(50,65,32)]}
 const step=one('step',10,65,26,'minecraft:oak_stairs[facing=south]')
 const check=(...extra)=>auditDistrict(ctx([home,raised,...extra]),{ids:['home']})
 const r=await check(step)
 assert.equal(r.buildings[0].distance,6);assert.deepEqual(r.buildings[0].target,p(10,66,27))
 assert.equal((await check(one('step',10,65,26,'minecraft:oak_stairs[facing=north]'))).summary.pass,0)
 assert.equal((await check(step,one('ceiling',10,67,25))).summary.pass,0)
 assert.equal((await check(one('step',10,65,26))).summary.pass,0)
})

test('the road observer sees only merged tops. Source, emission order, clipping and junctions stay unchanged',async()=>{
 const crossing=makeRoad('cross',[p(10,64,10),p(10,64,50)],{lamps:true})
 const lonely=makeRoad('lonely',[p(-60,66,13),p(60,66,13)],{lamps:true,sidewalk:0,foundation:2})
 function capture(observe,b){
  const list=[],tops=[]
  const emit=(...args)=>list.push(args)
  emit.source=id=>list.push(id)
  if(observe)emit.roadSurface=top=>tops.push(top)
  generate([street,crossing,lonely],emit,b)
  return {list,tops}
 }
 const block=box(-16,64,0,15,68,31)
 const {list,tops}=capture(true,block)
 assert.deepEqual(list,capture(false,block).list)
 const full=capture(true),order=(a,b)=>a.y-b.y||a.z-b.z||a.x-b.x
 assert.deepEqual(full.list,capture(false).list)
 // A wider request visits a different set of raster tiles in tile order.
 assert.deepEqual(tops.toSorted(order),full.tops.filter(({x,y,z})=>x>=-16&&x<16&&y>=64&&y<=68&&z>=0&&z<32).sort(order))
 assert.equal(tops.find(s=>s.x===10&&s.y===64&&s.z===27).kind,'lane')
 assert.ok(tops.some(s=>s.kind==='lamp_base'))
 assert.ok(tops.filter(s=>s.roadId==='lonely').every(s=>s.kind!=='sidewalk'))
 const none=await auditDistrict(ctx([home,{...street,lamps:true,sidewalk:0}]),{ids:['home']})
 assert.equal(none.buildings[0].status,'not_applicable');assert.equal(none.issues[0].code,'NO_SIDEWALK_TARGET')
 const overwritten=await audit([one('paint',10,64,27,'minecraft:smooth_stone')])
 assert.equal(overwritten.buildings[0].distance,7)
 assert.ok(overwritten.issues.some(i=>i.code==='SIDEWALK_OCCUPIED'&&i.roadId==='street'&&i.blockerId==='paint'))
})

test('unknown chunks are never proof of access. An unrelated missing chunk need not invalidate a known path',async()=>{
 const vp=ctx(objects,world())
 const corrupt=chunk(0,1)
 corrupt.sections[0].blocks[5*16+10]=65535
 for(const broken of [null,{error:'SECRET'},{...chunk(0,1),partial:true},chunk(2,1),{...chunk(0,1),sections:undefined},corrupt]){
  vp.readChunks=async coords=>coords.map(([x,z])=>x===0&&z===1?broken:chunk(x,z))
  const r=await auditDistrict(vp,{ids:['home']})
  assert.equal(r.summary.unknown,1);assert.equal(r.stats.missingChunks,1)
  assert.equal(r.issues[0].code,'UNKNOWN_CHUNK');assert.doesNotMatch(JSON.stringify(r),/SECRET/)
 }
 vp.readChunks=async coords=>coords.map(([x,z])=>x<0?null:chunk(x,z))
 const mixed=await auditDistrict(vp,{ids:['home']})
 assert.equal(mixed.summary.pass,1);assert.equal(mixed.complete,false)
 const [gap]=mixed.issues.filter(i=>i.code==='UNKNOWN_CHUNK')
 assert.equal(gap.buildingId,'home')
 assert.equal(gap.entryKey,undefined)
 assert.deepEqual(gap.at,p(-6,60,5))
 assert.equal(gap.source,'unknown')
 const offline=ctx(objects,undefined,{world:{path:'SECRET'}})
 await assert.rejects(auditDistrict(offline,{ids:['home']}),/离线/)
})

test('history, protected ground, explicit air, hidden and manual layers match combined point samples',async()=>{
 for(const status of ['applied','pending']){
  const patch={ids:['old'],status,palette:[stone,air],changes:[[10,65,21,0,1,0,0]]}
  const zone={...box(11,65,21),id:'zone'}
  const items=[...objects,{...one('brush',12,65,21,air),manual:true},one('draft',12,65,21),
   one('ignored',11,65,21),{...one('hidden',13,65,21),hidden:true}]
  const vp=ctx(items,world(),{patches:[patch],zones:[zone]}),original=chunk(0,1)
  original.sections[0].blocks[256+5*16+10]=1
  original.blockEntities.push({x:11,y:65,z:21,id:'SECRET',nbt:{secret:'SECRET'}})
  vp.readChunks=async()=>[original]
  const sampler=districtSampler(vp),[grid]=await sampler.sample([box(10,64,21,13,66,21)])
  await sampler.overlay(grid)
  assert.equal(original.sections[0].blocks[256+5*16+10],1)
  vp.readChunks=async()=>[structuredClone(original)]
  const points=[10,11,12,13].map(x=>[x,65,21])
  const {blocks}=await readAgentBlocks(vp,{points})
  for(const [i,point] of points.entries()){
   const {x,y,z,...sample}=blocks[i],{previousId,...actual}=grid.get(...point)
   assert.deepEqual(actual,sample)
  }
  assert.equal(grid.get(10,65,21).source,'restored')
  assert.equal(grid.get(12,65,21).previousId,'draft')
  assert.doesNotMatch(JSON.stringify(grid.cells),/SECRET|hidden|ignored/)
 }
})

test('area, multiple buildings and static designs keep their own statuses and respect request caps',async()=>{
 const other={...home,id:'other',x:25}
 const vp=ctx([...objects,other,wall])
 const report=await auditDistrict(vp,{area:box(10,65,20,35,65,20)})
 assert.deepEqual(report.summary,{pass:1,fail:1,not_applicable:0,unknown:0})
 assert.deepEqual(report.buildings.map(b=>b.id),['home','other'])
 const landing=await auditDistrict(vp,{area:box(10,65,21)})
 assert.equal(landing.buildings[0].id,'home')
 assert.equal(landing.summary.fail,1)
 assert.equal((await auditDistrict(vp,{area:box(100,65,100)})).issues[0].code,'NO_ENTRY_METADATA')
 assert.equal((await auditDistrict(vp,{ids:['wall']})).issues[0].code,'NO_ENTRY_METADATA')
 assert.equal((await auditDistrict(ctx([home,wall]),{ids:['home']})).summary.fail,1)
 for(const bad of [{},{ids:[]},{area:box(0,0,0),ids:['home']},{ids:['x']},{ids:['home'],radius:65},
  {ids:['home'],includePath:'true'},{ids:['home'],planId:'bad'},{area:box(0,0,0,-1,1,1)}])
  await assert.rejects(auditDistrict(vp,bad))
 const many=Array.from({length:33},(_,i)=>({...home,id:'b'+i,x:i*200}))
 const huge=ctx(many)
 await assert.rejects(auditDistrict(huge,{area:box(0,0,0,10000,99,99)}),/32/)
 const limited=await auditDistrict(huge,{ids:many.slice(0,4).map(b=>b.id),radius:64})
 assert.equal(limited.buildings.length,4);assert.equal(limited.summary.unknown,2)
 assert.ok(limited.stats.samples<=500000);assert.ok(limited.issues.some(i=>i.code==='SEARCH_LIMIT'))
 assert.equal((await auditDistrict(vp,{ids:['other']})).summary.pass,1)
})

test('overlapping windows reuse detailed chunks, abort and stale-world checks run after IO',async()=>{
 const vp=ctx([...objects,{...home,id:'upper',y:100}],world())
 const seen=new Set()
 vp.readChunks=async(coords,detail)=>{
  assert.ok(detail&&coords.length<=8)
  return coords.map(c=>{
   assert.ok(!seen.has(c.join()))
   seen.add(c.join())
   return chunk(...c)
  })
 }
 const result=await auditDistrict(vp,{ids:['home','upper']})
 assert.equal(result.stats.chunks,seen.size);assert.equal(seen.size,9)
 const stop=new AbortController()
 vp.readChunks=async()=>{stop.abort();return []}
 await assert.rejects(auditDistrict(vp,{ids:['home']},stop.signal),{name:'AbortError'})
 vp.readChunks=async()=>{vp.world.serial++;return []}
 await assert.rejects(auditDistrict(vp,{ids:['home']}),/已变化/)
 vp.original=true
 await assert.rejects(auditDistrict(vp,{ids:['home']}),/原存档/)
})
