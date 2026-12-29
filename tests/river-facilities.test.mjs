import assert from 'node:assert/strict'
import test from 'node:test'
import {bundle} from './bundle.mjs'
import {box,at,seed} from './fixtures/nature.mjs'
import {planningContext} from './fixtures/planning.mjs'
import {temporary} from '../world/test/fixtures.cjs'
import {createFlatWorld} from '../world/new-world.cjs'
import {openWorld,blockAt} from '../world/index.cjs'

const {fresh,serialize,parseProject,initialView,design,createGrid,previewNature,acceptNature,
 compileWorld,validateNatureTool}=bundle(`
 export {fresh,serialize,parseProject,initialView,design} from './src/model'
 export {createGrid} from './src/terrain/grid'
 export {previewNature,acceptNature} from './src/terrain/plan'
 export {validateNatureTool} from './src/terrain/tools'
 export {compileWorld} from './src/compile-worker'
`)

const area=box(-56,55,-32,31,48,82),from=at(-40,0),to=at(40,0)
const all={path:true,rail:true,lampSpacing:16,treeSpacing:10}
const cap=[{state:'minecraft:granite',weight:1}]
const bank={width:5,steps:[0,1,2,2,3],cap}
const segment=(left,right)=>({preset:'urban',width:9,left:{...bank,facilities:left},right:{...bank,facilities:right}})
const river=(segments=[segment(all)],points=[from,to])=>({kind:'river',level:63,seed,points,segments})
const light='minecraft:sea_lantern',trunk='minecraft:oak_log[axis=y]',air='minecraft:air'
async function build(spec,project=fresh(),bounds=area,replaceId){
 const ctx=planningContext({project})
 const c=await previewNature(ctx,{spec,area:bounds,replaceId})
 assert.ok(c.ready,JSON.stringify(c.stats.problems))
 const p=await acceptNature(ctx,c)
 const grid=createGrid(p,bounds),writes=new Map()
 design(p.objects,(x,y,z,state)=>writes.set([x,y,z].join(),state))
 const positions=state=>[...writes].filter(([,v])=>v===state).map(([k])=>k.split(',').map(Number))
 return {p,grid,writes,positions,stats:c.stats}
}

