// node --test tests/spatial.test.mjs  (includes local CPU/patch-size benchmark)
import {strict as assert} from 'node:assert'
import {test} from 'node:test'
import {fileURLToPath} from 'node:url'
import {performance} from 'node:perf_hooks'
import {serialize} from 'node:v8'
import {buildSync} from 'esbuild'

const bundle=buildSync({
 stdin:{loader:'ts',resolveDir:fileURLToPath(new URL('../',import.meta.url)),contents:`
  export * from './src/spatial.ts'
  export {makeBuilding,makePrefab,makeRoad,generate} from './engine/index.ts'
  export {bounds,shift} from './src/model.ts'
 `},
 write:false,bundle:true,platform:'node',format:'esm',target:'node20'
})
const {SceneIndex,sceneDelta,applyDelta,makeBuilding,makePrefab,makeRoad,generate,bounds,shift}=
 await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].contents).toString('base64'))

const point=(x,z,y=64)=>({x,y,z})
const box=(x,z,w=1,d=w)=>({minX:x,minZ:z,maxX:x+w-1,maxZ:z+d-1})
const world={minX:-Infinity,minZ:-Infinity,maxX:Infinity,maxZ:Infinity}
const template={name:'窗',width:8,height:1,depth:3,blocks:[0,0],palette:['mod:glass'],warnings:[]}
const terrain=(id,x,z,width=8,depth=4)=>({id,name:id,kind:'terrain',x,y:64,z,width,depth,
 min:-24,max:78,sea:64,material:'minecraft:grass_block',water:true,invert:false,heights:new Uint16Array(width*depth)})
const intersects=(b,q)=>b.minX<=q.maxX&&b.maxX>=q.minX&&b.minZ<=q.maxZ&&b.maxZ>=q.minZ
const rng=seed=>n=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)%n)

function compare(index,items,q,expected=items.filter(o=>intersects(bounds(o),q))){
 const got=index.query(q)
 assert.deepEqual(got.map(o=>o.id),expected.map(o=>o.id),JSON.stringify(q))
 for(let j=0;j<got.length;j++)assert.equal(got[j],expected[j])
}

test('inclusive footprints, hidden objects, rotations and negative bucket boundaries',()=>{
 const items=[
  {...makeBuilding('A',-32,64,-64,{width:65,depth:16,rotation:90}),hidden:true},
  {...makePrefab('P',-32,64,-1,template,{rotation:270}),locked:true},
  terrain('T',-32,0,65,3),
  makeRoad('R',[point(-500,0),point(500,0)],{width:4,sidewalk:0})
 ]
 const index=new SceneIndex()
 assert.deepEqual(index.query(world),[])
 index.replace(items)
 for(const x of [-501,-500,-33,-32,-31,-30,-29,-17,-16,-1,0,32,33,501])
  for(const z of [-64,-1,0,1,2,3,6,7])compare(index,items,box(x,z))
 compare(index,items,world)
 assert.deepEqual(index.query(box(0,0,0)),[])
 const reordered=[items[2],items[0],items[3],items[1]]
 index.replace(reordered)
 compare(index,reordered,box(-32,0))
 index.replace([])
 assert.deepEqual(index.query(world),[])
})

test('replacements reuse untouched geometry and purge removed and moved entries',()=>{
 let reads=0
 const guarded=new Proxy(makeBuilding('guard',0,64,0),{get(o,k){
  if(k==='x'||k==='width')reads++
  return o[k]
 }})
 const road=makeRoad('road',[point(-300,-100),point(400,-100)])
 const points=new Proxy(road.points,{get(o,k){reads++;return o[k]}})
 const a={...road,points},b=makePrefab('p',0,65,0,template)
 const index=new SceneIndex([a,guarded,b])
 assert.ok(reads>0)
 reads=0
 const updated={...a,hidden:true},moved=shift(b,200,0,200)
 index.replace([moved,guarded,updated])
 assert.deepEqual(index.query(box(0,0)).map(o=>o.id),['guard'])
 assert.equal(index.query(box(200,200))[0],moved)
 assert.equal(index.query(box(-1,-100))[0],updated)
 assert.equal(reads,0)
 index.replace([guarded])
 assert.equal(index.query(box(200,200)).length,0)
 assert.equal(index.query(box(-1,-100)).length,0)
 assert.equal(reads,0)
})

