import {bundle} from './bundle.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
const {RegionIndex}=bundle("export * from './src/regions'")
test('4K mask loads converge, center is prioritized, cache never churns at a stationary view',()=>{
 const rows=[]
 for(let z=-40;z<=40;z++)for(let x=-60;x<=60;x++)rows.push([x,z])
 const cache=new Map(),index=new RegionIndex(rows)
 const fill=view=>{
  let n=0
  for(let i=0;i<100;i++){
   const batch=index.nextMasks(view,3840,2160,cache)
   if(!batch.length)return n
   if(!n)assert.deepEqual(batch[0],[Math.floor(view.x/512),Math.floor(view.z/512)])
   for(const coord of batch){cache.set(coord.join(),null);n++}
   assert(cache.size<=1024)
  }
  assert.fail('mask fetching did not settle')
 }
 const a={x:-8192,z:-1,zoom:.065}
 assert.equal(fill(a),1024)
 assert.equal(fill(a),0)
 const b={x:15100,z:5013,zoom:.065}
 assert(fill(b)>0)
 assert.equal(fill(b),0)
 assert(cache.has('29,9'))
})