test('沿河设施 · 单侧阶梯岸走道连续，栏杆接入灯座，树木、路灯按里程落位',async()=>{
 const {p,grid,positions,stats,writes}=await build(river())
 const xs=state=>[...new Set(positions(state).map(([x])=>x))].sort((a,b)=>a-b)
 assert.deepEqual(xs(light),[-32,-16,0,16,32])
 assert.deepEqual(xs(trunk),[-37,-27,-17,-7,3,13,23,33])
 for(const [x,y,z] of positions(light)){
  assert.deepEqual([y,z],[68,-5])
  assert.equal(grid.column(x,z).ground,63)
  assert.equal(grid.block(x,64,z),'minecraft:polished_basalt[axis=y]')
  for(let h=65;h<=67;h++)assert.match(grid.block(x,h,z),/^minecraft:polished_blackstone_wall\[/)
  assert.match(grid.block(x,69,z),/^minecraft:polished_blackstone_slab\[/)
  for(const u of [x-1,x+1])assert.match(grid.block(u,64,z),/^minecraft:iron_bars\[east=true,.*west=true\]$/)
 }
 for(let x=-36;x<=36;x++){
  for(const [z,y] of [[-6,64],[-7,65],[-8,65]]){
   assert.equal(grid.rule(x,y,z),'shore-path')
   assert.equal(grid.column(x,z).ground,y)
   for(const h of [y+1,y+2])assert.equal(grid.block(x,h,z),air)
  }
  assert.equal(grid.block(x,63,-5),'minecraft:granite')
  assert.equal(grid.block(x,63,5),'minecraft:granite')
  assert.equal(grid.block(x,64,5),air)
 }
 for(const [x,,z] of positions(trunk)){
  assert.equal(z,-9)
  assert.equal(grid.block(x,66,z),'minecraft:rooted_dirt')
  assert.equal(grid.block(x,67,z),trunk)
 }
 const leaves=[...writes.values()].filter(s=>s.startsWith('minecraft:oak_leaves'))
 assert.ok(leaves.length>100)
 assert.ok(leaves.every(s=>s.includes('persistent=true')))
 assert.ok(stats.rules['river-rail']>60)
 assert.equal(stats.materials[light],5)
 const disk=parseProject(serialize(p,initialView()))
 const replay=await build(disk.objects[0].nature.parameters,disk,area,disk.objects[0].id)
 assert.deepEqual(replay.writes,writes)
 const compiled=await compileWorld({flat:p.ground,name:p.name,items:disk.objects,zones:[]})
 assert.deepEqual(compiled.problems,[])
})

test('沿河设施 · 两岸与前后段分别设置，反向绘制时左右对调，去掉设施重算无残留',async()=>{
 const a=segment({rail:true},{path:true}),b=segment({lampSpacing:10},{treeSpacing:12})
 const {p,grid,positions}=await build(river([a,b],[to,at(0,0),from]))
 assert.match(grid.block(18,64,5),/^minecraft:iron_bars/)
 assert.equal(grid.rule(18,63,-5),'shore-path')
 assert.equal(grid.block(18,64,-5),air)
 for(const [state,side] of [[light,1],[trunk,-1]]){
  const points=positions(state)
  assert.ok(points.length)
  assert.ok(points.every(([x,,z])=>x<0&&Math.sign(z)===side))
 }
 const revised=await build(river([segment(),segment()],[to,at(0,0),from]),p,area,p.objects[0].id)
 assert.equal(revised.p.objects.length,1)
 assert.equal(revised.grid.block(18,64,5),air)
 assert.equal(revised.grid.block(18,63,-5),'minecraft:granite')
 for(const state of [light,trunk])assert.deepEqual(revised.positions(state),[])
})

test('沿河设施 · 斜岸栏杆在陆侧补角，窄步道绕过栏杆、灯柱和树干',async()=>{
 const side={width:3,height:1,facilities:all}
 const spec=river([{preset:'urban',width:9,left:side,right:side}],[at(-18,-18),at(18,18)])
 const {grid,writes}=await build(spec)
 let paths=0,joins=0
 for(const [key,state] of writes){
  const [x,y,z]=key.split(',').map(Number)
  if(grid.rule(x,y,z)==='shore-path'){
   paths++
   assert.equal(grid.block(x,y+1,z),air,key)
   assert.equal(grid.block(x,y+2,z),air,key)
  }
  if(state.startsWith('minecraft:iron_bars')&&state.includes('true'))joins++
 }
 assert.ok(paths>60)
 assert.ok(joins>60)
})

test('沿河设施 · 栏杆单格避让，灯柱与树冠遇保护区或高度限制时整件跳过',async()=>{
 const p=fresh(),spec=river()
 spec.segments[0].left.steps=[1,1,2,2,3]
 const keep=(id,x,y,z)=>({id,name:id,...box(x,x,z,z,y,y)})
 p.zones.push(keep('rail',-20,65,-5),keep('lamp',0,67,-5),keep('leaf',4,71,-9))
 const {grid,positions,stats}=await build(spec,p)
 assert.ok(stats.skipped>=3)
 assert.equal(grid.block(-20,65,-5),air)
 assert.match(grid.block(-21,65,-5),/east=false/)
 assert.match(grid.block(0,65,-5),/^minecraft:iron_bars/)
 assert.equal(positions(light).length,4)
 for(let y=66;y<=70;y++)assert.equal(grid.block(0,y,-5),air)
 assert.ok(!positions(trunk).some(([x])=>x===3))
 assert.equal(grid.block(3,66,-9),'minecraft:granite')
 const low=await build(river(),fresh(),{...area,maxY:67})
 assert.equal(low.stats.rules['river-lamp'],undefined)
 assert.equal(low.stats.rules['river-tree'],undefined)
 assert.ok(low.stats.rules['river-rail']>0)
})

test('沿河设施 · 转弯、高密度与窄岸不堵走道，水面上方不出现栏杆、灯或树冠',async()=>{
 const dense={...all,lampSpacing:1,treeSpacing:1}
 const wide=segment(dense,dense)
 const {positions,grid,writes}=await build(river([wide,wide],[at(-40,-8),at(0,-8),at(0,20)]))
 const centres=[...positions(light),...positions(trunk).filter(([x,y,z])=>grid.block(x,y-1,z)!==trunk)]
 assert.ok(centres.length>20)
 for(const [i,[x,,z]] of centres.entries())for(const [u,,v] of centres.slice(i+1))assert.ok(Math.hypot(x-u,z-v)>=3)
 for(const [k,s] of writes){
  if(!s.startsWith('minecraft:water['))continue
  const [x,y,z]=k.split(',').map(Number)
  if(y===63)for(let h=64;h<=74;h++)assert.equal(grid.block(x,h,z),air,k)
 }
 const narrow={width:1,facilities:dense}
 const q=await build(river([{preset:'urban',width:9,left:narrow,right:{width:0,facilities:dense}}]))
 assert.ok(q.stats.rules['shore-path']>0)
 for(const rule of ['river-lamp','river-rail','river-tree'])assert.equal(q.stats.rules[rule],undefined)
 for(const bad of [{treeSpacing:-1},{lampSpacing:257},{path:1},{rail:'yes'}])
  assert.throws(()=>validateNatureTool(river([segment(bad)])))
})

test('沿河设施 · 分层岸墙、沙洲、路灯与树冠写入临时世界，逐格核对实际方块状态',async t=>{
 const mix=id=>[{state:'minecraft:'+id,weight:1}]
 const left={...bank,facilities:all,base:mix('deepslate_bricks'),wall:mix('bricks')}
 const spec=river([{preset:'natural',width:15,depth:4,nature:{bars:1},left,right:{width:2,height:1}}],
  [at(-24,0),at(24,0)])
 const {p,writes,stats}=await build(spec)
 for(const rule of ['shore-sandbar','shore-path','river-rail','river-lamp','river-tree'])
  assert.ok(stats.rules[rule]>0,rule)
 for(const id of ['sand','granite','deepslate_bricks','bricks','sea_lantern','oak_log[axis=y]'])
  assert.ok(stats.materials['minecraft:'+id]>0,id)
 const plan=await compileWorld({flat:p.ground,name:p.name,items:p.objects,zones:[]})
 assert.deepEqual(plan.problems,[])
 const tmp=await temporary()
 t.after(()=>tmp.cleanup())
 const output=await createFlatWorld({parent:tmp.dir,folder:'banks',name:p.name,ground:p.ground,
  patch:plan.patches,spawn:{x:0,z:14},spawnRadius:0})
 const world=await openWorld(output.path)
 try{
  const chunks=new Map()
  for(const [key,expected] of writes){
   const [x,y,z]=key.split(',').map(Number),cx=x>>4,cz=z>>4,id=[cx,cz].join()
   if(!chunks.has(id))chunks.set(id,await world.getChunk(cx,cz,true))
   assert.equal(blockAt(chunks.get(id),x,y,z),expected,key)
  }
  assert.ok(chunks.size>=8)
 }finally{await world.close()}
})
