import type {Bounds,Item} from '../model'
import type {DistrictSpec} from '../urban/types'

export interface StreetSpec {
 roadId:string
 seed:number
 density:number
 spacing:number
 setback:number
 palette:'mixed'|'camphor'|'banyan'|'flame'
 furniture:boolean
 yard:boolean
 minimumTrees:number
 clearWidth:number
}
export interface PlantResult {
 items:Item[]
 target:number
 trees:number
 shrubs:number
 furniture:number
 skipped:{key:string,x:number,z:number,reason:string}[]
}
export interface StreetInput extends StreetSpec {
 paving?:string
 pavingOnly?:boolean
}
export type StreetDistrict=DistrictSpec&{street:StreetInput}
export type StreetLink={key:string,id:string,digest:string}
export interface StreetRecord {
 version:1
 spec:StreetSpec
 area:Bounds
 links:StreetLink[]
}
export interface StreetReview extends Omit<PlantResult,'items'> {
 record:StreetRecord
 width:ReturnType<typeof import('./width').auditWalkWidth>
 retained:string[]
 removed:string[]
 skippedCount:number
}
