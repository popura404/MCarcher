// node --test tests/frontage.test.mjs
import assert from 'node:assert/strict'
import test from 'node:test'
import {fileURLToPath} from 'node:url'
import {performance} from 'node:perf_hooks'
import {buildSync} from 'esbuild'

const bundle=buildSync({
 stdin:{loader:'ts',resolveDir:fileURLToPath(new URL('..',import.meta.url)),contents:`
  export {planFrontage} from './src/frontage.ts'
  export {fresh,bounds,valid,touches} from './src/model.ts'
  export {generate,buildingPlan,makeBuilding,makeRoad,makePrefab,roadRadius} from './engine/index.ts'
  export {transformXZ} from './engine/states.ts'
 `},
 bundle:true,write:false,platform:'node',format:'esm',target:'node20'
})
const {planFrontage,fresh,bounds,valid,touches,generate,buildingPlan,makeBuilding,
 makeRoad,makePrefab,roadRadius,transformXZ}=await import(
 'data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].contents).toString('base64'))

const pt=(x,z,y=64)=>({x,y,z})
const scene=(...objects)=>({...fresh(),objects})
const directions=['north','east','south','west']
const vector=[[0,-1],[1,0],[0,1],[-1,0]]
const corners=b=>[[b.minX,b.minZ],[b.minX,b.maxZ],[b.maxX,b.minZ],[b.maxX,b.maxZ]]
const template={name:'铺面',width:9,height:2,depth:3,blocks:[0,0],palette:['minecraft:glass'],warnings:[]}
function door(b){
 const p=buildingPlan(b)
 const [u,v]=transformXZ(p.doorX+(p.doorWidth-1)/2,p.depth-1,p.width,p.depth,b.rotation/90,false)
 return [b.x+u,b.z+v]
}
function noCollisions(items,roads){
 const boxes=items.map(bounds)
 for(let i=0;i<boxes.length;i++){
  const b=boxes[i]
  valid(items[i])
  generate(roads,(x,y,z)=>assert.fail('road at '+[x,y,z]+' inside '+JSON.stringify(b)),{...b,minY:-4096,maxY:4095})
  for(let j=0;j<i;j++){
   const c=boxes[j]
   assert.ok(b.maxX<c.minX||b.minX>c.maxX||b.maxZ<c.minZ||b.minZ>c.maxZ)
  }
 }
}

test('left/right use drawing direction, real entrance blocks and asymmetric even-width curbs',()=>{
 for(const [dx,dz] of vector)for(const style of ['warehouse','residential','shop']){
  const start=pt(-100,-65)
  const road=makeRoad('r',[start,pt(start.x+dx*140,start.z+dz*140)],{width:6,sidewalk:1})
  const opts={style,width:19,depth:13,floors:2,side:'both',count:4,start:7,setback:2,gap:20}
  const {items,skipped,warnings}=planFrontage(road,opts,scene(road))
  assert.equal(items.length,4)
  assert.equal(skipped,0)
  assert.deepEqual(warnings,[])
  for(const [i,b] of items.entries()){
   assert.equal(b.kind,'building')
   assert.deepEqual([b.style,b.width,b.depth,b.floors],[style,19,13,2])
   const sign=i%2?-1:1,nx=dz*sign,nz=-dx*sign
   const facade=(b.rotation/90+2)%4
   assert.equal(vector[facade][0]+nx,0)
   assert.equal(vector[facade][1]+nz,0)
   const offset=corners(bounds(b)).map(([x,z])=>[x-start.x,z-start.z])
   const ahead=offset.map(([x,z])=>x*dx+z*dz)
   assert.equal(Math.min(...ahead),7+Math.floor(i/2)*(19+20))
   assert.equal(Math.max(...ahead)-Math.min(...ahead)+1,19)
   const radius=roadRadius(road),edge=nx+nz>0?Math.floor(radius):Math.ceil(radius)-1
   assert.equal(Math.min(...offset.map(([x,z])=>x*nx+z*nz)),edge+1+opts.setback)
   const lower=[]
   generate([b],(_x,_y,_z,state)=>{
    if(state.includes('oak_door')&&state.includes('half=lower'))lower.push(state)
   },{minY:b.y+1,maxY:b.y+1})
   assert.ok(lower.some(s=>s.includes('facing='+directions[facade])))
   if(style==='warehouse'){
    const [x,z]=door(b),entry=[]
    generate([b],(_x,_y,_z,state)=>entry.push(state),{minX:x,maxX:x,minZ:z,maxZ:z,minY:b.y+1,maxY:b.y+2})
    assert.deepEqual(entry,['minecraft:air','minecraft:air'])
   }
  }
  noCollisions(items,[road])
 }
})

test('a dense graded alignment uses the actual warehouse loading bay elevation',()=>{
 const points=Array.from({length:161},(_,i)=>pt(i-80,-7,42+Math.round(i/4)))
 for(const path of [points,points.toReversed()]){
  const road=makeRoad('slope',path),project=scene(road)
  const {items,skipped,warnings}=planFrontage(road,{style:'warehouse',start:3,count:8},project)
  assert.equal(items.length,8)
  assert.equal(skipped,0)
  const surface=new Map()
  generate([road],(x,y)=>surface.set(x,y),{minZ:-7,maxZ:-7})
  for(const b of items){
   const [x]=door(b)
   assert.equal(b.y,surface.get(x))
   assert.equal(b.width,31)
   assert.equal(b.depth,21)
  }
  assert.ok(warnings.some(w=>w.includes('标高')))
 }
})

test('half-height ties on a long ramp match the generated road from either direction',()=>{
 const endpoints=[pt(0,0,0),pt(100,0,50)]
 for(const p of [endpoints,endpoints.toReversed()]){
  const road=makeRoad('ramp',p)
  const start=p[0].x===0?21:63
  const {items}=planFrontage(road,{side:'right',start,count:1},scene(road))
  assert.equal(items[0].style,'residential')
  assert.equal(door(items[0])[0],29)
  const surface=[]
  generate([road],(_x,y)=>surface.push(y),{minX:29,maxX:29,minZ:0,maxZ:0})
  assert.deepEqual(surface,[15])
  assert.equal(items[0].y,surface[0])
 }
})

test('template frontage uses its original dimensions, shared asset and configurable front direction',()=>{
 for(const [dx,dz] of vector)for(const templateFront of [0,90,180,270]){
  const t={...template,palette:['minecraft:oak_stairs[facing='+directions[templateFront/90]+']']}
  const r=makeRoad('r',[pt(0,0),pt(90*dx,90*dz)])
  const project={...scene(r),library:[t]},previous=structuredClone(project)
  const {items}=planFrontage(r,{style:t,templateFront,count:4,width:100,depth:150,gap:1},project)
  assert.equal(items.length,4)
  const width=templateFront%180?t.depth:t.width
  for(const [i,o] of items.entries()){
   assert.equal(o.kind,'prefab')
   assert.equal(o.template,t)
   assert.equal(o.includeAir,false)
   const expected=vector.findIndex(([x,z])=>x===(i%2?dz:-dz)&&z===(i%2?-dx:dx))
   assert.equal((templateFront+o.rotation)%360,expected*90)
   const positions=corners(bounds(o)).map(([x,z])=>x*dx+z*dz)
   assert.equal(Math.max(...positions)-Math.min(...positions)+1,width)
   assert.equal(Math.min(...positions)||0,Math.floor(i/2)*(width+1))
   const emitted=[]
   generate([o],(_x,_y,_z,s)=>emitted.push(s))
   assert.deepEqual(emitted,['minecraft:oak_stairs[facing='+directions[expected]+']'])
  }
  assert.deepEqual(project,previous)
 }
})

test('zones, locked buildings, prefabs and a crossing road each reject one site without rejecting unrelated bounds',()=>{
 const road=makeRoad('r',[pt(0,0),pt(500,0)],{width:5,sidewalk:1})
 const cross=makeRoad('cross',[pt(44,-60),pt(44,20)],{width:1,sidewalk:0})
 const far=makeRoad('far',[pt(-200,-160),pt(600,-160),pt(600,100)])
 const building={...makeBuilding('b',13,64,-14,{width:11,depth:11}),locked:true}
 const prefab=makePrefab('p',26,64,-14,template)
 const hidden={...building,id:'hidden',x:52,hidden:true}
 const deep={...building,id:'deep',x:65,y:-60}
 const terrain={...pt(78,-8),name:'地形',id:'ground',kind:'terrain',width:1,depth:1,min:62,max:65,
  water:false,sea:64,invert:false,material:'minecraft:grass_block',heights:new Uint16Array([33000])}
 const project=scene(road,cross,far,building,prefab,hidden,deep,terrain)
 const zone={id:'z',name:'保护',minX:0,maxX:0,minY:70,maxY:70,minZ:-4,maxZ:-4}
 project.zones=[zone,{...zone,id:'high',maxX:500,minY:1000,maxY:1020}]
 project.world={path:'a',dimension:'overworld',name:'one',dataVersion:1}
 const before=structuredClone(project)
 const {items,skipped,warnings}=planFrontage(road,{side:'left',width:11,depth:11,setback:0,gap:2,count:4},project)
 assert.equal(skipped,4)
 assert.deepEqual(items.map(o=>o.x),[52,65,78,91])
 for(const b of items)for(const z of project.zones)assert.equal(touches(bounds(b),z),false)
 for(const word of ['保护区','已有建筑或投影','其他道路','原存档'])assert.ok(warnings.join('').includes(word))
 assert.deepEqual(project,before)
 noCollisions(items,[road,cross,far])
})

test('bends, folds, return legs and intersections all remain clear of the generated row',()=>{
 const road=makeRoad('loop',[pt(0,0),pt(200,0),pt(200,100),pt(10,100),pt(10,124),pt(175,124),
  pt(175,70),pt(120,70),pt(120,150),pt(0,150)],{width:10,sidewalk:0,lamps:true,lampSpacing:4})
 const {items,skipped,warnings}=planFrontage(road,{style:'shop',width:17,depth:15,gap:1,setback:0,count:95},scene(road))
 assert.ok(items.length>30)
 assert.ok(items.some(o=>o.rotation===90)&&items.some(o=>o.rotation===270))
 assert.ok(skipped>0)
 assert.ok(warnings.some(w=>w.includes('转弯')))
 noCollisions(items,[road])
})

test('diagonal and irregular streets clear the true voxel raster, even with freestanding lamps',()=>{
 let seed=30317,total=0
 const roll=n=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)%n)
 for(let i=0;i<64;i++){
  const p=[pt(-580,474)]
  for(let j=0;j<6;j++){
   const a=p.at(-1)
   p.push(pt(a.x+roll(220)+40,a.z+roll(500)-250,a.y+roll(22)-10))
  }
  const road=makeRoad('r',p,{width:[1,2,7,16,63,255][i%6],sidewalk:[0,0,2,8][i%4],lamps:true,lampSpacing:4})
  const {items}=planFrontage(road,{style:'shop',width:11+roll(25),depth:11+roll(25),count:16,setback:0,gap:0},scene(road))
  total+=items.length
  noCollisions(items,[road])
 }
 assert.ok(total>800)
})

