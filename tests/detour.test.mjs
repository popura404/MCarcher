// node --test tests/detour.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import {fileURLToPath} from 'node:url'
import {buildSync} from 'esbuild'

const built=buildSync({
 stdin:{loader:'ts',resolveDir:fileURLToPath(new URL('..',import.meta.url)),contents:`
  export {detour} from './src/detour.ts'
  export {makeRoad} from './engine/model.ts'
  export {generateRoads} from './engine/roads.ts'
  export {valid} from './src/model.ts'
 `},
 platform:'node',format:'esm',target:'node20',bundle:true,write:false
})
const {detour,makeRoad,generateRoads,valid}=await import(
 'data:text/javascript;base64,'+Buffer.from(built.outputFiles[0].contents).toString('base64'))
const p=(x,z,y=64)=>({x,y,z})
const box=(minX,minZ,maxX=minX,maxZ=minZ)=>({minX,minZ,maxX,maxZ,minY:200,maxY:210})
const road=(a,b,options={})=>makeRoad('route',[a,b],{width:1,sidewalk:0,...options})
const length=(a,b)=>Math.hypot(b.x-a.x,b.z-a.z)
function verify(r,segment,points,boxes,gap,render=true){
 const a=r.points[segment],b=r.points[segment+1]
 assert.equal(points[0],a)
 assert.equal(points.at(-1),b)
 assert.equal(new Set(points.map(q=>q.x+','+q.z)).size,points.length)
 const arc=[0]
 for(let i=1;i<points.length;i++)arc.push(arc.at(-1)+length(points[i-1],points[i]))
 for(let i=1;i<points.length-1;i++){
  const q=points[i],expect=a.y+(b.y-a.y)*arc[i]/arc.at(-1)
  assert.ok(Math.abs(q.y-expect)<=.50000001,'grade must follow horizontal mileage')
  const u=points[i-1],v=points[i+1]
  assert.notEqual((q.x-u.x)*(v.z-q.z),(q.z-u.z)*(v.x-q.x),'redundant handle')
 }
 const changed={...r,points:r.points.slice(0,segment).concat(points,r.points.slice(segment+2))}
 assert.equal(valid(changed),changed)
 if(!render)return
 let cells=0
 generateRoads([{...r,points}],(x,_y,z,state)=>{
  cells++
  for(const b of boxes){
   if(x>=b.minX-gap&&x<=b.maxX+gap&&z>=b.minZ-gap&&z<=b.maxZ+gap)
    assert.fail('occupied a reserved cell '+[x,z,state]+' in '+JSON.stringify({r,points,b,gap}))
  }
 })
 assert.ok(cells>0)
}

test('only the chosen segment is replaced, preserving exact endpoint objects and untouched inputs',()=>{
 const r=makeRoad('main',[p(-80,10),p(-50,0,36),p(50,0,88),p(100,15)],{width:5,sidewalk:2})
 const boxes=[box(-8,-14,14,10)]
 const snapshot=structuredClone({r,boxes})
 r.points.forEach(Object.freeze)
 boxes.forEach(Object.freeze)
 Object.freeze(r.points);Object.freeze(boxes);Object.freeze(r)
 const changed=detour(r,1,boxes,2)
 assert.equal(changed.length,4)
 assert.ok(changed[1].z>0&&changed[2].z>0,'shorter side')
 verify(r,1,changed,boxes,2)
 assert.deepEqual(detour(r,0,boxes,2),r.points.slice(0,2))
 assert.deepEqual(detour(r,2,[],0),r.points.slice(2))
 assert.deepEqual({r,boxes},snapshot)
})

test('exact asymmetric even-width margins, free-standing lamps, sidewalks and reserved gap',()=>{
 for(const o of [
  {width:1,sidewalk:0},{width:4,sidewalk:0},{width:6,sidewalk:2},
  {width:4,sidewalk:0,lamps:true},{width:7,sidewalk:0,lamps:true},
  {width:5,sidewalk:3,lamps:true}
 ]){
  const r=road(p(-70,0),p(70,0),{...o,lampSpacing:4,foundation:2,clearance:5})
  const radius=o.width/2+Math.max(o.sidewalk,o.lamps?1:0)
  for(const gap of [0,2]){
   const positive=Math.floor(radius)+gap+1,negative= -Math.ceil(radius)-gap
   const clear=[box(-25,positive,25,positive),box(-30,negative,30,negative)]
   const straight=detour(r,0,clear,gap)
   assert.deepEqual(straight,r.points)
   verify(r,0,straight,clear,gap)
   for(const z of [positive-1,negative+1]){
    const obstacles=[box(-20,z,20,z)]
    const moved=detour(r,0,obstacles,gap)
    assert.ok(moved.length>2)
    verify(r,0,moved,obstacles,gap)
   }
  }
 }
})

