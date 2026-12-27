import type {View} from './model'

// Reuse the flat panorama's maximum 61 × 31 tile budget. A portrait or
// rotated site can spend some of those columns on rows, up to 61 total.
// A normal street-level view keeps the original local rendering window.
export function panoramaRadii(view:View,width:number,height:number,r:number){
 const {zoom,angle,pitch}=view
 const w=width/zoom,d=height/(zoom*Math.max(.2,Math.sin(pitch)))
 if(w<=448&&(zoom>=4||d<=448))return {rx:r,rz:r}
 const c=Math.abs(Math.cos(angle)),s=Math.abs(Math.sin(angle))
 const radius=(a:number)=>Math.max(15,Math.min(30,Math.ceil(a/32+.5)))
 const x=radius(w*c+d*s),z=radius(w*s+d*c)
 if((2*x+1)*(2*z+1)<=1891)return {rx:x,rz:z}
 // Keep the full width of the original eight-district vista at low zoom.
 if(w>=928&&c>.98)return {rx:30,rz:15}
 if(w>=928&&s>.98)return {rx:15,rz:30}
 let rx=15,rz=15,coverage=0
 for(let i=15;i<=x;i++){
  const j=Math.min(z,Math.floor((1891/(2*i+1)-1)/2))
  const ratio=Math.min(i/x,j/z)
  if(ratio>coverage||ratio===coverage&&i*j>rx*rz){rx=i;rz=j;coverage=ratio}
 }
 return {rx,rz}
}
