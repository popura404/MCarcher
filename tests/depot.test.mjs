import {bundle} from './bundle.mjs'
import assert from 'node:assert/strict'
import test from 'node:test'

const {depotExample,proposal,filterProposal,compile,makeBuilding,generate,fresh,initialView,parseProject,serialize,bounds,importTemplate}=bundle(`
export * from './src/model'
export * from './src/proposal-example'
export * from './src/planner'
export * from './src/compile-worker'
export {makeBuilding,generate,importTemplate} from './engine/index.ts'
`)

test('original AI layout needs no templates, has an open loading bay and a two-block clear office stair',async()=>{
 const p=fresh()
 const text=depotExample(p,{x:-10300,z:10,y:64})
 const o=proposal(text,p).objects[0],blocks=new Map()
 assert.equal(o.kind,'prefab');assert.equal(o.template.width,31);assert.equal(o.template.height,13)
 assert.equal(p.library.length,0)
 generate([o],(x,y,z,s)=>blocks.set([x-o.x,y-o.y,z-o.z].join(),s))
 const at=(x,y,z)=>blocks.get([x,y,z].join())
 assert.equal(at(10,1,17),'minecraft:air')
 assert.equal(at(10,4,17),'minecraft:air')
 assert.equal(at(23,1,17),'minecraft:air')
 for(const x of [22,23]){
  for(let i=0;i<5;i++){
   assert.match(at(x,i+1,13-i),/oak_stairs.*facing=north/)
   for(let h=2;h<=3;h++)assert.equal(at(x,i+h,13-i),'minecraft:air')
  }
  assert.equal(at(x,5,8),'minecraft:oak_planks')
 }
 for(const z of [7,6,5])for(const y of [6,7])assert.equal(at(24,y,z),'minecraft:air')
 const patch=await compile({op:'patch',flat:64,items:[o],old:[],zones:[]})
 assert.deepEqual(patch.problems,[])
 assert(patch.count>4500)
 const s=await compile({op:'schem',items:[o],old:[],zones:[],name:o.name})
 const template=await importTemplate(s,'depot.schem')
 assert.equal(template.width,31)
 assert(template.palette.some(m=>m.startsWith('minecraft:oak_stairs')))
})
test('a reviewed subset is revalidated, respecting the original project, selections and labels',()=>{
 const b=makeBuilding('hall',0,64,0,{floors:2})
 const p={...fresh(),objects:[b]}
 const input=JSON.stringify({operations:[
  {type:'building.add',x:55,y:64,z:0},
  {type:'edit',id:'hall',set:{floorPlans:{1:{split:true,doorOffset:-1,furnished:false}}}}
 ]})
 const changed=proposal(filterProposal(input,[1]),p)
 assert.equal(changed.objects.length,1);assert.equal(changed.objects[0].floorPlans[1].doorOffset,-1)
 assert.equal(b.floorPlans,undefined)
 assert.throws(()=>filterProposal(input,[]))
 assert.throws(()=>proposal(input,p,bounds(b)),/超出选区/)
 assert.throws(()=>proposal(input.replace('"1":','"2":'),p),/楼层/)
 const scene=parseProject(serialize({...p,objects:changed.objects},initialView()))
 assert.deepEqual(scene.objects[0].floorPlans[1],{split:true,doorOffset:-1,furnished:false})
})
test('a road uses the same scaled and mirrored gray samples as its source terrain',()=>{
 const o={kind:'terrain',id:'area',name:'field',x:0,y:64,z:0,min:63,max:77,heights:Uint16Array.of(0,65535),sourceWidth:2,sourceDepth:1,width:64,depth:64,flipX:true,invert:false,sea:64,water:false,material:'minecraft:dirt'}
 const p={...fresh(),objects:[o]}
 const plan=proposal(JSON.stringify({operations:[{type:'road.add',centerlineXZ:[[0,32],[63,32]]}]}),p)
 assert.deepEqual(plan.objects[1].points.map(q=>q.y),[77,63])
})
