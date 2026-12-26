import test from 'node:test'
import assert from 'node:assert/strict'
import {bundle} from './bundle.mjs'
const {fresh,serialize,initialView,parseProject,archiveSnapshot,archiveDelta,makePrefab,replaceSlot}=bundle("export * from './src/model';export * from './src/archive';export * from './src/palette';export {makePrefab} from './engine/index.ts'")
const asset={name:'工棚',blocks:[0,0],width:1,height:1,depth:1,palette:['minecraft:stone'],warnings:[]}
const put=(x,t=asset)=>makePrefab('a'+x,x,64,0,t)
function session(){
 let prior,snapshot
 return p=>{
  const wire=structuredClone(archiveDelta(prior,p))
  snapshot=archiveSnapshot(snapshot,wire);prior=p
  const expected=serialize(p,initialView()),actual=serialize(snapshot,initialView())
  assert.deepEqual(JSON.parse(actual),JSON.parse(expected))
  return parseProject(actual)
 }
}
test('library asset identity survives saving, placing, saving and relinking on another worker',()=>{
 const save=session()
 let p={...fresh(),library:[asset]}
 save(p)
 p={...p,objects:[put(1)]}
 assert.equal(save(p).objects[0].template.name,asset.name)
 p={...p,objects:[...p.objects,put(2)]}
 const m=save(p)
 assert.equal(m.objects[1].template,m.library[0])
 p=replaceSlot(p,p.objects[0],0,'minecraft:bricks',true)
 save(p)
 p=replaceSlot(p,p.objects[0],0,'minecraft:glass',false)
 const split=save(p)
 assert.notEqual(split.objects[0].template,split.library[0])
 assert.equal(split.objects[1].template,split.library[0])
})
test('library additions never merge equal-looking but independently edited templates',()=>{
 const save=session(),other=structuredClone(asset)
 let p={...fresh(),objects:[put(9),put(3,other)]}
 save(p)
 p={...p,library:[other,asset]}
 const m=save(p)
 assert.equal(m.objects[0].template,m.library[1])
 assert.notEqual(m.library[0],m.library[1])
 save({...p,objects:p.objects.toReversed()})
 save(p)
})
