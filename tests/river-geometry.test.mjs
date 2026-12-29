import assert from 'node:assert/strict'
import test from 'node:test'
import {gunzipSync} from 'node:zlib'
import {bundle} from './bundle.mjs'
import {box,at,connectedColumns,waterColumns} from './fixtures/nature.mjs'
import {planningContext} from './fixtures/planning.mjs'

const {fresh,parseProject,serialize,initialView,design,createGrid,validateNatureTool,previewNature,
 acceptNature,bankHeight,riverDepth,riverCenterline,riverLayout,raster,compileWorld,makePrefab}=bundle(`
 export {makePrefab} from './engine/index.ts'
 export {fresh,parseProject,serialize,initialView,design} from './src/model'
 export {createGrid} from './src/terrain/grid'
 export {validateNatureTool} from './src/terrain/tools'
 export {previewNature,acceptNature} from './src/terrain/plan'
 export {bankHeight,riverDepth,riverCenterline,riverLayout} from './src/terrain/river-layout'
 export {raster} from './src/terrain/tool-geometry'
 export {compileWorld} from './src/compile-worker'
`)

const area=box(-64,63,-32,31,48,100)
const {index,point}=raster(area)
const mix=state=>[{state:'minecraft:'+state,weight:1}]
const make=(segment,points=[at(-44,0),at(44,0)],seed=1997)=>
 validateNatureTool({kind:'river',seed,level:63,points,segments:[segment]})
const natural=(nature,seed)=>make({preset:'natural',nature},undefined,seed)
const all={meander:1,erosion:1,bars:1}
const reopen=p=>parseProject(serialize(p,initialView()))
async function build(spec,project=fresh(),replaceId){
 const ctx=planningContext({project})
 const preview=await previewNature(ctx,{area,spec,replaceId})
 assert.ok(preview.ready,JSON.stringify(preview.stats.problems))
 const next=reopen(await acceptNature(ctx,structuredClone(preview)))
 return {preview,next,grid:createGrid(next,area)}
}

test('河道断面 · 按顺流左至右逐格指定，奇偶宽、反向和竖向均落入对应列',async()=>{
 for(const [dx,dz,profile] of [[1,0,[1,2,5,6,4,3]],[-1,0,[4,2,1,3,2]], [0,1,[1,3,4,2]]]){
  const spec=make({preset:'canal',width:profile.length,profile},[at(-18*dx||0,-18*dz||0),at(18*dx,18*dz)])
  const [s]=spec.segments
  assert.equal(s.depth,Math.max(...profile))
  const {grid,preview,next}=await build(spec)
  assert.equal(preview.report.maxDepth,s.depth)
  assert.deepEqual(next.objects[0].nature.parameters,spec)
  for(const [k,expected] of profile.entries()){
   const offset=k-Math.floor(profile.length/2),x=-offset*dz,z=offset*dx
   assert.equal(riverDepth(s,offset),expected)
   assert.equal(grid.column(x,z).depth,expected)
   assert.equal(grid.block(x,63-expected,z),'minecraft:stone_bricks')
   assert.equal(grid.block(x,64-expected,z),'minecraft:water[level=0]')
  }
 }
})

test('河岸 · 显式齐水面、逐格台阶、坡度与原地表贴材分开处理，岸顶墙身基座可独立选择',async()=>{
 const left={width:4,height:2,slope:5,steps:[0,1,1,3],cap:mix('granite'),wall:mix('bricks'),base:mix('stone')}
 const right={width:4,height:0,slope:1.5,material:mix('andesite'),cap:mix('cobblestone')}
 const spec=make({preset:'urban',width:9,depth:4,left,right})
 const layout=riverLayout(area,spec),{grid}=await build(spec)
 for(const sign of [-1,1])for(let d=1;d<=4;d++){
  const z=sign*(4+d),c=layout.banks.get(index(0,z))
  const h=sign===-1?left.steps[d-1]:[0,2,3,5][d-1]
  assert.equal(c.height,h)
  assert.equal(c.distance,d)
  assert.equal(c.station,44)
  assert.equal(c.length,88)
  assert.equal(c.side,sign===-1?'left':'right')
  assert.equal(layout.banks.get(index(1,z)).station,c.station+1)
  assert.equal(layout.banks.get(index(-1,z)).station,c.station-1)
  assert.equal(grid.block(0,64+h,z),'minecraft:air')
  assert.equal(grid.block(0,63+h,z),sign===-1?'minecraft:granite':'minecraft:cobblestone')
  for(let y=60;y<63+h;y++)assert.equal(grid.block(0,y,z),sign===-1?'minecraft:bricks':'minecraft:andesite')
  assert.equal(grid.block(0,59,z),sign===-1?'minecraft:stone':'minecraft:andesite')
 }
 assert.equal(bankHeight({height:0},1),undefined)
 assert.equal(bankHeight({height:0,slope:0},1),0)
 assert.equal(bankHeight({height:20,slope:16},3),32)
 const high=make({preset:'urban',width:9,depth:4,left:{width:4,steps:[0,1,2,3]}})
 const project=fresh()
 project.zones.push({...box(0,0,-5,-5,59,59),name:'保留基座',id:'keep'})
 const preview=await previewNature(planningContext({project}),{area,spec:high})
 assert.equal(preview.ready,false)
 assert.ok(preview.stats.problems.some(p=>p.fatal&&/保护/.test(p.reason)))
})

