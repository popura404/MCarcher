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

async function build(name,variant){
 const doc=presets.find(d=>d.name===name)
 assert.ok(architectureLesson(doc)&&!sampleScene(doc))
 const origin={x:-137,y:71,z:219},project=fresh()
 const text=exercise(doc,origin,variant)
 const report=trial(text,project,undefined,{})
 assert.ok(report.valid,report.issues.join(', '))
 const items=proposal(text,project).objects
 const [core]=items
 assert.equal(core.kind,'building')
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