test('diagonal one-cell roads avoid corner-touch cells, even when all obstacles are above the road',()=>{
 const r=road(p(-25,-25),p(25,25))
 const touch=[box(0,1)]
 let hit=false
 generateRoads([r],(x,_y,z)=>{if(x===0&&z===1)hit=true})
 assert.ok(hit)
 const changed=detour(r,0,touch,0)
 assert.ok(changed.length>2)
 verify(r,0,changed,touch,0)
 assert.deepEqual(detour(r,0,[box(0,2)],0),r.points)
})

test('an exact-width corridor fits, but a slot narrowed by one cell forces the outside route',()=>{
 for(const [width,sidewalk,lamps] of [[1,0,false],[4,2,true],[5,1,true],[4,0,true],[7,0,true]]){
  const r=road(p(-120,-4),p(120,-4),{width,sidewalk,lamps,lampSpacing:4})
  const gap=2,clearance=width+2*Math.max(sidewalk,lamps?1:0)+2*gap
  const barrier=box(-38,-130,38,0)
  const exact=[barrier,box(-38,clearance+1,38,135)]
  const through=detour(r,0,exact,gap)
  assert.ok(through.slice(1,-1).every(q=>q.z===Math.ceil(clearance/2)))
  verify(r,0,through,exact,gap)
  const tight=[barrier,box(-38,clearance,38,135)]
  const around=detour(r,0,tight,gap)
  assert.ok(around.some(q=>Math.abs(q.z)>130))
  verify(r,0,around,tight,gap)
 }
})

test('maximum road and sidewalk widths protect clipped voxel writes near the world border',()=>{
 const x=29_998_700,z=-29_998_700
 for(const [width,sidewalk] of [[255,64],[254,0],[254,64]]){
  const r=road(p(x-850,z-330,48),p(x+850,z+330,96),{width,sidewalk,lamps:true,lampSpacing:4})
  const obstacles=[box(x-143,z-121,x+110,z+167)]
  const gap=9,points=detour(r,0,obstacles,gap)
  assert.ok(points.length>=3)
  verify(r,0,points,obstacles,gap,false)
  for(const b of obstacles){
   const clip={minX:b.minX-gap,maxX:b.maxX+gap,minZ:b.minZ-gap,maxZ:b.maxZ+gap}
   let before=0,after=0
   generateRoads([r],()=>before++,clip)
   generateRoads([{...r,points}],()=>after++,clip)
   assert.ok(before>0)
   assert.equal(after,0)
  }
 }
})

test('route is stable across reversal, negative world coordinates and obstacle ordering',()=>{
 const r=road(p(-81,-42,-64),p(77,61,131),{width:6,sidewalk:2,lamps:true})
 const blocks=[box(-51,-9,-23,26),box(6,-15,13,37),box(40,29,56,70),box(21,-30,50,-20)]
 const path=detour(r,0,blocks,3)
 assert.ok(path.length>2&&path.length<=10)
 verify(r,0,path,blocks,3)
 assert.deepEqual(detour(r,0,blocks.toReversed(),3),path)
 assert.deepEqual(detour({...r,points:r.points.toReversed()},0,blocks,3),path.toReversed())
 const move=q=>p(q.x-29_000_000,q.z-28_000_000,q.y)
 const away={...r,points:r.points.map(move)}
 const far=blocks.map(b=>box(b.minX-29_000_000,b.minZ-28_000_000,b.maxX-29_000_000,b.maxZ-28_000_000))
 const translated=detour(away,0,far,3)
 assert.deepEqual(translated,path.map(move))
 verify(away,0,translated,far,3)
})

test('secondary blockers are discovered, with no shortcuts through overlapping or alternating walls',()=>{
 const r=road(p(-100,0,32),p(100,0,110),{width:5,sidewalk:1,lamps:true})
 const blocks=[box(-71,-160,-58,6),box(-64,-40,-51,13),
  box(-14,-11,-5,160),box(27,-160,33,6),box(54,-10,65,160),
  box(-55,14,-43,40),box(21,9,42,27),box(-3,-29,16,-15)]
 const path=detour(r,0,blocks,1)
 verify(r,0,path,blocks,1)
 assert.ok(path.some(q=>q.z>13)&&path.some(q=>q.z< -11))
 assert.deepEqual(detour(r,0,[...blocks,...blocks],1),path)
})