test('自然河 · 零值与旧版几何一致，曲折锁住接点，侵蚀仅拓宽中段且随种子变化',()=>{
 const base=make({preset:'natural'}),straight=riverLayout(area,base)
 assert.deepEqual(riverLayout(area,natural({})),straight)
 const bent=natural({meander:1}),line=riverCenterline(bent,0)
 assert.deepEqual([line[0],line.at(-1)],bent.points)
 assert.equal(line[1].z,0)
 assert.equal(line.at(-2).z,0)
 assert.ok(line.some(p=>Math.abs(p.z)>2))
 assert.deepEqual(riverCenterline(structuredClone(bent),0),line)
 assert.notDeepEqual(riverCenterline(natural({meander:1},42),0),line)
 const worn=riverLayout(area,natural({erosion:1}))
 assert.ok(worn.wet.size>straight.wet.size)
 assert.notDeepEqual(worn.wet,riverLayout(area,natural({erosion:1},300)).wet)
 for(const i of straight.wet.keys())assert.ok(worn.wet.has(i))
 for(const x of [-44,44])for(let z=-16;z<=16;z++)
  assert.deepEqual(worn.wet.get(index(x,z)),straight.wet.get(index(x,z)))
})

test('自然河 · 沙洲不阻断水面，实心沙体和挖空列保存后写入施工包，重算后没有残留',async()=>{
 const spec=natural(all),layout=riverLayout(area,spec)
 assert.ok(layout.bars.size>20)
 assert.deepEqual(riverLayout(area,structuredClone(spec)),layout)
 const noBars=natural({...all,bars:0})
 const before=riverLayout(area,noBars)
 assert.equal(layout.wet.size+layout.bars.size,before.wet.size)
 assert.deepEqual(layout.banks,before.banks)
 const {next,grid,preview}=await build(spec)
 const water=waterColumns(emit=>design(next.objects,emit))
 assert.deepEqual(connectedColumns(water.water,63),[layout.wet.size])
 assert.equal(preview.report.wetColumns,layout.wet.size)
 const compiled=await compileWorld({flat:next.ground,name:next.name,items:next.objects,zones:[]})
 assert.deepEqual(compiled.problems,[])
 const writes=new Map()
 for(const raw of compiled.patches){
  const patch=JSON.parse(gunzipSync(raw))
  for(const [x,y,z,id] of patch.changes)writes.set([x,y,z].join(),patch.palette[id])
 }
 for(const [i,c] of layout.bars){
  const {x,z}=point(i)
  assert.equal(grid.column(x,z).water,null)
  assert.equal(grid.column(x,z).ground,c.level+1)
  for(let y=c.bed;y<=c.level+1;y++){
   assert.equal(grid.block(x,y,z),'minecraft:sand')
   assert.equal(writes.get([x,y,z].join()),'minecraft:sand')
  }
  assert.ok(!layout.banks.has(i)&&!layout.wet.has(i))
 }
 const revised=await build(noBars,next,next.objects[0].id)
 for(const i of layout.bars.keys()){
  const {x,z}=point(i)
  assert.equal(revised.grid.block(x,63,z),'minecraft:water[level=0]')
  assert.equal(revised.grid.block(x,64,z),'minecraft:air')
 }
 const {x,z}=point(layout.bars.keys().next().value),project=fresh()
 project.zones.push({...box(x,x,z,z,64,64),name:'保留沙洲列',id:'keep'})
 const blocked=await previewNature(planningContext({project}),{area,spec})
 assert.equal(blocked.ready,false)
 assert.ok(blocked.stats.problems.some(p=>p.fatal&&/沙洲/.test(p.reason)))
})

