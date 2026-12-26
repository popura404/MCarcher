import test from 'node:test'
import assert from 'node:assert/strict'
import {bundle} from './bundle.mjs'

const {fresh,proposal,exercise,presets,architectureLesson,sampleScene,baseBlocks,trial,compile,auditBuilding}=bundle(`
 export {fresh} from './src/model'
 export {exercise} from './src/skills'
 export {presets,architectureLesson,sampleScene} from './src/skill-presets'
 export {baseBlocks} from './src/registry'
 export {proposal} from './src/planner'
 export {trial} from './src/agent-plan'
 export {compile} from './src/compile-worker'
 export {auditBuilding} from './src/building-audit'
`)

async function compileScene(name,variant,extra){
 const doc=presets.find(d=>d.name===name)
 assert.ok(architectureLesson(doc)&&!sampleScene(doc))
 const origin={x:-137,y:71,z:219},project=fresh()
 let text=exercise(doc,origin,variant)
 if(extra){
  const next=exercise(doc,{...origin,z:origin.z+extra.dz},extra.variant)
  text=JSON.stringify({operations:[...JSON.parse(text).operations,...JSON.parse(next).operations]})
 }
 const report=trial(text,project,undefined,{})
 assert.ok(report.valid,report.issues.join(', '))
 const items=proposal(text,project).objects
 for(const item of items.filter(i=>i.kind==='building')){
  const audit=auditBuilding(item)
  assert.deepEqual(audit.issues,[],item.name)
  assert.equal(audit.reachableFloors,item.floors,item.name)
 }
 const output=await compile({op:'patch',items,old:[],zones:[],flat:origin.y,catalog:baseBlocks})
 assert.deepEqual(output.problems,[])
 const {palette,changes}=JSON.parse(output.text)
 assert.ok(palette.every(id=>id.startsWith('minecraft:')))
 const states=new Map(changes.map(([x,y,z,i])=>[[x-origin.x,y-origin.y,z-origin.z].join(),palette[i]]))
 assert.equal(states.size,report.generatedWrites,'exterior parts must not overwrite the building')
 const at=(x,y,z)=>states.get([x,y,z].join())?.split('[')[0]
 return {at,items}
}

async function build(name,variant){
 const {at,items:[core]}=await compileScene(name,variant)
 assert.equal(core.kind,'building')
 for(let x=0;x<(core.style==='shop'?2:1);x++){
  assert.equal(at(x,1,0),'minecraft:oak_door')
  for(let z=1;z<=3;z++)for(let y=1;y<=2;y++)assert.equal(at(x,y,z),undefined)
 }
 return at
}

test('Recessed glazing has a deep surround, a free entry and an unbroken corner',async()=>{
 const at=await build('facade-depth')
 assert.equal(at(-8,7,0),'minecraft:light_blue_stained_glass')
 assert.equal(at(-8,7,1),undefined)
 assert.equal(at(-8,7,2),undefined)
 assert.equal(at(-10,7,1),'minecraft:bricks')
 assert.equal(at(-10,7,2),'minecraft:smooth_quartz')
 assert.equal(at(0,4,3),'minecraft:dark_prismarine_slab')
 for(const y of [5,10,15])for(const [x,z] of [[10,1],[11,1],[11,0],[11,-1]])assert.ok(at(x,y,z))
})

test('Six-storey residence keeps paired projected bays and independently glazed windows',async()=>{
 const at=await build('china-millennium')
 for(const x of [-6,6])for(let h=5;h<30;h+=5){
  assert.equal(at(x,h,1),'minecraft:white_concrete')
  assert.equal(at(x,h+1,2),'minecraft:white_terracotta')
  for(const z of [0,2])assert.equal(at(x,h+2,z),'minecraft:light_blue_stained_glass')
  assert.equal(at(x,h+2,1),undefined)
  for(const side of [-2,2])assert.equal(at(x+side,h+2,1),'minecraft:white_concrete')
 }
 assert.equal(at(-10,2,1),'minecraft:iron_bars')
 assert.equal(at(10,11,1),'minecraft:iron_block')
 assert.equal(at(10,11,2),'minecraft:iron_trapdoor')
 assert.equal(at(0,3,2),'minecraft:smooth_stone_slab')
})