test('wide overviews and sparse coordinates do not walk empty space or overflow packed keys',()=>{
 const far=2**42
 const items=[{...makeBuilding('A',0,64,0),x:-far,z:far},
  {...makePrefab('B',0,65,0,template),x:far,z:far},
  {...makeRoad('D',[]),points:[point(-far,-far),point(far,far)]},
  {...makeRoad('S',[]),points:[point(-far,far+40),point(far,-far+40)]},
  {...terrain('land',-far,-far),width:2*far+1,depth:2*far+1}]
 const index=new SceneIndex(items)
 compare(index,items,box(-far,far),[items[0],items[4]])
 compare(index,items,box(far,far),[items[1],items[2],items[4]])
 compare(index,items,box(0,0),[items[2],items[4]])
 compare(index,items,box(20,20),items.slice(2))
 compare(index,items,box(-1e25,-1e25,2e25),items)
 compare(index,items,world,items)
 assert.deepEqual(index.query(box(2**54,2**54,1e10)),[])
})

test('short mixed footprints match a linear bounds scan across sparse and dense views',()=>{
 const roll=rng(81173)
 const items=Array.from({length:2400},(_,i)=>{
  const id=String(i),x=roll(8000)-4000,z=roll(8000)-4000,rotation=roll(4)*90
  if(i%4===0)return makeBuilding(id,x,65,z,{width:roll(501)+11,depth:roll(200)+11,rotation})
  if(i%4===1)return makeRoad(id,[point(x,z),point(x+roll(200),z-roll(200))],{width:1+roll(255),sidewalk:roll(65)})
  if(i%4===2)return terrain(id,x,z,roll(52)+1,roll(40)+1)
  return makePrefab(id,x,65,z,template,{rotation})
 })
 const index=new SceneIndex(items)
 const boxes=items.map(bounds)
 for(let i=0;i<500;i++){
  const q=box(roll(10000)-5000,roll(10000)-5000,roll(i%2?32:3300)+1,roll(i%3?128:6000)+1)
  compare(index,items,q,items.filter((_,j)=>intersects(boxes[j],q)))
 }
})

test('road strips never drop generated cells, including curves, wide sidewalks and freestanding lamps',()=>{
 const roll=rng(78238)
 let cells=0
 for(let t=0;t<52;t++){
  const points=[point(-500,-500),point(510,499),point(-450,503)]
  for(let i=0;i<6;i++)points.push(point(roll(3000)-1500,roll(3000)-1500))
  const road=makeRoad('r',points,{width:[1,2,7,12,64,255][t%6],sidewalk:[0,0,2,64][t%4],lamps:t%3!==0,lampSpacing:4})
  const index=new SceneIndex([road])
  assert.equal(index.query(world).length,1)
  for(let i=1;i<points.length;i++){
   const p=points[i-1],q=points[i],f=[0,.001,.5,.81,1][(i+t)%5]
   const region=box(Math.round(p.x+f*(q.x-p.x))-10,Math.round(p.z+f*(q.z-p.z))-10,21)
   generate([road],(x,y,z)=>{
    assert.equal(index.query(box(x,z))[0],road,'missed a generated road or lamp voxel')
    cells++
   },region)
  }
 }
 assert.ok(cells>25000)
 const path=makeRoad('snake',Array.from({length:32768},(_,i)=>point(i*4,(i%20)*3)))
 const index=new SceneIndex([path])
 for(let i=0;i<path.points.length;i+=31)assert.equal(index.query(box(path.points[i].x,path.points[i].z))[0],path)
 assert.deepEqual(index.query(world),[path])
})

