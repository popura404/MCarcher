import assert from 'node:assert/strict'
import test from 'node:test'
import {bundle} from './bundle.mjs'
const {volume,native,jsKernel,rects,geometry}=bundle("export * from './src/mesh.ts'")
const js=new Uint32Array(4096*18)
test('Solid cube produces correct quads below Y 0',()=>{
 volume.fill(0)
 for(let x=1;x<=16;x++)for(let y=1;y<=16;y++)for(let z=1;z<=16;z++)volume[y*324+z*18+x]=0x1234567
 const quads=rects()
 assert.equal(quads.length,18)
 const {positions,normals,indices,colors}=geometry([{data:quads,y:-64}])
 assert.equal(indices.length,36);assert.deepEqual([...colors.slice(0,3)],[35,69,103])
 for(let i=0;i<indices.length;i+=3){
  const v=(j,k)=>positions[indices[i+j]*3+k]
  for(let axis=0;axis<3;axis++){
   const a=(axis+1)%3,b=(axis+2)%3
   const cross=(v(1,a)-v(0,a))*(v(2,b)-v(0,b))-(v(1,b)-v(0,b))*(v(2,a)-v(0,a))
   assert.equal(cross/256||0,normals[indices[i]*3+axis])
  }
  assert.ok([-64,-48].includes(v(0,1)))
 }
 volume.fill(1)
 assert.equal(rects().length,0)
})
test('Rust agrees with JS for holes, multiple colors and edge halos',{skip:!native},()=>{
 let seed=1000
 const random=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296}
 for(let j=0;j<55;j++){
  for(let i=0;i<volume.length;i++)volume[i]=random()<j/55?0x1000000+(random()*5|0):0
  const n=jsKernel(volume,js)
  assert.deepEqual(rects(),js.subarray(0,n))
 }
})