test('Millennium tower has two accessible sales halls, a faceted glass front and a supported rooftop disc',async()=>{
 const at=await build('china-millennium','landmark')
 for(const x of [-18,-17,18,19]){
  assert.equal(at(x,1,0),'minecraft:oak_door')
  for(let z=1;z<=3;z++)for(let y=1;y<=2;y++)assert.equal(at(x,y,z),undefined)
 }
 for(const [x,z] of [[-7,3],[-5,4],[-3,5],[0,6],[3,5],[5,4],[7,3]]){
  assert.equal(at(x,22,z),'minecraft:light_blue_stained_glass')
  assert.equal(at(x,22,z+1),undefined)
 }
 assert.equal(at(0,4,8),'minecraft:smooth_quartz')
 assert.equal(at(0,58,-9),'minecraft:white_concrete')
 for(let y=58;y<=84;y++)assert.ok(at(0,y,-9)&&at(0,y,-9)!=='minecraft:air')
 for(const [x,z] of [[9,-9],[-9,-9],[0,0],[0,-18]])assert.equal(at(x,66,z),'minecraft:cyan_stained_glass')
 assert.equal(at(9,66,-18),undefined)
})

test('Department store has a covered arcade, six high windows and a raised clock face',async()=>{
 const at=await build('china-millennium','hall')
 for(const x of [-21,-15,-9,9,15,21]){
  assert.equal(at(x,17,2),'minecraft:cyan_stained_glass')
  assert.equal(at(x,5,4),'minecraft:red_terracotta')
  assert.equal(at(x,3,4),'minecraft:sea_lantern')
  assert.equal(at(x,2,4),undefined)
 }
 assert.equal(at(0,4,8),'minecraft:smooth_stone_slab')
 assert.equal(at(0,20,6),'minecraft:quartz_block')
 for(const [x,y] of [[0,22],[0,20],[2,20]])assert.equal(at(x,y,7),'minecraft:gray_concrete')
})

// Only traverse ground explicitly laid by the template. An empty outside world
// must not rescue a disconnected entry. Check two full blocks of headroom.
function routes(at,x=0,z=0,y=0){
 const queue=[],seen=new Set()
 function visit(x,z){
  const key=x+','+z
  if(seen.has(key)||!at(x,y,z)||at(x,y,z)==='minecraft:air')return
  for(const h of [y+1,y+2])if(at(x,h,z)&&at(x,h,z)!=='minecraft:air')return
  seen.add(key); queue.push([x,z])
 }
 visit(x,z)
 for(const [a,b] of queue){
  visit(a-1,b);visit(a+1,b);visit(a,b-1);visit(a,b+1)
 }
 return (a,b)=>assert.ok(seen.has(a+','+b),'unreachable at '+[a,y,b])
}

const entrances={
 campus:[[0,-58],[-36,-47],[36,-47]],
 mixed:[[0,-18],[-9,-7],[9,-7],[32,-7],[-31,-15]],
 estate:[[0,-54],[-27,-52],[27,-52],[-25,-17],[25,-17]],
 grand:[[0,0],[-38,-8],[38,-8]],
 'l-wing':[[0,-33],[-9,-16,1]],
 'u-wing':[[0,-32],[-17,-16,1],[17,-15,-1]]
}
for(const [id,doors] of Object.entries(entrances)){
 test(id+' connects the pedestrian approach to each independent building',async()=>{
  const {at,items}=await compileScene('china-millennium',id)
  assert.equal(items.filter(o=>o.kind==='building').length,doors.length)
  const reach=routes(at,0,id==='grand'?12:0)
  for(const [x,z,dx=0] of doors){
   assert.equal(at(x,1,z),'minecraft:oak_door',id+' '+[x,z])
   reach(x+dx,z+(dx?0:1))
  }
  if(id==='estate')assert.ok(new Set(items.filter(o=>o.kind==='building').map(o=>o.floors)).size>=4)
  if(id==='campus'){
   assert.equal(at(0,4,-43),'minecraft:smooth_quartz')
   assert.equal(at(-25,0,-30),'minecraft:white_concrete')
   assert.equal(at(25,9,-32),'minecraft:iron_block')
  }
  if(id==='grand')assert.equal(at(-38,176,-23),'minecraft:iron_bars')
  if(id==='mixed')for(let z=0;z>-18;z--)reach(0,z)
 })
}

