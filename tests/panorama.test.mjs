import test from 'node:test'
import assert from 'node:assert/strict'
import {bundle} from './bundle.mjs'
const {panoramaRadii,initialView}=bundle(`
 export {panoramaRadii} from './src/panorama'
 export {initialView} from './src/model'
`)

test('平地活动窗口保留八区全景，横竖屏和旋转时均不超过 1891 个区块',()=>{
 for(const [w,h] of [[1920,946],[1020,536],[920,1600],[3840,2160]])
  for(const zoom of [.2,.5,1.5,2.78,5,16])for(const pitch of [.05,.6,1.4])for(let i=0;i<20;i++){
   const {rx,rz}=panoramaRadii({...initialView(),zoom,angle:i*Math.PI/10,pitch},w,h,12)
   assert.ok(Number.isInteger(rx)&&Number.isInteger(rz))
   assert.ok(rx>=12&&rx<=30&&rz>=12&&rz<=30)
   assert.ok((2*rx+1)*(2*rz+1)<=1891)
  }
 const view={...initialView(),zoom:1920/994,pitch:.67,angle:.105}
 assert.deepEqual(panoramaRadii(view,1920,946,15),{rx:30,rz:15})
 assert.deepEqual(panoramaRadii({...view,angle:Math.PI/2},1920,946,15),{rx:15,rz:30})
 assert.deepEqual(panoramaRadii(initialView(),1920,946,12),{rx:12,rz:12})
})

test('640 × 512 压测街区的边缘区块在全景和四分之一圈旋转中均可加载',()=>{
 for(const angle of [0,Math.PI/2,Math.PI,1.5*Math.PI]){
  const {rx,rz}=panoramaRadii({...initialView(),angle,zoom:2.78,pitch:.608},1920,946,15)
  for(let z=-256;z<256;z+=16)for(let x=-320;x<320;x+=16){
   if(Math.abs(x*Math.cos(angle)-z*Math.sin(angle))*2.78>960)continue
   if(Math.abs(x*Math.sin(angle)+z*Math.cos(angle))*2.78*Math.sin(.608)>473)continue
   assert.ok(Math.abs(x>>4)<=rx&&Math.abs(z>>4)<=rz)
  }
 }
})
