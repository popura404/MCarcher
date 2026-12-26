import {bounds,limit,type Item,type Point,type View} from './model'

/** Zoom to the sparse directory and designed objects without requesting
 * any chunks. Avoid spreading region or object arrays into Math.min. */
export function overview(items:Item[],regions:[number,number][],width:number,height:number){
 let x0=Infinity,x1=-Infinity,z0=Infinity,z1=-Infinity
 function include(left:number,top:number,right:number,bottom:number){
  x0=Math.min(left,x0);z0=Math.min(top,z0)
  x1=Math.max(right,x1);z1=Math.max(bottom,z1)
 }
 for(const [rx,rz] of regions)include(rx*512,rz*512,(rx+1)*512,(rz+1)*512)
 for(const o of items)if(!o.hidden){
  const b=bounds(o)
  include(b.minX,b.minZ,b.maxX+1,b.maxZ+1)
 }
 if(x0>x1)return
 const zoom=limit(Math.min(Math.max(100,width-110)/(x1-x0),Math.max(100,height-120)/(z1-z0)),.000001,22)
 return {x:(x0+x1)/2,z:(z0+z1)/2,zoom,mode:'map' as const}
}
export function surveyTarget(view:View,p:Point){
 return {...view,x:p.x+.5,z:p.z+.5,y:p.y,zoom:Math.min(5,Math.max(.1,view.zoom*10))}
}
