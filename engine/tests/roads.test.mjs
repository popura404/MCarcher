import test from 'node:test'
import assert from 'node:assert/strict'
import { makeRoad,generate,AIR } from '../index.ts'
import { baked,p,read,verifySingle,verifyClipped } from './util.mjs'

test('Exact axis widths, both directions, curbs and foundation',()=>{
  for(const width of [1,2,3,4,5,6,7,8,9,20,31,82]){
    for(const alongX of [true,false]){
      const points=alongX?[p(-20,0),p(20,0)]:[p(0,-20),p(0,20)]
      const o=makeRoad('a',points,{width,sidewalk:3,foundation:2,markings:false,clearance:3})
      const m=baked([o],{minX:alongX?0:-60,maxX:alongX?0:60,minZ:alongX?-60:0,maxZ:alongX?60:0})
      for(let i=-60;i<=60;i++){
        const at=y=>read(m,alongX?0:i,y,alongX?i:0)
        const gap=i+Math.floor((width-1)/2)
        if(gap< -3||gap>=width+3){assert.equal(at(64),undefined);continue}
        assert.equal(at(64),gap<0||gap>=width?o.sidewalkMaterial:o.material)
        assert.equal(at(62),'minecraft:stone')
        assert.equal(at(67),AIR)
      }
      const rev=baked([{...o,points:points.slice().reverse()}],{minX:alongX?0:-60,maxX:alongX?0:60,minZ:alongX?-60:0,maxZ:alongX?60:0})
      assert.deepEqual(rev,m)
    }
  }
})

test('A T crossing clips road markings and sidewalks; a bridge retains both decks',()=>{
  const a=makeRoad('main',[p(-24,0),p(24,0)],{width:7,lamps:true,clearance:4})
  const b=makeRoad('turn',[p(0,0),p(0,28)],{width:5})
  for(const order of [[a,b],[b,a]]){
    const map=baked(order,undefined,true)
    for(let z=0;z<=3;z++)for(let x=-2;x<=2;x++)assert.equal(read(map,x,64,z),a.material)
    assert.equal(read(map,0,64,4),a.material)
    assert.equal(read(map,4,64,0),a.material)
    assert.equal(read(map,0,64,6),a.markingMaterial)
  }
  const bridge=makeRoad('bridge',[p(0,-24,69),p(0,24,69)],{foundation:1,material:'red_concrete',markings:false})
  const m=baked([a,bridge],undefined,true)
  assert.equal(read(m,0,69,0),'minecraft:red_concrete')
  assert.equal(read(m,0,68,0),'minecraft:stone')
  assert.equal(read(m,0,67,0),AIR)
  assert.equal(read(m,0,64,0),a.markingMaterial)
})
test('Lamps are anchored to sidewalks on either side; clearance does not erase posts',()=>{
  const a=makeRoad('main',[p(0,0),p(30,0)],{width:7,lamps:true,lampSpacing:10,clearance:6})
  const m=verifySingle(a)
  for(const z of [-5,5])for(const x of [5,15,25]){
    assert.equal(read(m,x,64,z),a.sidewalkMaterial)
    assert.equal(read(m,x,69,z),'minecraft:sea_lantern')
    assert.equal(read(m,x,70,z),AIR)
  }
})
test('Grades meet endpoints and long tile borders continuously',()=>{
  const short=makeRoad('short',[p(0,0,0),p(14,0,1)],{width:1,sidewalk:0,markings:false})
  assert.deepEqual(baked([short]),baked([{...short,points:short.points.slice().reverse()}]))
  assert.equal(read(baked([short]),7,1,0),short.material)
  const a=makeRoad('slope',[p(-40,0,-5),p(40,0,15)],{width:3,sidewalk:0})
  const m=verifySingle(a)
  for(let x=-40;x<=40;x++){
    const y=Math.round((x+40)/4)-5
    assert.ok(read(m,x,y,0),'mismatch x='+x+' y='+y)
  }
  const turn=makeRoad('turn',[p(-81,-76),p(0,-1),p(34,53),p(85,90),p(128,42)],{lamps:true,clearance:4})
  const branch=makeRoad('branch',[p(-95,62),p(100,-68)],{lamps:true,width:8})
  const clips=[]
  for(const x of [-81,-65,-57,-7,0,13,59,63,94,112])for(const z of [-80,-32,-6,0,56,63,76])
    clips.push({minX:x,maxX:x+17,minZ:z,maxZ:z+17,minY:63,maxY:69})
  verifyClipped([turn,branch],clips)
})
test('Single block diagonal remains cardinally walkable',()=>{
  const r=makeRoad('line',[p(-15,-8),p(17,24)],{width:1,sidewalk:0,markings:false})
  const m=verifySingle(r)
  for(let x=-15;x<17;x++){
    assert.ok(read(m,x,64,x+7))
    assert.ok(read(m,x+1,64,x+7)||read(m,x,64,x+8))
  }
})
test('Editing a single tile can clip a road spanning an entire world',()=>{
  const r=makeRoad('east-west',[p(-29_000_000,-29_000_000),p(29_000_000,29_000_000)])
  let n=0
  generate([r],(x,y,z)=>{n++;assert.ok(Math.abs(x-z)<=8)},{minX:-9,minZ:-9,maxX:12,maxZ:12})
  assert.ok(n>100&&n<450)
  assert.throws(()=>generate([makeRoad('bad',[p(0,1,64),p(0,1,65)])],()=>{}),/垂直/)
  // The unbounded iterator streams its first area before visiting the rest.
  const reached=new Error('first batch')
  assert.throws(()=>generate([r],()=>{throw reached}),e=>e===reached)
})
test('No-sidewalk lamps survive one-block selection on a rounded diagonal',()=>{
  for(let width=1;width<=7;width++){
    const r=makeRoad('diagonal',[p(0,0),p(-30,-33)],{width,sidewalk:0,lamps:true,lampSpacing:4})
    const m=verifySingle(r)
    let lamps=0
    for(const [key,state] of m)if(state==='minecraft:sea_lantern'){
      lamps++
      const [x,y,z]=key.split(',').map(Number)
      const One=baked([r],{minX:x,maxX:x,minZ:z,maxZ:z,minY:y,maxY:y})
      assert.equal(One.get(key),state)
    }
    assert.ok(lamps>=10)
  }
})
test('Long-road run index respects in-place path changes and cumulative dash length',()=>{
  const r=makeRoad('long',Array.from({length:1000},(_,x)=>p(x*4,0)),{width:5,sidewalk:2,lamps:true})
  const clip={minX:2449,maxX:2470,minZ:-6,maxZ:6}
  const first=baked([r],clip)
  assert.deepEqual(first,baked([{...r,points:[r.points[0],r.points.at(-1)]}],clip))
  r.points[615].z+=22
  const changed=baked([r],clip)
  assert.notDeepEqual(first,changed)
  assert.deepEqual(changed,baked([structuredClone(r)],clip))
})
