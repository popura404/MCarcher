import type {Bounds,Building,Item,Point,Project,Road} from '../model'
import type {DistrictBuilding} from '../district-audit'
import type {StyleRef} from '../styles/types'

export type Use='warehouse'|'residential'|'shop'
export type Counts=Record<Use,number>
export type DistrictStyles=Partial<Record<Use|'road',StyleRef>>
export type Zoning=Partial<Record<Use,'any'|'west'|'east'|'north'|'south'|'main'>>
export type Connection=Point&{roadId?:string}
export interface DistrictSpec {
 parameterPack?:{ref:string,version:string,digest:string}
 tree?:{id:string,palette:'camphor'|'banyan'|'flame'}
 fill?:import('../infill/types').FillSpec
 landscape?:import('../streets/types').LandscapeSpec
 street?:import('../streets/types').StreetInput
 estate?:import('../estate/types').EstateSpec
 entranceDesign?:import('../../engine/index.ts').EntranceDesign
 revisit?:string
 shaded?:boolean
 /** Explicit opt-in. Unset keeps the original parcel generator. */
 appearance?:'frontage-v1'
 city?:import('../city/types').CitySpec
 area:Bounds
 connections:Connection[]
 counts:Counts
 seed:number
 mainWidth:number
 branchWidth:number
 sidewalk:number
 /** 支路之间的目标间距，0 表示只铺主路。 */
 spacing:number
 /** 每升降一格需走的最少水平格数。 */
 maxSlope:number
 setback:number
 gap:number
 waterBuffer:number
 noBuild:Bounds[]
 keepIds:string[]
 excludedLotIds:string[]
 zoning?:Zoning
 styles?:DistrictStyles
}
/** Targets are totals for the whole proposal. Retained buildings count
 * toward the requested total and never move to meet a new gap. */
export interface DistrictRevision {
 landscape?:Partial<Omit<import('../streets/types').LandscapeSpec,'targetId'|'kind'|'key'>>
 street?:Partial<Omit<import('../streets/types').StreetInput,'roadId'>>
 estate?:import('../estate/spec').EstateEdit
 city?:import('../city/types').CityEdit
 area?:Bounds
 uses?:Use[]
 lockLotIds?:string[]
 lockAreas?:Bounds[]
 removeRoadIds?:string[]
 rebuildAffected?:boolean
 counts?:Partial<Counts>
 gap?:number
 seed?:number
 excludedLotIds?:string[]
 styles?:DistrictStyles
}
export interface DistrictDiff {
 added:string[]
 changed:string[]
 retained:string[]
 removed:string[]
 affected:string[]
 before:Counts
 gapBefore:number
 gapAfter:number
 accessBefore:number
 accessAfter:number
}
export interface PlanOptions {
 relief?:boolean
 signal?:AbortSignal
 onProgress?:(stage:string,done:number,total:number)=>void
 onSurvey?:(survey:Survey)=>void
 /** For callers verifying the legacy one-batch envelope. */
 singleBatch?:boolean
}
export interface PlanIssue {
 level:'info'|'warning'|'error'
 code:string
 message:string
 suggestion?:string
 stage?:import('../city/types').CityStage
 point?:Point
 id?:string
}
export interface GroundCell {
 y:number|null
 /** Lowest verified solid layer continuously connected to the dry surface. */
 supportY?:number
 water:boolean
 buffer:boolean
 blocked?:string
}
export interface Survey {
 at(x:number,z:number):GroundCell
 issues:PlanIssue[]
 stats:SurveyStats
}
export interface SurveyStats {
 chunks:number
 unknown:number
 water:number
 buffer:number
 protected:number
 reserved:number
 available:number
}
export interface Street {
 id:string
 role:'main'|'branch'
 road:Road
 dependsOn:string[]
 grade:number
 detour?:string
}
export interface RoadNetwork {
 roads:Street[]
 issues:PlanIssue[]
 joins:Point[]
 deadEnds:Point[]
 connected:boolean
}
export interface DistrictLot {
 id:string
 roadId:string
 front:'north'|'east'|'south'|'west'
 bounds:Bounds
 width:number
 depth:number
 y:number
 entry:Point
 sidewalk:Point
 /** Actual trees placed along the pavement of a mixed-use lot. */
 trees?:{x:number,z:number}[]
 use?:Use
 buildingId?:string
 /** Local settings follow a plot and its use, including currently empty
  * plots. They never become defaults for another part of the site. */
 local?:Partial<Record<Use,{gap?:number,seed?:number,style?:StyleRef}>>
 status:'built'|'available'|'excluded'|'blocked'
 reason?:string
}
export interface LotPlan {
 lots:DistrictLot[]
 buildings:Building[]
 details?:Item[]
 retainedLotIds?:string[]
 /** Existing layouts receiving only a new palette, not new buildings. */
 repaintLotIds?:string[]
 issues:PlanIssue[]
 placed:Counts
 shortfall:Counts
}
export interface PlanBatch {
 /** Contiguous slice of a single natural layer's chunk table. */
 tiles?:{start:number,count:number}
 ids:string[]
 estimated:number
 writes:number
}
export interface DistrictAccess {
 checked:number
 passed:number
 failed:number
 unknown:number
 notApplicable:number
 incomplete:number
 buildings:DistrictBuilding[]
}
export interface AlignmentReview {
 selected:boolean
 connected:boolean
 ready:boolean
 usable:number
 missing:number
 earthwork:number
 passed:number
 unresolved:number
}
/** Temporary IDs stay in the review graph. Only items and marks enter a project. */
export interface DistrictCandidate {
 fill?:import('../infill/types').FillReview
 landscape?:import('../streets/types').LandscapeReview
 street?:import('../streets/types').StreetReview
 estate?:import('../estate/types').EstateReview
 estateComparison?:{
  layout:'rows'|'staggered'
  result:{metrics:import('../estate/types').EstateLayout['metrics'],passed:number,longest:number,writes:number}|{reason:string}
 }
 comparison?:import('../city/relief').Comparison
 city?:import('../city/types').CityReview
 spec:DistrictSpec
 alternatives?:AlignmentReview[]
 /** The initial values before any scoped edit. spec keeps the last values
  * displayed in the controls, which may only apply to a subset of lots. */
 layoutDefaults?:Pick<DistrictSpec,'gap'|'seed'>
 /** Only for the paired editor/worker. Never sent in a tool response. */
 reviewKey?:string
 construction?:{cut:number,fill:number,roadColumns:number,footprintColumns:number,writes:number}
 diff?:DistrictDiff
 lockLotIds?:string[]
 lockAreas?:Bounds[]
 items:Item[]
 marks:Project['marks']
 network:RoadNetwork
 lots:DistrictLot[]
 placed:Counts
 shortfall:Counts
 batches:PlanBatch[]
 access:DistrictAccess
 ids:Record<string,string>
 evidence:[number,number,string][]
 issues:PlanIssue[]
 survey:SurveyStats
 ready:boolean
}
