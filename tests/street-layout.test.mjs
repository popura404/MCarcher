import test from 'node:test'
import assert from 'node:assert/strict'
import {bundle} from './bundle.mjs'

const {fresh,presets,exercise,trial,proposal,compile,baseBlocks}=bundle(`
 export {fresh} from './src/model'
 export {presets} from './src/skill-presets'
 export {exercise} from './src/skills'
 export {trial} from './src/agent-plan'
 export {proposal} from './src/planner'
 export {compile} from './src/compile-worker'
 export {baseBlocks} from './src/registry'
`)

// Measure the emitted blocks at a translated origin, including the effects
// of layering the road and street furniture in the same patch.
async function street(variant){
 const doc=presets.find(d=>d.name==='street-layout')
 assert.equal(doc.scope,'general')
 const origin={x:-137,y:73,z:219},project=fresh()
 const plan=exercise(doc,origin,variant)
 const report=trial(plan,project,undefined,{})
 assert.ok(report.valid,report.issues.join(', '))
 const items=proposal(plan,project).objects
 const result=await compile({op:'patch',items,old:[],zones:[],flat:origin.y,catalog:baseBlocks})
 assert.deepEqual(result.problems,[])
 const {palette,changes}=JSON.parse(result.text)
 assert.ok(palette.every(s=>s.startsWith('minecraft:')))
 const cells=new Map()
 for(const [x,y,z,i] of changes){
  const s=palette[i]
  if(s!=='minecraft:air')cells.set([x-origin.x,y-origin.y,z-origin.z].join(),s)
 }
 if(variant){
  assert.ok(!items.some(o=>o.kind==='building'))
  assert.equal(items.filter(o=>o.kind==='road').length,variant==='boulevard'?1:0)
  const leaves=[...cells.values()].filter(s=>s.includes('_leaves['))
  assert.ok(leaves.length>0&&leaves.every(s=>s.includes('persistent=true')))
 }
 const at=(x,y,z)=>cells.get([x,y,z].join())
 function path(x,z,h){
  assert.ok(at(x,0,z),'missing paving at '+[x,z])
  for(let y=1;y<=h;y++)assert.equal(at(x,y,z),undefined,'blocked at '+[x,y,z])
 }
 function curb(radius,z){
  const trees=[]
  for(let x=-radius;x<=radius;x++)if(/_(wood|log)\b/.test(at(x,3,z)))trees.push(x)
  assert.ok(trees.some(x=>x<-2)&&trees.some(x=>x>2),'trees flanking the opening at z='+z)
 }
 return {items,cells,at,path,curb}
}

test('street-layout still defaults to the narrow branch and its shop',async()=>{
 const {items,at,path}=await street()
 const road=items.find(o=>o.kind==='road')
 assert.equal(road.width,7)
 assert.equal(road.sidewalk,2)
 assert.equal(items.filter(o=>o.kind==='building').length,1)
 assert.match(at(0,1,-8),/^minecraft:oak_door\[/)
 for(let z=-7;z<=-4;z++)path(0,z,2)
})

test('boulevard separates two tree rows from the 11-wide road and five-wide walks',async()=>{
 const {items,path,curb}=await street('boulevard')
 assert.equal(items.find(o=>o.kind==='road').width,11)
 for(let x=-40;x<=40;x++)for(let z=-12;z<=12;z++){
  const distance=Math.abs(z)
  const opening=distance!==6||Math.abs(x)<=2
  path(x,z,distance<=5?5:opening?3:0)
 }
 for(const z of [-6,6])curb(40,z)
})

test('sidewalk leaves the existing road surface untouched and keeps the entrance open',async()=>{
 const {cells,path,curb}=await street('sidewalk')
 for(const pos of cells.keys()){
  const [x,y,z]=pos.split(',').map(Number)
  if(y===0)assert.ok(Math.abs(x)<=16&&z>=-6&&z<=0,'paving outside the strip at '+pos)
 }
 for(let x=-16;x<=16;x++)for(let z=-6;z<=0;z++)path(x,z,z<0||Math.abs(x)<=2?3:0)
 curb(16,0)
})

test('court connects all four edges past planting beds and seating',async()=>{
 const {cells,path}=await street('court')
 for(let x=-12;x<=12;x++)for(let z=-32;z<=0;z++){
  if(Math.abs(x)<=3||Math.abs(z+16)<=1)path(x,z,3)
 }
 const surfaces=[...cells.values()]
 assert.ok(surfaces.some(s=>/flowering_azalea|tulip|poppy|daisy|orchid|allium|cornflower|rose_bush|peony|dandelion/.test(s)))
 assert.ok(surfaces.some(s=>/_(slab|stairs)\b/.test(s)))
})
