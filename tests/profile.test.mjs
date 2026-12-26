// node --test tests/profile.test.mjs
import assert from 'node:assert/strict'
import test from 'node:test'
import {fileURLToPath} from 'node:url'
import {buildSync} from 'esbuild'
const bundled=buildSync({
  stdin:{loader:'ts',resolveDir:fileURLToPath(new URL('..',import.meta.url)),contents:
    "export * from './src/profile.ts';export {makeRoad} from './engine/model.ts';export {generateRoads} from './engine/roads.ts';"},
  bundle:true,write:false,platform:'node',format:'esm',target:'node20'
})
const {analyzeRoad,PROFILE_LIMIT,makeRoad,generateRoads}=await import(
  'data:text/javascript;base64,'+Buffer.from(bundled.outputFiles[0].contents).toString('base64'))

const point=(x,z=0,y=64)=>({x,y,z})
const road=(...points)=>makeRoad('test',points,{width:1,markings:false,sidewalk:0})
const heights=fn=>async coordinates=>coordinates.map(({x,z})=>fn(x,z))
const xz=({x,z})=>[x,z]

function invariants(profile,original,limit){
  const {points,samples}=profile
  assert.ok(points.length>=2&&points.length<=32768)
  assert.ok(samples.length>=2&&samples.length<=PROFILE_LIMIT)
  assert.deepEqual(xz(points[0]),xz(original.points[0]))
  assert.deepEqual(xz(points.at(-1)),xz(original.points.at(-1)))
  assert.equal(samples[0].distance,0)
  assert.equal(samples.at(-1).distance,profile.length)
  let peak=0
  for(const [i,p] of points.entries()){
    assert.ok([p.x,p.y,p.z].every(Number.isInteger))
    assert.ok(Math.abs(p.y)<=4096&&Math.abs(p.x)<=29999983&&Math.abs(p.z)<=29999983)
    if(i){
      const q=points[i-1],run=Math.hypot(p.x-q.x,p.z-q.z)
      assert.ok(run>0)
      peak=Math.max(peak,Math.abs(p.y-q.y)/run)
    }
  }
  assert.equal(profile.peakSlope,peak)
  if(profile.canApply)assert.ok(peak<=limit,'expected slope <= '+limit+', got '+peak)
  let missing=0,cut=0,fill=0
  for(const [i,p] of samples.entries()){
    assert.ok([p.x,p.z,p.current,p.suggested].every(Number.isInteger))
    if(i)assert.ok(p.distance>samples[i-1].distance)
    if(p.ground===null)missing++
    else{
      cut=Math.max(cut,p.ground-p.suggested)
      fill=Math.max(fill,p.suggested-p.ground)
    }
  }
  assert.equal(profile.maxCut,cut)
  assert.equal(profile.maxFill,fill)
  assert.equal(profile.missing,missing)
}

test('integer profile follows a hill and agrees with actual road rasterization',async()=>{
  const r=road(point(-32,-17,42),point(32,-17,42))
  const before=structuredClone(r)
  const profile=await analyzeRoad(r,heights(x=>60+Math.round((32-Math.abs(x))/8)))
  assert.ok(profile.canApply)
  assert.deepEqual(profile.points,[point(-32,-17,60),point(0,-17,64),point(32,-17,60)])
  assert.equal(profile.maxCut+profile.maxFill,0)
  assert.deepEqual(r,before)
  const surface=new Map()
  generateRoads([{...r,points:profile.points}],(x,y,z)=>surface.set([x,z].join(),y))
  for(const s of profile.samples){
    assert.equal(s.current,42)
    assert.equal(s.suggested,surface.get([s.x,s.z].join()))
  }
  invariants(profile,r,1/8)
})

test('a diagonal, a bend and a return leg keep plan geometry and true horizontal mileage',async()=>{
  const r=road(point(-20,-13,-7),point(-17,-9,3),point(8,-9,4),point(8,-25,4))
  const profile=await analyzeRoad(r,heights(()=>55))
  assert.equal(profile.length,5+25+16)
  assert.deepEqual(profile.points,r.points.map(p=>({...p,y:55})))
  const bend=profile.samples.find(p=>p.distance===5)
  assert.deepEqual(xz(bend),[-17,-9])
  assert.equal(bend.current,3)
  assert.equal(profile.peakSlope,0)
  invariants(profile,r,1/8)
})

test('short collinear handles do not prevent a legal ramp, and short bends remain intact',async()=>{
  const r=road(...Array.from({length:33},(_,i)=>point(i)))
  const profile=await analyzeRoad(r,heights(x=>64+Math.round(x/8)))
  assert.deepEqual(profile.points,[point(0),point(32,0,68)])
  invariants(profile,r,1/8)
  const tiny=road(point(0),point(7),point(7,7))
  const tight=await analyzeRoad(tiny,heights((x,z)=>30+x+z))
  assert.equal(tight.peakSlope,0)
  assert.deepEqual(tight.points.map(xz),tiny.points.map(xz))
  assert.equal(tight.maxCut,7)
  assert.equal(tight.maxFill,7)
})

test('missing data stay visible, are excluded from cut/fill and are never treated as Y=0',async()=>{
  const r=road(point(-32,0,12),point(32,0,12))
  const profile=await analyzeRoad(r,heights(x=>x===-32?96:x===32?104:null))
  assert.equal(profile.missing,profile.samples.length-2)
  assert.equal(profile.samples[32].ground,null)
  assert.equal(profile.samples[32].suggested,100)
  assert.equal(profile.maxCut+profile.maxFill,0)
  assert.ok(profile.warnings.length>0)
  invariants(profile,r,1/8)
  const invalid=await analyzeRoad(r,heights(x=>[null,NaN,Infinity,-32768][Math.abs(x)%4]))
  assert.equal(invalid.canApply,false)
  assert.equal(invalid.missing,invalid.samples.length)
  assert.deepEqual(invalid.points,r.points)
  assert.notEqual(invalid.points[0],r.points[0])
  assert.ok(invalid.warnings.length>0)
})

