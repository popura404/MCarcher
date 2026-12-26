import {bundle} from './bundle.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
const {SurfaceAtlas}=bundle("export * from './src/atlas'")
test('negative chunk positions, air and four colour quadrants in a bounded overview atlas',()=>{
 const a=new SurfaceAtlas(2)
 const colors=Uint32Array.from({length:256},(_,i)=>[0xff8000,0x123456,0,0x00ff00][((i>>7)<<1)+(i%16>=8)])
 const add=(cx,cz,partial=false)=>a.remember({cx,cz,colors,partial})
 add(-1,-32);add(0,0);add(-1,-32);add(32,3)
 const rgba=a.pages.get('-1,-1').rgba
 assert.deepEqual([...rgba.subarray(248,256)],[255,128,0,255,18,52,86,255])
 assert.deepEqual([...rgba.subarray(504,512)],[0,0,0,0,0,255,0,255])
 assert(!a.pages.has('0,0'))
 add(300,10,true);assert.equal(a.pages.size,2)
 a.clear();assert.equal(a.pages.size,0)
})
