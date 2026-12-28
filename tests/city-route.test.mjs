import assert from 'node:assert/strict'
import test from 'node:test'
import {readFile} from 'node:fs/promises'
import {gunzipSync} from 'node:zlib'
import {createHash} from 'node:crypto'
import {bundle} from './bundle.mjs'
import {planningContext} from './fixtures/city.mjs'

const {checkRoutes,gradedRoad,createGrid,fresh,parseProject,cityLayout,compileBoxes,overlay}=bundle(`
 export {checkRoutes} from './src/transport/graph'
 export {overlay} from './src/transport/graph-overlay'
 export {gradedRoad} from './engine/graded.ts'
 export {createGrid} from './src/terrain/grid'
 export {fresh,parseProject} from './src/model'
 export {cityLayout} from './src/city/layout'
 export {compileBoxes} from './src/structure'
`)
const area={minX:-61,maxX:59,minY:36,maxY:98,minZ:-51,maxZ:52}
const point=(x,z,y=64)=>({x,y,z})
const walk=(id,line,options={})=>gradedRoad(id,line,'L7',{width:1,lamps:false,...options})
const box=(id,x,y,z,X=x,Y=y,Z=z)=>compileBoxes(id,point(0,0,0),id,
 [[x,y,z,X,Y,Z,'minecraft:bricks']],{writes:0,cells:0,volume:0})

/** Compare a batched search with a separate cold site for every trip,
 * including the exact order of voxels, the issue priority and location. */
function identical(objects,trips){
 const project={...fresh(),objects}
 const evaluate=routes=>checkRoutes(project,createGrid(project,area),routes)
 const isolated=trips.map(t=>evaluate([t])[0])
 assert.deepEqual(evaluate(trips),isolated)
 assert.deepEqual(evaluate([...trips].reverse()),[...isolated].reverse())
 return isolated
}

test('R3、R4 · 共用目的地时保持等长绕行顺序、双层隔离、零距离和断路诊断',()=>{
 const a=point(-26,0),b=point(26,0)
 const north=walk('north',[a,point(-26,-6),point(26,-6),b])
 const south=walk('south',[a,point(-26,6),point(26,6),b])
 const start=walk('start',[point(-50,0),a])
 const finish=walk('finish',[b,point(50,0)])
 const high=walk('high',[point(-40,-6,74),point(40,-6,74)],{
  layer:1,spans:[{kind:'bridge',from:0,to:80}]})
 const objects=[north,south,start,finish,high]
 const to=point(44,0)
 const trips=[to,point(42,0),point(-30,0),point(10,-6),point(10,-6,74),point(-45,0)]
  .map((from,i)=>({id:'walk'+i,mode:'walk',from,to,toRoad:'finish',required:i!==4}))
 const paths=identical(objects,trips)
 assert.deepEqual(paths.map(p=>p.reachable),[true,true,true,true,false,true])
 assert.equal(paths[0].length,0)
 assert.equal(paths[4].issues[0].level,'warning')
 const crossing=path=>path.path.find(c=>c.x===0).z
 const z=crossing(paths[2])
 assert.equal(Math.abs(z),6)
 const diverted=identical([...objects,box('wall',0,65,z)],trips)
 assert.ok(diverted[2].reachable)
 assert.equal(crossing(diverted[2]),-z)
 const denied=identical([...objects,box('gate',38,65,0)],trips)
 assert.equal(denied[2].reachable,false)
 assert.equal(denied[2].issues[0].code,'CLEARANCE')
})

test('R3、R6 · 狭窄净空分车种检查，共享同层体素不放宽单行和货运限制',()=>{
 const road=gradedRoad('road',[point(-42,-9),point(42,-9)],'L4',
  {lamps:false,direction:'forward',clearance:2})
 const barrier=box('low',-8,67,-14,-8,67,-4)
 const trips=['vehicle','freight','vehicle','freight'].map((mode,i)=>({
  id:'car'+i,mode,from:point(i===2?30:-30,-9),to:point(i===2?-30:30,-9)
 }))
 const paths=identical([road,barrier],trips)
 assert.deepEqual(paths.map(r=>r.reachable),[true,false,false,false])
 assert.equal(paths[1].issues[0].code,'CLEARANCE')
 assert.equal(paths[1].issues[0].point.y,67)
 assert.equal(paths[2].issues[0].code,'ROAD_DIRECTION')
})

test('C7 · 跨负坐标和非对齐边界分块存取，稀疏回退仍保留最后一次写入和显式空气',()=>{
 const clip={minX:-353,maxX:414,minZ:-271,maxZ:496,minY:-63,maxY:315}
 const dense=overlay(clip)
 const stone={state:'minecraft:stone',owner:'base'},air={state:'minecraft:air',owner:'cut'}
 for(let i=0;i<96;i++)for(let j=0;j<96;j++){
  const x=clip.minX+8*i,z=clip.minZ+8*j
  dense.put(x,64,z,stone)
  dense.put(x+7,65,z+7,stone)
  dense.put(x+7,65,z+7,air)
 }
 for(let i=95;i>=0;i--)for(let j=95;j>=0;j--){
  const x=clip.minX+8*i,z=clip.minZ+8*j
  assert.equal(dense.get(x,64,z),stone)
  assert.equal(dense.get(x+7,65,z+7),air)
  assert.equal(dense.get(x,65,z),undefined)
 }
 const huge=overlay({minX:-29000000,maxX:29000000,minZ:-29000000,maxZ:29000000,minY:-2048,maxY:2047})
 huge.put(28999999,2013,28999999,stone)
 huge.put(28999998,2013,28999999,air)
 assert.equal(huge.get(28999999,2013,28999999),stone)
 assert.equal(huge.get(28999998,2013,28999999),air)
})

test('C7 · 已发布 128 栋样例的全部路径与优化前逐步一致',async()=>{
 const bytes=await readFile(new URL('../docs/examples/v0.9-scale.mcs',import.meta.url))
 const p=parseProject(gunzipSync(bytes).toString('utf8'))
 const [{spec,variant,links}]=p.cityPlans
 // Replay the same saved district. A new district in this project must
 // reserve the original IDs, even when its input omits those road layers.
 const land={...p,objects:p.objects.filter(o=>o.kind==='terrain'&&o.nature?.operation!=='plants'||o.kind==='road'&&!o.network)}
 const layout=await cityLayout(planningContext({project:land}),{...spec,revisit:links[0].id},variant)
 assert.deepEqual(layout.issues.filter(i=>i.level==='error'),[])
 assert.equal(layout.buildings.length,128)
 const grid=createGrid({...p,objects:p.objects.filter(o=>o.kind!=='road')},spec.area,undefined,undefined,false)
 const reports=checkRoutes(p,grid,layout.routes)
 assert.equal(reports.length,135)
 assert.ok(reports.every(r=>r.reachable))
 // Golden digest from the original forward search, including every path
 // coordinate, route and road identifier, length and diagnostic array.
 assert.equal(createHash('sha256').update(JSON.stringify(reports)).digest('hex'),
  '0dbfea21c7ba3c246287a13bb3c28122fe31a190793d50a9f7a0e4859117d22e')
})
