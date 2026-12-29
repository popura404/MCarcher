import type { Building } from './model.ts'
import { inverseXZ, transformXZ } from './states.ts'

type Pair=[number,number]
type Shape=Pick<Building,'width'|'depth'|'rotation'>

/** Clockwise degrees. Full turns and negative zero have a single representation. */
export function normalizeBuildingRotation(degrees:number):number {
  if(!Number.isFinite(degrees))return 0
  const r=degrees%360
  return (r<0?360+r:r)%360||0
}

/** Block centres in both spaces use integer coordinates. World coordinates
 * below are relative to the minimum corner of the *occupied* bounding box. */
export interface BuildingGeometry {
  width:number
  depth:number
  oblique:boolean
  forward:Pair
  project:(x:number,z:number)=>Pair
  toWorld:(x:number,z:number)=>Pair
  toLocal:(x:number,z:number)=>Pair
  contains:(x:number,z:number)=>boolean
  /** A door on an interior partition, with room for the two approaches.
   * Side doors face local +X, the others face local +Z. */
  door:(x:number,z:number,side?:boolean,paired?:boolean)=>Pair
  /** The two parallel flights stay cardinal: Minecraft stairs rise along a
   * single block axis. Accepts the local shaft and its two landing rows. */
  stair:(x:number,z:number)=>Pair
}

// Shared by the clipping, preview, audit and export passes. Never cache
// project objects: editing a building's angle must invalidate its transform.
const cache=new Map<string,BuildingGeometry>()
export function buildingGeometry({width:w,depth:d,rotation}:Shape):BuildingGeometry {
  const angle=normalizeBuildingRotation(rotation),key=w+','+d+','+angle
  const existing=cache.get(key)
  if(existing)return existing
  const result=createGeometry(w,d,angle)
  if(cache.size>=256)cache.clear()
  cache.set(key,result)
  return result
}

const directions:Pair[]=[[0,1],[-1,0],[0,-1],[1,0]]
function createGeometry(w:number,d:number,angle:number):BuildingGeometry {
  const turn=Math.round(angle/90)%4
  if(angle%90===0){
    const width=turn%2?d:w,depth=turn%2?w:d
    const project=(x:number,z:number)=>transformXZ(x,z,w,d,turn,false)
    return {width,depth,oblique:false,forward:[...directions[turn]],
      project,toWorld:project,door:project,stair:project,toLocal:(x,z)=>inverseXZ(x,z,w,d,turn,false),
      contains:(x,z)=>x>=0&&z>=0&&x<width&&z<depth}
  }
  const rad=angle*Math.PI/180,c=Math.cos(rad),s=Math.sin(rad)
  const cx=(w-1)/2,cz=(d-1)/2
  // The continuous rectangle extends half a block beyond each local centre.
  // Its AABB sets the lattice phase. A tapered tip can leave an outer row
  // empty, so trim it before using the bounding box as the placement anchor.
  let width=Math.round(Math.abs(c)*w+Math.abs(s)*d)
  let depth=Math.round(Math.abs(s)*w+Math.abs(c)*d)
  let ox=(width-1)/2,oz=(depth-1)/2
  const project=(x:number,z:number):Pair=>[ox+c*(x-cx)-s*(z-cz),oz+s*(x-cx)+c*(z-cz)]
  // A half-open local pixel resolves exact 45-degree ties consistently,
  // independent of chunk order and of the world origin.
  const ux=(x:number,z:number)=>Math.floor(cx+c*(x-ox)+s*(z-oz)+.5+1e-10)
  const uz=(x:number,z:number)=>Math.floor(cz-s*(x-ox)+c*(z-oz)+.5+1e-10)
  const toLocal=(x:number,z:number):Pair=>[ux(x,z),uz(x,z)]
  function contains(x:number,z:number){
    const u=ux(x,z),v=uz(x,z)
    return u>=0&&u<w&&v>=0&&v<d
  }
  function column(x:number){
    for(let z=0;z<depth;z++)if(contains(x,z))return true
    return false
  }
  function row(z:number){
    for(let x=0;x<width;x++)if(contains(x,z))return true
    return false
  }
  if(!column(0)){ox--;width--}
  if(!column(width-1))width--
  if(!row(0)){oz--;depth--}
  if(!row(depth-1))depth--
  function toWorld(x:number,z:number):Pair {
    const [a,b]=project(x,z),i=Math.round(a),j=Math.round(b)
    if(x<0||z<0||x>=w||z>=d||contains(i,j))return [i||0,j||0]
    // A rounded corner can land just outside the footprint.
    let best=Infinity,nearest:Pair=[i,j]
    for(let k=i-1;k<=i+1;k++)for(let l=j-1;l<=j+1;l++){
      const error=(k-a)**2+(l-b)**2
      if(error<best&&contains(k,l)){best=error;nearest=[k,l]}
    }
    return nearest
  }

  const [fx,fz]=directions[turn],sx=w-4,mid=Math.floor((d-5)/2)+2
  // The desired centre sits close to the side wall. Find the nearest
  // cardinal 2×7 flight and a one-cell return aisle inside the shell.
  let anchor:Pair|undefined
  function stair(x:number,z:number):Pair {
    if(!anchor){
      const [a,b]=project(sx+.5,mid),i=Math.round(a-fz*.5),j=Math.round(b+fx*.5)
      let best=Infinity
      for(let k=i-5;k<=i+5;k++)for(let l=j-5;l<=j+5;l++){
        const err=(k+fz*.5-a)**2+(l-fx*.5-b)**2
        if(err>=best)continue
        let fits=true
        for(const lane of [-1,1])for(const v of [-3,3]){
          const [u,t]=toLocal(k+lane*fz+v*fx,l-lane*fx+v*fz)
          if(u<1||u>w-2||t<1||t>d-2)fits=false
        }
        if(fits){anchor=[k,l];best=err}
      }
      anchor??=[i,j]
    }
    return [anchor[0]+(x-sx)*fz+(z-mid)*fx,anchor[1]-(x-sx)*fx+(z-mid)*fz]
  }
  function door(x:number,z:number,side=false,paired=false):Pair{
    const [a,b]=project(x,z),i=Math.round(a),j=Math.round(b)
    const dx=side?fz:fx,dz=side?-fx:fz
    // Two partitions separated by a single passage need their thresholds
    // two cardinal steps apart, even when the wall turns through 45°.
    const close=paired?door(x,z-2):undefined
    const [mx,mz]=stair(sx,mid)
    const shaft=(u:number,v:number)=>{
      const lane=(u-mx)*fz-(v-mz)*fx
      return lane>=0&&lane<=1&&Math.abs((u-mx)*fx+(v-mz)*fz)<=3
    }
    let best=Infinity,p:Pair=[i,j]
    for(let u=i-1;u<=i+1;u++)for(let v=j-1;v<=j+1;v++){
      const error=(u-a)**2+(v-b)**2
      if(error>=best||shaft(u,v)||shaft(u-dx,v-dz)||shaft(u+dx,v+dz))continue
      if(close&&(u-close[0])*dx+(v-close[1])*dz<2)continue
      const left=toLocal(u-dx,v-dz),right=toLocal(u+dx,v+dz)
      if([left,right].every(([x,z])=>x>0&&z>0&&x<w-1&&z<d-1)){
        best=error;p=[u,v]
      }
    }
    return p
  }
  return {width,depth,oblique:true,forward:[-s,c],project,toWorld,toLocal,contains,stair,door}
}
