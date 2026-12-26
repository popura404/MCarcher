import {bundle} from './bundle.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
const {overview,makeRoad}=bundle("export * from './src/overview';export {makeRoad} from './engine/index.ts'")
test('an overview includes opposite corners of the Minecraft world without a grid allocation',()=>{
 const list=[[-58593,-58593],[58592,58592]]
 const a=overview([],list,760,548)
 assert.equal(a.x,0);assert.equal(a.z,0)
 assert(a.zoom>0&&a.zoom*59999232<=428.001)
 assert.equal(overview([],[],500,500),undefined)
})
test('unbuilt plans are included in the overview, hidden objects excluded',()=>{
 const road=makeRoad('a',[{x:-40000,y:64,z:10},{x:82,y:64,z:10}])
 const loc=overview([road],[[0,0]],900,700)
 assert(loc.x< -19000)
 assert.equal(overview([{...road,hidden:true}],[[0,0]],900,700).x,256)
})
