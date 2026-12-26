// node --test tests/curve.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import {fileURLToPath} from 'node:url'
import {buildSync} from 'esbuild'

const built=buildSync({
 stdin:{loader:'ts',resolveDir:fileURLToPath(new URL('..',import.meta.url)),contents:`
  export {roundCorner} from './src/curve.ts'
  export {makeRoad} from './engine/model.ts'
  export {generateRoads} from './engine/roads.ts'
  export {valid} from './src/model.ts'
 `},
 platform:'node',format:'esm',target:'node20',bundle:true,write:false
})
const {roundCorner,makeRoad,valid,generateRoads}=await import(
 'data:text/javascript;base64,'+Buffer.from(built.outputFiles[0].contents).toString('base64'))
const p=(x,z,y=64)=>({x,y,z})
const route=(...ps)=>makeRoad('route',ps,{width:1,sidewalk:0,markings:false,material:'city:paving'})
const turn=(a,b,c)=>(b.x-a.x)*(c.z-b.z)-(b.z-a.z)*(c.x-b.x)
const xz=q=>q.x+','+q.z

function verify(original,i,result){
 const {road,node,radius}=result,ps=road.points,end=ps.length-(original.points.length-i-1)
 assert.equal(valid(road),road)
 assert.notEqual(road,original)
 assert.deepEqual({...road,points:[]},{...original,points:[]})
 assert.ok(Number.isFinite(radius)&&radius>=1)
 assert.ok(node>=i&&node<end&&ps[node].y===original.points[i].y)
 assert.deepEqual(ps.slice(0,i),original.points.slice(0,i))
 assert.deepEqual(ps.slice(end),original.points.slice(i+1))
 const local=ps.slice(i-1,end+1),direction=Math.sign(turn(...original.points.slice(i-1,i+2)))
 assert.equal(new Set(local.map(xz)).size,local.length)
 assert.ok(local.length<=259)
 for(let j=1;j<local.length-1;j++){
  assert.notEqual(xz(local[j]),xz(original.points[i]))
  assert.ok(direction*turn(local[j-1],local[j],local[j+1])>=0,'snapping introduced a reverse bend')
 }
}

test('only the selected corner changes, with a true 90° arc and editable summit',()=>{
 const r=route(p(-60,-30,37),p(-40,0,40),p(0,0,64),p(0,30,95),p(4,50,100))
 const before=structuredClone(r)
 r.points.forEach(Object.freeze)
 Object.freeze(r.points);Object.freeze(r)
 const changed=roundCorner(r,2,10,[r])
 verify(r,2,changed)
 assert.deepEqual(r,before)
 assert.equal(changed.radius,10)
 assert.equal(changed.node,4)
 assert.deepEqual(changed.road.points.slice(2,-2),[
  p(-10,0,58),p(-6,1,61),p(-3,3,64),p(-1,6,69),p(0,10,74)
 ])
 assert.equal(changed.road.points[1],r.points[1])
 assert.equal(changed.road.points.at(-2),r.points.at(-2))
})

test('fits to the shorter leg, removing coincident tangencies but preserving both endpoints',()=>{
 const r=route(p(10,10),p(10,19),p(-21,19))
 const fit=roundCorner(r,1,80,[])
 verify(r,1,fit)
 assert.equal(fit.radius,9)
 assert.deepEqual(fit,roundCorner(r,1,9,[]))
 assert.deepEqual(fit.road.points[fit.node],p(7,16))
 assert.deepEqual(fit.road.points.at(-2),p(1,19))
 const small=route(p(-3,0),p(0,0),p(0,3))
 const cut=roundCorner(small,1,100,[])
 verify(small,1,cut)
 assert.equal(cut.radius,3)
 assert.deepEqual(cut.road.points,[p(-3,0),p(-1,1),p(0,3)])
})

test('an acute inside angle consumes more tangent length than its radius',()=>{
 const r=route(p(-90,0),p(0,0),p(-45,60))
 const cut=roundCorner(r,1,16,[])
 verify(r,1,cut)
 assert.deepEqual(cut.road.points[1],p(-32,0))
 assert.deepEqual(cut.road.points.at(-2),p(-19,26))
 for(const q of cut.road.points.slice(1,-1))assert.ok(Math.abs(Math.hypot(q.x+32,q.z-16)-16)<=Math.SQRT1_2)
 const capped=roundCorner(r,1,5000,[])
 assert.equal(capped.radius,37.5)
 verify(r,1,capped)
})

test('height interpolation keeps crests, valleys and exact half-height rounding',()=>{
 for(const [outside,inside,y] of [[-15,35,21],[35,-15,0]]){
  const r=route(p(-100,0,outside),p(0,0,inside),p(0,-100,outside))
  const change=roundCorner(r,1,29,[])
  verify(r,1,change)
  const {road:{points:ps},node}=change
  assert.equal(ps[1].y,y)
  assert.equal(ps.at(-2).y,y)
  for(let i=1;i<ps.length;i++){
   const slope=(inside-outside)*(i<=node?1:-1)
   assert.ok(slope*(ps[i].y-ps[i-1].y)>=0)
  }
 }
})