test('自然河 · 狭槽保留水路，曲线与跌水口、人工渠连接时不会把沙洲落在交界处',async()=>{
 const thin=make({preset:'natural',width:4,nature:all})
 assert.equal(riverLayout(area,thin).bars.size,0)
 const spec=validateNatureTool({kind:'river',level:63,
  points:[at(-46,-8),{...at(0,0),drop:true,level:61},at(40,10)],
  segments:[{preset:'natural',nature:all},{preset:'urban',width:9}]})
 const layout=riverLayout(area,spec),{grid}=await build(spec)
 for(const [i,c] of layout.bars){
  assert.equal(c.segment,0)
  assert.equal(c.level,63)
  assert.ok(point(i).x<0)
 }
 assert.equal(grid.column(-46,-8).water,63)
 assert.equal(grid.column(40,10).water,61)
})

test('自然河 · 短河段从低至高密度逐步露出同一沙洲',()=>{
 let previous=new Map()
 for(const bars of [.25,.5,.75,1]){
  const spec=make({preset:'natural',nature:{bars}},[at(-15,0),at(15,0)])
  const layout=riverLayout(area,spec)
  assert.ok(layout.bars.size>previous.size)
  for(const i of previous.keys())assert.ok(layout.bars.has(i))
  previous=layout.bars
 }
})

test('河道重算 · 上层开挖穿透新岸墙或零宽原岸均拒绝，未改动的河段继续可用',async()=>{
 const urban={preset:'urban',width:8,depth:4,left:{width:1},right:{width:1}}
 const {next:p}=await build(make(urban,[at(-38,-15),at(38,-15)]))
 const {next:q}=await build({kind:'brush',mode:'lower',amount:5,radius:0,path:[at(0,4)]},p)
 const replaceId=p.objects[0].id,ctx=planningContext({project:q})
 const snapshot=serialize(q,initialView())
 for(const width of [1,0]){
  const spec=make({...urban,right:{width}})
  const preview=await previewNature(ctx,{area,spec,replaceId})
  assert.equal(preview.ready,false)
  const issue=preview.stats.problems.find(p=>p.fatal&&/上层/.test(p.reason))
  assert.equal(issue.point.x,0)
  assert.equal(issue.point.z,4)
  if(!width)assert.match(issue.reason,/外泄/)
  await assert.rejects(acceptNature(ctx,preview))
 }
 assert.equal(serialize(q,initialView()),snapshot)
 const moved=await build(make(urban,[at(-38,-12),at(38,-12)]),q,replaceId)
 assert.equal(moved.grid.column(0,4).ground,59)
 assert.equal(moved.grid.column(0,-12).water,63)
})

test('河道重算 · 手工挖空河床支撑或填堵水源会拦截，架空、隐藏或补回的方块不误报',async()=>{
 const urban={preset:'urban',width:8,depth:4}
 const {next:p}=await build(make(urban,[at(-38,-15),at(38,-15)]))
 const spec=make(urban),replaceId=p.objects[0].id
 const voxel=(id,y,state)=>({...makePrefab(id,0,y,0,{name:id,width:1,height:1,depth:1,
  palette:['minecraft:'+state],blocks:[0,0],warnings:[]},{includeAir:true}),manual:true})
 const preview=(...items)=>previewNature(planningContext({project:{...p,objects:p.objects.concat(items)}}),
  {area,spec,replaceId})
 const hole=voxel('hole',58,'air'),pier=voxel('pier',62,'bricks')
 for(const item of [hole,pier]){
  const failed=await preview(item)
  assert.equal(failed.ready,false)
  assert.deepEqual(failed.stats.problems.find(p=>p.fatal).point,{x:0,y:item.y,z:0})
 }
 for(const ok of [await preview(voxel('bridge',70,'stone_bricks')),await preview({...pier,hidden:true}),
  await preview(hole,voxel('restored',58,'stone')),await preview(pier,voxel('source',62,'water[level=0]'))])
  assert.ok(ok.ready,JSON.stringify(ok.stats.problems))
})
