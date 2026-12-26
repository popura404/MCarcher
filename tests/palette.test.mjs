import {bundle} from './bundle.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
const {replaceSlot,fresh,design,makeRoad,makePrefab,serialize,initialView,parseProject}=bundle("export * from './src/palette';export * from './src/model';export {makeRoad,makePrefab} from './engine/index.ts'")
const wall='minecraft:stone_bricks'
const t={name:'corner',blocks:[0,0,1,0,2,1],width:3,height:1,depth:1,warnings:[],palette:[wall,'minecraft:glass']}
const a=makePrefab('a',0,64,0,t),b=makePrefab('b',10,64,0,t),c={...makePrefab('c',20,64,0,t),locked:true}
const p={...fresh(),objects:[a,b,c],library:[t]}
test('material overrides remain local by default and can be explicitly shared',()=>{
 const one=replaceSlot(p,a,0,'minecraft:stone')
 assert.equal(one.objects[1],b)
 assert.equal(one.library[0],t)
 assert.notEqual(one.objects[0].template,t)
 assert.equal(one.objects[0].template.blocks,t.blocks)
 const all=replaceSlot(p,a,0,'example:tile',true)
 assert.equal(all.objects[0].template,all.library[0])
 assert.equal(all.objects[1].template,all.library[0])
 assert.equal(all.objects[2],c)
 assert.equal(t.palette[0],wall)
 assert.throws(()=>replaceSlot(p,c,1,'grass_block'),/锁/)
 assert.throws(()=>replaceSlot(p,b,-1,'stone'),/不存在/)
 const saved=parseProject(serialize(all,initialView()))
 assert.equal(saved.library[0],saved.objects[1].template)
 assert.equal(saved.objects[1].template.palette[0],'example:tile')
 assert.equal(saved.objects[2].template.palette[0],wall)
})
test('road lighting uses custom mod states, after clipping or as one design',()=>{
 const r=makeRoad('light',[{x:-40,y:64,z:0},{x:40,y:64,z:0}],{lamps:true,lampSpacing:12,sidewalk:2,lampMaterial:'yuushya:road_light[facing=east]',poleMaterial:'yuushya:utility_pole',plinthMaterial:'minecraft:basalt'})
 const all=new Map(),tile=new Map()
 const render=(out,b)=>design([r],(x,y,z,s)=>{if(x>=0&&x<16)out.set([x,y,z].join(),s)},b)
 render(all)
 render(tile,{minX:0,maxX:15,minY:50,maxY:75,minZ:-12,maxZ:12})
 assert.deepEqual(all,tile)
 for(const s of [r.lampMaterial,r.poleMaterial,r.plinthMaterial])assert([...all.values()].includes(s))
})