test('dense arbitrary-slope roads match separate strip tests after bucket updates',()=>{
 const roll=rng(3903)
 const roads=Array.from({length:640},(_,i)=>{
  const x=29000000-roll(10000),z=13500000-roll(10000),offset=roll(400000)-200000
  const p=(a,b)=>i%2?point(a,b):point(b,a)
  const sign=i%3===0?1:-1
  return makeRoad('dense'+i,[p(-x,offset-sign*z),p(x,offset+sign*z)],{width:roll(200)+1,lamps:true})
 })
 const index=new SceneIndex(roads)
 function check(items){
  const single=items.map(o=>new SceneIndex([o]))
  for(let i=0;i<80;i++){
   const [a,b]=items[roll(items.length)].points,f=roll(20001)/20000
   const q=box(Math.floor(a.x*(1-f)+b.x*f),Math.floor(a.z*(1-f)+b.z*f),18)
   compare(index,items,q,items.filter((_,j)=>single[j].query(q).length))
  }
 }
 check(roads)
 const moved=roads.slice(0,500).reverse()
 moved[10]=shift(moved[10],89,0,44)
 index.replace(moved)
 check(moved)
})

test('worker snapshots share heavy assets through moves, copies, reorders and deletions',()=>{
 const land=terrain('H',0,0,1024,1024)
 land.heights[3]=62537
 const big={...template,width:256,depth:256,blocks:Array.from({length:131072},(_,i)=>i%2?0:i/2)}
 const prepared=[land,makePrefab('P',0,65,0,big),makeRoad('R',Array.from({length:32768},(_,i)=>point(i*2,i%58)))]
 const seed=sceneDelta(undefined,prepared),first=applyDelta([],structuredClone(seed))
 const next=[{...shift(prepared[1],4,2,4),mirror:true,rotation:180},shift(land,1,4,23),
  {...shift(prepared[1],-8,2,-4),id:'copy'},shift(prepared[2],-33,11,24)]
 const patch=sceneDelta(prepared,next)
 assert.ok(serialize(patch).length<2048)
 const updated=applyDelta(first,structuredClone(patch))
 assert.deepEqual(updated,next)
 assert.equal(updated[0].template,first[1].template)
 assert.equal(updated[2].template,first[1].template)
 assert.equal(updated[1].heights,first[0].heights)
 assert.notEqual(updated[3].points,first[2].points)
 assert.equal(updated[1].heights[3],62537)
 assert.equal(land.heights.byteLength,2**21)
 assert.equal(applyDelta(updated,sceneDelta(next,next)),updated)
 const swapped=[{...next[1],heights:land.heights.slice()},{...next[0],template}]
 swapped[0].heights[3]=222
 const last=applyDelta(updated,structuredClone(sceneDelta(next,swapped)))
 assert.deepEqual(last,swapped)
 assert.equal(updated[1].heights[3],62537)
 assert.deepEqual(applyDelta(last,sceneDelta(swapped,[])),[])
})

test('isolated road control points, insertions and metadata changes stay compact',()=>{
 const road=makeRoad('main',Array.from({length:32768},(_,i)=>point(i*3,i%24)))
 const old=structuredClone(road),ps=road.points
 const ends=ps.slice()
 for(const i of [0,2,9800,32767])ends[i]=point(i*3,-50)
 for(const points of [ps,ps.map(p=>({...p})),ends,ps.toSpliced(1024,0,point(80,90)),ps.toSpliced(12,2500)]){
  const next=[{...road,points,width:20,hidden:true}]
  const patch=sceneDelta([road],next)
  assert.ok(serialize(patch).length<1024)
  const result=applyDelta([old],structuredClone(patch))
  assert.deepEqual(result,next)
  if(points.length===ps.length)assert.equal(result[0].points[101],old.points[101])
 }
 for(const next of [
  [road,{...shift(road,4,0,4),id:'copy'}],
  [{...road,points:ps.slice(0,1025)},{...road,id:'split',points:ps.slice(1024)}]
 ]){
  const patch=sceneDelta([road],next)
  assert.ok(serialize(patch).length<1024)
  assert.deepEqual(applyDelta([old],structuredClone(patch)),next)
 }
 assert.deepEqual(old,road)
})