test('opposite turns, fractional radii, remote negative coordinates and traversal reversal are stable',()=>{
 for(const sign of [-1,1]){
  const r=route(p(-68,0,24),p(0,0,45),p(0,sign*75,52))
  const change=roundCorner(r,1,17.5,[])
  verify(r,1,change)
  const translate=q=>p(q.x-29_000_000,q.z-28_000_000,q.y)
  const shifted=roundCorner(route(...r.points.map(translate)),1,17.5,[])
  assert.deepEqual(shifted.road.points,change.road.points.map(translate))
  const reversed=roundCorner(route(...r.points.toReversed()),1,17.5,[])
  assert.deepEqual(reversed.road.points,change.road.points.toReversed())
  assert.equal(reversed.node,change.road.points.length-1-change.node)
 }
})

test('a shared XYZ control point is protected even on a hidden road; grade-separated crossings are allowed',()=>{
 const road=route(p(-25,0),p(0,0),p(0,30))
 const other=makeRoad('other',[p(1,-5),p(0,0),p(7,12)])
 const before=structuredClone(road)
 assert.throws(()=>roundCorner(road,1,12,[road,{...other,hidden:true}]),/相连/)
 assert.deepEqual(road,before)
 const overpass={...other,points:other.points.map(pt=>({...pt,y:78}))}
 const spur=makeRoad('spur',[p(0,30),p(15,30)])
 verify(road,1,roundCorner(road,1,12,[road,overpass,spur]))
 assert.throws(()=>roundCorner({...road,locked:true},1,12,[]),/解锁/)
})

test('degenerate or unrepresentable curves report Chinese errors instead of producing unusable points',()=>{
 const r=route(p(-12,0),p(0,0),p(0,12))
 for(const i of [0,2,-1,4,1.5,NaN])assert.throws(()=>roundCorner(r,i,10,[]),/路点/)
 for(const radius of [-1,0,.5,Infinity,NaN])assert.throws(()=>roundCorner(r,1,radius,[]),/半径/)
 assert.throws(()=>roundCorner(r,1,1,[]),/半径太小/)
 for(const [end,why] of [
  [p(40,0),/直线/],[p(150,1),/接近直线/],[p(-20,0),/掉头/],
  [p(-90,1),/掉头/],[p(0,0),/重合/],[p(0,1),/过短/]
 ]){
  const line=route(p(-100,0),p(0,0),end)
  assert.throws(()=>roundCorner(line,1,40000,[]),why)
 }
})

test('a one-block-wide fillet still produces a connected road raster',()=>{
 const r=route(p(-65,0),p(0,0),p(0,69))
 const changed=roundCorner(r,1,56,[])
 const cells=new Set()
 generateRoads([changed.road],(x,_y,z)=>cells.add(x+','+z))
 const open=[[-65,0]]
 cells.delete('-65,0')
 while(open.length){
  const [x,z]=open.pop()
  for(const q of [[x+1,z],[x-1,z],[x,z+1],[x,z-1]])if(cells.delete(q.join(',')))open.push(q)
 }
 assert.equal(cells.size,0)
})

test('sampling has a fixed local cap and never silently discards external nodes to fit a full road',()=>{
 const r=route(p(-29_000_000,0),p(0,0),p(0,29_000_000))
 const giant=roundCorner(r,1,Number.MAX_VALUE,[])
 verify(r,1,giant)
 assert.equal(giant.radius,29_000_000)
 assert.ok(giant.road.points.length<=259)
 const ps=Array.from({length:32767},(_,i)=>p((i-32766)*10,0))
 ps.push(p(0,40))
 const full={...r,points:ps}
 assert.throws(()=>roundCorner(full,32766,8,[]),/32768/)
 assert.equal(full.points.length,32768)
})

test('seeded oblique fillets stay on the fitted circle, monotone in grade and free of reverse kinks',()=>{
 let seed=984,success=0
 const roll=n=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)%n)
 for(let k=0;k<300;k++){
  const a=p(roll(801)-400,roll(801)-400,-80),b=p(0,0),c=p(roll(801)-400,roll(801)-400,120)
  const r=route(a,b,c),desired=roll(150)+2
  let change
  try{change=roundCorner(r,1,desired,[])}
  catch(e){assert.match(e.message,/掉头|直线|太小|过短|太短|取整|重合/);continue}
  success++
  verify(r,1,change)
  const cut=change.road.points,rad=change.radius
  assert.ok(rad<=desired)
  const v=turn(a,b,c),angle=Math.atan2(Math.abs(v),-(a.x*c.x+a.z*c.z))
  const trim=rad*Math.tan(angle/2),sign=Math.sign(v),len=Math.hypot(a.x,a.z)
  const ox=(a.x*trim+sign*a.z*rad)/len,oz=(a.z*trim-sign*a.x*rad)/len
  for(const q of cut.slice(1,-1)){
   const error=Math.abs(Math.hypot(q.x-ox,q.z-oz)-rad)
   assert.ok(error<=Math.SQRT1_2+1e-6)
  }
  for(let i=1;i<cut.length;i++)assert.ok(cut[i].y>=cut[i-1].y)
  const reverse=roundCorner(route(c,b,a),1,desired,[])
  assert.deepEqual(reverse.road.points,cut.toReversed())
 }
 assert.ok(success>230)
})
