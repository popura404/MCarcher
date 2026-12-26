import {bundle} from '../tests/bundle.mjs'
import assert from 'node:assert/strict'
const {volume,native,jsKernel,rects}=bundle("export * from './src/mesh'")
if(!native)throw Error('请先使用 rustc wasm32-unknown-unknown 编译网格内核')
const scratch=new Uint32Array(4096*18)
const data=[]
for(let t=0;t<48;t++){
 const a=new Uint32Array(volume.length)
 for(let z=0;z<18;z++)for(let x=0;x<18;x++){
  const height=5+Math.round(Math.sin(.37*(x+t))*2+Math.cos(.43*z))
  for(let y=0;y<18;y++){
   const road=z>6&&z<13
   let material=road?(y<5?1:y===5?(z===10&&(x+t)%7<3?3:4):0):y<=height?2:0
   if(t%3===0&&z<7&&y<14&&(x%6===0||z===5||y===13))material=(y>=8&&y<=10&&x%6!==0)?6:5
   a[y*324+z*18+x]=material?(material|0x1000000):0
  }
 }
 data.push(a)
}
const rust=()=>rects().length
const js=()=>jsKernel(volume,scratch)
for(const a of data){volume.set(a);assert.deepEqual(rects(),scratch.subarray(0,js()))}
let check=0
function measure(fn){
 const t=performance.now()
 for(const a of data){volume.set(a);check+=fn()}
 return (performance.now()-t)*1000/data.length
}
for(let i=0;i<20;i++){measure(js);measure(rust)}
const times=[[],[]]
for(let i=0;i<41;i++){
 for(const k of [i%2,1-i%2])times[k].push(measure(k?rust:js))
}
const stats=times.map(a=>a.sort((a,b)=>a-b)).map(t=>({median:t[20],p95:t[38]}))
console.log(JSON.stringify({unit:'us/section',inputs:data.length,samples:41,js:stats[0],rust:stats[1],ratio:stats[0].median/stats[1].median,check},null,2))
