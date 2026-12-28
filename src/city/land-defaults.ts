import type {Bounds} from '../model'
import type {CityDistrict,CityRevision,XZ} from './types'

/** A local seed edits the chosen parcels, never the river or hill field.
 * The same source seed must also be used on the next full resurvey. */
export function landscapeSpec(spec:CityDistrict,revision?:CityRevision){
 const prior=revision?.previous
 const seed=prior?.layoutDefaults?.seed??prior?.spec.seed??spec.seed
 return seed===spec.seed?spec:{...spec,seed}
}

/** The long central reach leaves room for the north-south bridge. */
export function defaultRiver(area:Bounds):XZ[]{
 const width=area.maxX-area.minX,depth=area.maxZ-area.minZ
 return [[0,.20],[.12,.20],[.24,.27],[.36,.24],[.48,.34],[.58,.34],[.69,.42],[.80,.38],[.91,.49],[1,.49]]
  .map(([x,z])=>({x:area.minX+Math.round(width*x),z:area.minZ+Math.round(depth*z)}))
  .filter((point,index,line)=>!index||line[index-1].x!==point.x)
}
