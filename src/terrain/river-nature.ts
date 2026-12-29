import {unit} from './conditions'
import {lerp} from './tool-geometry'
import type {RiverSegment,XZ} from './tool-types'

const smooth=(t:number)=>t*t*(3-2*t)
const tau=2*Math.PI

/** Seed each reach at its authored start. Changing a different reach or
 * the order of raster sampling cannot move this reach's bends or bars. */
export function meander(s:RiverSegment,a:XZ,length:number,seed:number){
 const intensity=s.nature?.meander??0
 const wavelength=Math.min(112,Math.max(30,s.width*4.5))
 const amplitude=intensity*Math.min(length*.16,s.width*.6+1,15)
 const phase=tau*unit(seed,'meander',a.x,0,a.z)
 const secondary=tau*unit(seed,'meander',a.x,1,a.z)
 return (t:number)=>{
  const fade=smooth(Math.min(1,Math.min(t,1-t)*length/Math.min(length*.45,wavelength*.32)))
  const u=t*length*tau/wavelength
  return amplitude*fade*(Math.sin(u+phase)*.78+Math.sin(u*1.71+secondary)*.22)
 }
}

/** Coherent, independent widening on the two sides. Precompute once per
 * block of channel length, not for every sample in every sweep rectangle. */
export function erodedWidth(s:RiverSegment,a:XZ,length:number,seed:number){
 const amount=s.preset==='natural'&&s.nature?.erosion
 if(!amount||length<3)return
 if(length>65536)throw Error('自然河段过长，请在选区附近补充控制点')
 const max=amount*Math.max(2,Math.min(7,s.width*.3))
 const banks=[0,1].map(side=>{
  const values=new Float64Array(Math.ceil(length)+1)
  const sample=(x:number,scale:number)=>{
   const t=x/scale,i=Math.floor(t)
   const n=(j:number)=>unit(seed,'erosion'+side,a.x,j,a.z)
   return lerp(n(i),n(i+1),smooth(t-i))
  }
  for(let k=1;k<length;k++){
   const fade=smooth(Math.min(1,Math.min(k,length-k)/Math.min(12,length/2)))
   values[k]=fade*max*(sample(k,7)*.7+sample(k,3)*.3)
  }
  return values
 })
 return {max,at(station:number,right:boolean){
  if(station<=0||station>=length)return 0
  const i=Math.floor(station),v=banks[+right]
  return lerp(v[i],v[i+1],station-i)
 }}
}

/** Sandbars follow the channel in distance / lateral-offset coordinates.
 * Reserve both ends of each reach and keep a central path open. */
export function sandbars(s:RiverSegment,a:XZ,length:number,seed:number){
 const density=s.preset==='natural'&&s.nature?.bars
 if(!density||s.width<5||length<10)return
 const count=Math.min(128,Math.max(1,Math.floor(length/Math.min(48,Math.max(16,s.width*1.6)))))
 const period=length/count
 // Grow islands in a fixed seeded order. The fractional part expands a
 // single ellipse, so even a short reach can display intermediate density.
 const rank=new Uint8Array(count)
 Array.from({length:count},(_,i)=>({i,n:unit(seed,'sandbar',a.x,i*8,a.z)}))
  .sort((a,b)=>a.n-b.n).forEach(({i},j)=>rank[i]=j)
 const shapes=Array.from({length:count},(_,i)=>{
  const fraction=Math.min(1,density*count-rank[i])
  if(fraction<=0)return
  const sample=(n:number)=>unit(seed,'sandbar',a.x,i*8+n,a.z)
  const side=sample(1)<.5?-1:1
  const center=period*(i+.4+.2*sample(2))
  const half=Math.min(26,period*(.19+.1*sample(3)))
  const width=Math.max(.7,Math.min(8,s.width*(.08+.05*sample(4))))
  const offset=side*s.width*(.19+.045*sample(5))
  return {center,half,width,offset,fraction}
 })
 return (station:number,signed:number)=>{
  const bar=shapes[Math.floor(station/period)]
  if(!bar||Math.abs(signed)<.8)return false
  const t=(station-bar.center)/bar.half
  const u=(signed-bar.offset*(1+.14*t))/bar.width
  return t*t+u*u<bar.fraction
 }
}
