import type {Bounds} from '../model'
import type {DistrictLot,DistrictSpec,Use,Zoning} from './types'

export const zoneNames={any:'',west:'西侧',east:'东侧',north:'北侧',south:'南侧',main:'主干路沿线'}
type Zone=NonNullable<Zoning[Use]>

/** Cardinal directions constrain the entire plot, not only its door or
 * centre. A lot straddling the centre may still be used for another purpose.
 * "main" expresses a frontage preference and is allowed to fall back. */
export function inZone(b:Bounds,area:Bounds,zone?:Zone){
 switch(zone){
  case 'west':return 2*b.maxX<area.minX+area.maxX
  case 'east':return 2*b.minX>area.minX+area.maxX
  case 'north':return 2*b.maxZ<area.minZ+area.maxZ
  case 'south':return 2*b.minZ>area.minZ+area.maxZ
  default:return true
 }
}

/** Even a completely blocked half of the site needs a location for its
 * warning. Do not highlight a vacant plot on the opposite side. */
export function zoneCenter(b:Bounds,y:number,zone?:Zone){
 const px=zone==='west'?0.25:zone==='east'?0.75:0.5
 const pz=zone==='north'?0.25:zone==='south'?0.75:0.5
 return {x:Math.round(b.minX+px*(b.maxX-b.minX)),z:Math.round(b.minZ+pz*(b.maxZ-b.minZ)),y}
}

export function preference(spec:DistrictSpec,use:Use,lot:DistrictLot,main:Set<string>){
 if(!main.has(lot.roadId))return 0
 const zone=spec.zoning?.[use]
 if(zone==='main'||use==='warehouse'&&zone&&zone!=='any')return 2
 return use==='shop'?1:use==='residential'?-.35:0
}

/** Place geographically restricted uses before unconstrained ones. Keep the
 * original large-to-small order for equal priorities and v0.4 projects. */
export function priorities(uses:Use[],spec:DistrictSpec){
 function rank(use:Use){
  const zone=spec.zoning?.[use]
  return !zone||zone==='any'?2:zone==='main'?1:0
 }
 return uses.slice().sort((a,b)=>rank(a)-rank(b))
}