test('world-spanning alignments bound both accepted sites and failed attempts',t=>{
 const road=makeRoad('huge',[pt(-29_000_000,-29_000_000),pt(29_000_000,29_000_000)])
 const project=scene(road),opts={start:39_000_000,count:500,style:{...template,width:1,depth:1},gap:0}
 const first=performance.now()
 const {items,warnings}=planFrontage(road,opts,project)
 const elapsed=performance.now()-first
 assert.equal(items.length,100)
 assert.equal(new Set(items.map(o=>o.id)).size,100)
 assert.ok(warnings.some(w=>w.includes('100')))
 assert.ok(items.every(o=>Math.abs(o.x)<2e6&&Math.abs(o.z)<2e6))
 noCollisions(items,[road])
 project.zones=[{id:'huge',name:'大区',minX:-3e7,maxX:3e7,minZ:-3e7,maxZ:3e7,minY:0,maxY:80}]
 const blocked=planFrontage(road,opts,project)
 assert.equal(blocked.items.length,0)
 assert.equal(blocked.skipped,1024)
 assert.ok(blocked.warnings.some(w=>w.includes('计算上限')))
 const long=makeRoad('many',Array.from({length:32768},(_,i)=>pt(i,-15)))
 const start=performance.now()
 const placed=planFrontage(long,{start:23000,count:100},scene(long))
 t.diagnostic('100 placements at km 39,000 took '+elapsed.toFixed(2)+' ms. 32,768-node road took '+(performance.now()-start).toFixed(2)+' ms.')
 assert.equal(placed.items.length,100)
 assert.equal(placed.items[0].x,23000)
})

test('out-of-range placements and invalid options do not produce broken project objects',()=>{
 const edge=makeRoad('edge',[pt(-100,29999983),pt(100,29999983)])
 const {items,skipped}=planFrontage(edge,{count:6},scene(edge))
 assert.equal(items.length,6)
 assert.ok(items.every(o=>bounds(o).maxZ<=29999983))
 assert.ok(skipped>0)
 const high=makeRoad('high',[pt(0,0,2042),pt(100,0,2042)])
 assert.equal(planFrontage(high,{},scene(high)).items.length,0)
 const short=makeRoad('short',[pt(0,0),pt(12,0)])
 assert.equal(planFrontage(short,{},scene()).items.length,0)
 assert.equal(planFrontage(edge,{start:1000},scene()).items.length,0)
 for(const bad of [{style:'castle'},{side:'center'},{style:template,templateFront:1},{width:10},{depth:513},
  {floors:0},{count:0},{count:1.5},{setback:-1},{gap:-1},{start:NaN},{start:Infinity},{style:{...template,blocks:[0]}}]){
  assert.throws(()=>planFrontage(edge,bad,scene()))
 }
 assert.throws(()=>planFrontage(makeRoad('bad',[pt(0,0),pt(0,0)]),{},scene()),/重合/)
})