test('blocked endpoints, enclosed roads and world-edge barriers fail explicitly',()=>{
 const r=road(p(0,0),p(30,0),{width:3,sidewalk:2})
 for(const obstacle of [box(0,3),box(30,5),box(-3,-2,3,2)])
  assert.throws(()=>detour(r,0,[obstacle],2),/端点/)
 const ring=[box(-15,-15,15,-13),box(-15,13,15,15),box(-15,-15,-13,15),box(13,-15,15,15)]
 assert.throws(()=>detour(r,0,ring,0),/找不到/)
 assert.throws(()=>detour(r,0,[box(12,-100_000_000,15,100_000_000)],1),/找不到/)
 const edge=road(p(29_999_980,-100),p(29_999_980,100))
 const boxes=[box(29_999_950,-2,29_999_983,3)]
 const path=detour(edge,0,boxes,0)
 assert.ok(path.some(q=>q.x<29_999_950))
 verify(edge,0,path,boxes,0)
})

test('invalid selections, dimensions and resource exhaustion report Chinese errors',()=>{
 const r=road(p(0,0),p(3000,0))
 for(const i of [-1,1,.5,Infinity,NaN])assert.throws(()=>detour(r,i,[],0),/路段/)
 for(const gap of [-1,NaN,Infinity,1.5])assert.throws(()=>detour(r,0,[],gap),/净距/)
 for(const b of [null,box(1,3,0,6),box(Infinity,3),box(3,1.5)])assert.throws(()=>detour(r,0,[b],0),/障碍/)
 assert.throws(()=>detour({...r,locked:true},0,[],0),/解锁/)
 assert.throws(()=>detour({...r,width:0},0,[],0),/宽度/)
 assert.throws(()=>detour(r,0,Array(100001).fill(box(1,5)),0),/上限/)
 assert.throws(()=>detour(r,0,Array.from({length:400},(_,i)=>box(3+i*4,0)),0),/上限/)
 const full={...r,points:Array.from({length:32768},(_,i)=>p(i*10,0))}
 assert.throws(()=>detour(full,0,[box(5,0)],0),/32768/)
})

test('sparse world-scale segments and substantial town rows require no world-sized grid',t=>{
 const r=road(p(-29_000_000,-29_000_000),p(29_000_000,29_000_000),{width:9,sidewalk:2})
 const far=Array.from({length:50000},(_,i)=>box(-5_000_000+i,4_000_000))
 const blocks=[...far,box(-15,-15,15,15)]
 const start=performance.now()
 const path=detour(r,0,blocks,3)
 const middle=performance.now()
 assert.ok(path.length>2&&path.length<=4)
 verify(r,0,path,blocks,3,false)
 const row=Array.from({length:100},(_,i)=>box(i*18,-7,i*18+12,7))
 const avenue=road(p(-30,0),p(1830,0),{width:5,sidewalk:2})
 const around=detour(avenue,0,row,2)
 const stop=performance.now()
 assert.equal(around.length,4)
 verify(avenue,0,around,row,2)
 t.diagnostic('50k remote boxes: '+(middle-start).toFixed(2)+' ms, 100 active buildings: '+(stop-middle).toFixed(2)+' ms')
 assert.ok(stop-start<3000)
})

test('seeded oblique paths stay clear in the actual raster including lamps and all excavation writes',()=>{
 let seed=104
 function rand(n){seed=(Math.imul(1664525,seed)+1013904223)>>>0;return seed%n}
 for(let i=0;i<120;i++){
  const r=road(p(-56,rand(101)-50,90),p(56,rand(101)-50,54),
   {width:1+rand(13),lamps:i%3!==0,lampSpacing:4,sidewalk:i%2?0:rand(5),clearance:1,foundation:1})
  const z=Math.round((r.points[0].z+r.points[1].z)/2)
  const blocks=[box(-1,z-1,1,z+1)]
  for(let j=0;j<3;j++){
   const x=rand(54)-30,z=rand(70)-35
   blocks.push(box(x,z,x+rand(8),z+rand(13)))
  }
  const gap=rand(4),path=detour(r,0,blocks,gap)
  assert.ok(path.length>2)
  verify(r,0,path,blocks,gap)
 }
})