test('incremental worker and main indices agree through edits, undo, replacement, sorting and empty resets',()=>{
 const roll=rng(1432)
 let id=0
 function create(name=String(++id)){
  const x=roll(800)-400,z=roll(800)-400
  switch(roll(5)){
   case 0:return makePrefab(name,x,65,z,template)
   case 1:return makeBuilding(name,x,65,z)
   case 2:return terrain(name,x,z)
   default:return makeRoad(name,[point(x,z),point(x+20,z+2)])
  }
 }
 let list=Array.from({length:40},()=>create()),worker=structuredClone(list),undo=list
 const mainIndex=new SceneIndex(list),workerIndex=new SceneIndex(worker)
 for(let i=0;i<350;i++){
  const next=list.slice(),k=roll(next.length||1)
  if(!next.length)next.push(create())
  else switch(roll(10)){
   case 0:next.reverse();break
   case 1:next.splice(k,1);break
   case 2:next.splice(k,0,create());break
   case 3:next[k]=shift(next[k],-1,0,5);break
   case 4:next[k]={...next[k],hidden:!next[k].hidden};break
   case 5:next.splice(roll(next.length),0,next.splice(k,1)[0]);break
   case 6:next.push({...next[k],id:String(++id)});break
   case 7:next.splice(0,next.length,...undo);break
   case 8:next[k]=create(next[k].id);break
   case 9:next.splice(k,roll(4),create(),create());break
  }
  const patch=sceneDelta(list,next)
  const applied=applyDelta(worker,structuredClone(patch))
  assert.deepEqual(worker,list)
  assert.deepEqual(applied,next)
  mainIndex.replace(next);workerIndex.replace(applied)
  const query=i%4===0?world:box(roll(900)-450,roll(900)-450,200)
  compare(mainIndex,next,query)
  compare(workerIndex,applied,query)
  undo=list;list=next;worker=applied
 }
})

test('benchmark: local tile lookups and one-object worker update',t=>{
 const count=50000
 const scene=Array.from({length:count},(_,i)=>{
  const x=(i%250)*48-6000,z=Math.floor(i/250)*48-4800
  return i%2?makeBuilding('b'+i,x,65,z):makePrefab('p'+i,x,65,z,template)
 })
 const land=terrain('land',-512,-512,1024,1024)
 scene.push(land)
 const started=performance.now(),index=new SceneIndex(scene)
 const buildMs=performance.now()-started
 const boxes=scene.map(bounds)
 const queries=Array.from({length:128},(_,i)=>box((i%16-8)*16-1,(Math.floor(i/16)-4)*16-1,18))
 function median(fn,n){
  fn()
  const times=[]
  for(let i=0;i<n;i++){
   const start=performance.now()
   fn()
   times.push(performance.now()-start)
  }
  return times.sort((a,b)=>a-b)[Math.floor(n/2)]
 }
 function linear(){
  let hits=0
  for(const q of queries)for(const b of boxes)if(intersects(b,q))hits++
  return hits
 }
 function indexed(){
  let hits=0
  for(const q of queries)hits+=index.query(q).length
  return hits
 }
 assert.equal(indexed(),linear())
 const scan=median(linear,5),lookup=median(indexed,21)
 const extra=Array.from({length:2048},(_,i)=>{
  const dz=(i-1024)*32
  return makeRoad('r'+i,[point(-29000000,-13201000+dz),point(29000000,13201000+dz)])
 })
 const snake=makeRoad('S',Array.from({length:32768},(_,i)=>point((i-16384)*4,i%6)))
 const full=scene.concat(extra,snake)
 index.replace(full)
 const roadLookup=median(indexed,21)
 const edited=full.with(Math.floor(count/2),shift(full[Math.floor(count/2)],-3,0,1))
 const applyMs=median(()=>{index.replace(edited);index.replace(full)},15)/2
 const patch=sceneDelta(full,edited)
 const syncMs=median(()=>applyDelta(full,structuredClone(sceneDelta(full,edited))),15)
 assert.ok(serialize(patch).length<1024)
 t.diagnostic('50,001 objects, build '+buildMs.toFixed(2)+' ms. 128 local 18×18 queries, median '+
  lookup.toFixed(3)+' ms indexed vs '+scan.toFixed(2)+' ms cached linear bounds. With 2,048 transcontinental roads + 32,768 nodes '+
  roadLookup.toFixed(3)+' ms. Incremental replace '+applyMs.toFixed(3)+' ms, diff + clone + apply '+
  syncMs.toFixed(3)+' ms, '+serialize(patch).length+' B V8-serialized patch. CPU only.')
})
