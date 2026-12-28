import type {Point,Bounds,Building,Road,Terrain} from '../model'
import type {RoadGrade} from '../../engine/road-types.ts'
import type {NatureStats} from '../terrain/types'
import type {DistrictSpec,DistrictRevision,DistrictCandidate,PlanIssue,DistrictLot,Counts} from '../urban/types'
import type {RouteRequest} from '../transport/types'

export const CITY_ALGORITHM='waterside-1'
export type XZ=Pick<Point,'x'|'z'>
export type CityStage='site'|'land'|'banks'|'network'|'lots'|'buildings'|'finish'
export interface CitySpec {
 water:'new'|'existing'|'none'
 /** West-to-east controls, including both boundary exits, in world blocks. */
 river:XZ[]
 minWidth:number
 maxWidth:number
 waterY:number
 depth:number
 hills:number
 bank:number
 beach:boolean
 trees:number
 biomes:boolean
 waterBiome:string
 bankBiome:string
 hillBiome:string
 boulevard:RoadGrade
 street:RoadGrade
 walk:boolean
 /** All building counts are hard requirements when enabled. */
 required:boolean
 /** Existing v3 layer and recipe revisions, always resolved on this host. */
 source?:{id:string,revision:number,recipeId?:string,recipeRevision?:number}
}
export type CityDistrict=DistrictSpec&{city:CitySpec}
export interface CityEdit{
 params?:Partial<CitySpec>
 lockIds?:string[]
 unlockIds?:string[]
 grades?:{id:string,grade:RoadGrade}[]
}
export type CityRevision={previous:DistrictCandidate,edit:DistrictRevision,reopening?:boolean}
export type LandLayer={
 stage:'land'|'banks'|'finish',item:Terrain,stats:NatureStats
}
export type LandResult={layers:LandLayer[],issues:PlanIssue[]}
export type LayoutResult={
 omittedStreets?:string[]
 retainedLotIds?:string[]
 repaintLotIds?:string[]
 roads:Road[]
 buildings:Building[]
 lots:DistrictLot[]
 issues:PlanIssue[]
 routes:RouteRequest[]
 cut:number
 fill:number
 piers:number
 placed:Counts
}

/** Links describe what must be rechecked, independent of the review session. */
export type CityLink={
 id:string
 stage:CityStage
 area:Bounds
 needs:string[]
 lot?:string
 entry?:Point
}
export type CityRecord={
 algorithm:typeof CITY_ALGORITHM
 spec:CityDistrict
 variant:number
 links:CityLink[]
 /** Explicit removals only. Logical street names survive ID collisions. */
 omittedStreets?:string[]
 /** Saved parcel geometry is the frame for scoped revisions after reopening.
  * No preview ID, temporary lock or linked-world credentials are archived. */
 parcels?:DistrictLot[]
 digests?:string[]
 defaults?:Pick<CityDistrict,'gap'|'seed'>
 /** Parcel overrides survive even if no building currently occupies a lot. */
 local:{id:string,local:NonNullable<DistrictLot['local']>}[]
}
export type CityScore=import('../urban/types').AlignmentReview&{
 variant:number
 walkDetour:number
 bridge:number
 tunnel:number
 piers:number
 greenLoss:number
 reasons:PlanIssue[]
}
export type LayerReview=Omit<LandLayer,'item'>&{id:string}
export type CityReview={
 record:CityRecord
 layers:LayerReview[]
 scores:CityScore[]
 locks:string[]
 requests:RouteRequest[]
 routes:(Pick<import('../transport/types').RouteReport,'id'|'mode'|'roads'|'length'|'reachable'>&{building?:string})[]
 before:import('../urban/types').SurveyStats
}
