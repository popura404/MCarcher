import type {Bounds,Item} from '../model'

export interface PlantOptions {
 crownRadius?:number
 heightRange?:[number,number]
 avoidWindows?:boolean
 windowSight?:boolean
 allowCanopyOverWalk?:boolean
 coveragePercent?:number
}
export type Streetscape='none'|'auto'|'arcade'|'shelter'|'railing'
export interface StreetSpec extends PlantOptions {
 streetscape?:Streetscape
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
 coverage?:{area:number,canopy:number,limit:number}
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
export interface LandscapeSpec extends Omit<StreetSpec,'roadId'|'yard'|'streetscape'> {
 railing?:boolean
 promenade?:boolean
 kind:'median'|'park'|'waterfront'
 targetId:string
 key:string
}
export interface LandscapeRecord {
 parameterPack?:import('../urban/types').DistrictSpec['parameterPack']
 version:1
 spec:LandscapeSpec
 area:Bounds
 links:StreetLink[]
}
export interface LandscapeReview extends Omit<StreetReview,'record'|'width'> {
 record:LandscapeRecord
 paths:number
 width?:StreetReview['width']
}
export type StreetLink={key:string,id:string,digest:string}
export interface StreetRecord {
 parameterPack?:import('../urban/types').DistrictSpec['parameterPack']
 version:1
 spec:StreetSpec
 area:Bounds
 links:StreetLink[]
}
export interface StreetReview extends Omit<PlantResult,'items'> {
 registeredTrees:number
 treesComplete:boolean
 record:StreetRecord
 width:ReturnType<typeof import('./width').auditWalkWidth>
 retained:string[]
 removed:string[]
 skippedCount:number
}
