import {buildingGeometry,FLOOR_HEIGHT,generate} from '../../engine/index.ts'
import {bounds,hit,touches,type Bounds,type Item} from '../model'
import type {PlantOptions} from './types'

export const windowGap=(s:PlantOptions)=>s.windowSight?0:s.avoidWindows===undefined?1:s.avoidWindows?3:0
export const sightBox=(b:Bounds)=>({...b,minX:b.minX-3,maxX:b.maxX+3,minZ:b.minZ-3,maxZ:b.maxZ+3})

/** A glass cell facing the exterior reserves the next three cells at its
 * own height. Interior stairwell glass and skylights are not facade windows.
 * Follow the rasterized footprint even for oblique building rotations. */
export function windowRays(o:Extract<Item,{kind:'building'}>,clip:Bounds,charge:(n:number)=>void,visit:(x:number,y:number,z:number)=>void){
 const nearby=sightBox(clip)
 if(o.hidden||!touches(bounds(o),nearby))return
 const shape=buildingGeometry(o),glass=o.glass.split('[')[0]
 const sides=[[0,1],[0,-1],[1,0],[-1,0]]
 const inside=(x:number,z:number)=>shape.contains(x-o.x,z-o.z)
 generate([o],(x,y,z,state)=>{
  charge(1)
  if(y<=o.y||y>=o.y+FLOOR_HEIGHT*o.floors||state.split('[')[0]!==glass||!inside(x,z))return
  for(const [dx,dz] of sides)for(let step=1;step<=3;step++){
   const u=x+step*dx,v=z+step*dz
   if(inside(u,v))break
   if(hit(clip,u,v))visit(u,y,v)
  }
 },nearby)
}