test('Independent teaching block has a staircase window and four stacked galleries',async()=>{
 const at=await build('china-millennium','school')
 for(const y of [5,10,15,20]){
  assert.equal(at(-8,y,3),'minecraft:smooth_quartz')
  assert.equal(at(-8,y+1,4),'minecraft:white_terracotta')
 }
 assert.equal(at(20,3,8),'minecraft:light_blue_stained_glass')
})

test('Factory, open repair shed and one-storey house have distinct roofs and entries',async()=>{
 const {at:factory}=await compileScene('china-millennium','workshop')
 for(let h=1;h<=4;h++)assert.equal(factory(0,h,0),'minecraft:air')
 assert.equal(factory(11,1,0),'minecraft:oak_door')
 assert.equal(factory(2,8,-8),'minecraft:light_blue_stained_glass')
 const {at:shed}=await compileScene('china-millennium','shed')
 assert.equal(shed(0,6,0),'minecraft:blue_concrete')
 assert.equal(shed(-4,2,-5),'minecraft:chipped_anvil')
 for(let h=1;h<=4;h++)assert.equal(shed(0,h,0),undefined)
 const {at:home}=await compileScene('china-millennium','bungalow')
 assert.equal(home(0,8,-5),'minecraft:deepslate_tile_slab')
 assert.equal(home(0,1,0),'minecraft:oak_door')
 routes(home,0,9)(0,1)
})

test('Arena apron abuts the plaza and the sculpture and pools leave a route through',async()=>{
 const {at}=await compileScene('china-millennium','arena',{variant:'plaza',dz:77})
 const reach=routes(at,0,77)
 for(const x of [-14,0,14])reach(x,0)
 for(const x of [-12,12])reach(x,43)
 for(const x of [-20,20])assert.equal(at(x,1,43),'minecraft:water')
 assert.equal(at(0,17,43),'minecraft:red_concrete')
 assert.equal(at(0,23,-25),'minecraft:light_blue_stained_glass')
 assert.equal(at(0,1,-26),'minecraft:white_concrete')
})

function stairs(at,x,z,flights){
 for(let floor=0;floor<flights;floor++)for(let j=1;j<=5;j++){
  const y=floor*5+j
  assert.equal(at(x,y,z-j),'minecraft:smooth_quartz_stairs')
  for(const h of [1,2])assert.equal(at(x,y+h,z-j),'minecraft:air')
 }
}
test('H block links both wings on three bridges above the open passage',async()=>{
 const {at}=await compileScene('china-millennium','h-wing')
 routes(at)(0,-56)
 for(const y of [0,5,10,15])routes(at,-20,-28,y)(20,-28)
 for(const x of [-24,23])stairs(at,x,-12,4)
 assert.equal(at(0,5,-10),undefined)
 assert.equal(at(0,5,-46),undefined)
})
test('Courtyard retains its open centre, street gate and walkable ring on each floor',async()=>{
 const {at}=await compileScene('china-millennium','courtyard')
 routes(at,0,6)(0,-50)
 for(let y=1;y<=22;y++)assert.ok(!at(0,y,-28)||at(0,y,-28)==='minecraft:air')
 for(const y of [0,5,10,15]){
  const reach=routes(at,0,-6,y)
  for(const [x,z] of [[-19,-28],[19,-28],[0,-50]])reach(x,z)
 }
 for(const x of [-23,22])stairs(at,x,-23,3)
})