test('a zero-grade design balances excavation and embankment on the measured centerline',async()=>{
  const r=road(point(-8),point(8))
  const profile=await analyzeRoad(r,heights(x=>x<0?52:68),0)
  assert.deepEqual(profile.points,[point(-8,0,60),point(8,0,60)])
  assert.equal(profile.maxCut,8)
  assert.equal(profile.maxFill,8)
  assert.ok(profile.warnings.some(v=>v.includes('挖')))
  assert.ok(profile.warnings.some(v=>v.includes('填')))
  invariants(profile,r,0)
})

test('a closed loop queries each location once, closes at a common elevation and keeps corners',async()=>{
  const r=road(point(0),point(-32),point(-32,-32),point(0,-32),point(0))
  let calls=0
  const p=await analyzeRoad(r,async positions=>{
    calls++
    assert.equal(new Set(positions.map(v=>xz(v).join())).size,positions.length)
    return positions.map(({x,z})=>x===0&&z===0?null:x===0?180:40)
  })
  assert.equal(calls,1)
  assert.equal(p.missing,2)
  assert.deepEqual(p.points[0],p.points.at(-1))
  for(const corner of r.points)assert.ok(p.points.some(q=>q.x===corner.x&&q.z===corner.z))
  invariants(p,r,1/8)
})

test('a world-spanning road uses at most 1024 samples and snapshots before awaiting the world',async()=>{
  const r=road(point(-29999983,29999983),point(29999983,-29999983))
  const original=structuredClone(r)
  let requested=0
  const p=await analyzeRoad(r,async positions=>{
    requested+=positions.length
    r.points[0].x=0
    return positions.map(({x})=>x>0?70:55)
  })
  assert.equal(requested,PROFILE_LIMIT)
  assert.ok(p.warnings.length>0)
  invariants(p,original,1/8)
})

test('survey orientation cannot move grade changes, including half-block ties',async()=>{
  const route=road(point(-100,-17,70),point(43,10,42),point(600,-260,85),point(810,600,32))
  const reversed=road(...route.points.toReversed())
  const survey=p=>Math.round(55+17*Math.sin(p.x/18)+22*Math.cos(p.z/32))
  const a=await analyzeRoad(route,async ps=>ps.map(survey))
  const b=await analyzeRoad(reversed,async ps=>{
    assert.deepEqual(xz(ps[0]),xz(reversed.points[0]))
    assert.deepEqual(xz(ps.at(-1)),xz(reversed.points.at(-1)))
    return ps.map(survey)
  })
  assert.deepEqual(a.points,b.points.toReversed())
  assert.equal(a.samples.length,b.samples.length)
  const ordered=b.samples.toReversed()
  a.samples.forEach((s,i)=>{
    const t=ordered[i]
    assert.ok(Math.abs(s.distance+t.distance-a.length)<1e-8)
    assert.deepEqual({...t,distance:s.distance},s)
  })
  invariants(a,route,1/8)
  invariants(b,reversed,1/8)
})

test('maximum-node zigzag stays bounded without losing bends',async()=>{
  const r=makeRoad('zig',Array.from({length:32768},(_,i)=>point(i-16384,i%2)))
  let requested=0
  const p=await analyzeRoad(r,async positions=>{
    requested+=positions.length
    return positions.map(({x})=>x<0?10:90)
  })
  assert.ok(requested<=PROFILE_LIMIT)
  assert.equal(p.points.length,r.points.length)
  assert.deepEqual(p.points.map(xz),r.points.map(xz))
  invariants(p,r,1/8)
})

test('random diagonal routes preserve all bends and integer slope bounds',async()=>{
  let seed=8675309
  function random(n){seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed%n}
  for(let round=0;round<75;round++){
    const corners=[point(random(100)-80,random(100)-80)]
    for(let i=0;i<20;i++){
      const a=corners.at(-1)
      corners.push(point(a.x+random(120)+1,a.z+random(151)-75,random(240)-40))
    }
    const r=makeRoad('route',corners)
    const limit=[0,1/80,1/8,1/6,1/3,0.04,Math.SQRT1_2,1,2][random(9)]
    const p=await analyzeRoad(r,heights(()=>random(7)===0?null:random(350)-64),limit)
    invariants(p,r,limit)
    for(let i=1;i<corners.length-1;i++){
      const a=corners[i-1],b=corners[i],c=corners[i+1]
      if((b.x-a.x)*(c.z-b.z)!==(b.z-a.z)*(c.x-b.x))
        assert.ok(p.points.some(q=>q.x===b.x&&q.z===b.z))
    }
  }
})

test('invalid geometry, slope, and sampler failures do not generate corrupt suggestions',async()=>{
  const ok=heights(()=>64),r=road(point(0),point(10))
  await assert.rejects(analyzeRoad(road(point(1)),ok),/节点/)
  await assert.rejects(analyzeRoad(road(point(2),point(2,0,20)),ok),/重合/)
  await assert.rejects(analyzeRoad({...r,points:[point(0),point(1.25)]},ok),/整数/)
  for(const slope of [-1,Infinity,NaN])await assert.rejects(analyzeRoad(r,ok,slope),/坡度/)
  await assert.rejects(analyzeRoad(r,async()=>[]),/数量/)
  await assert.rejects(analyzeRoad(r,async()=>{throw Error('offline')}),/offline/)
})
