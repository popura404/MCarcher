import type {Bounds,Building,Item,Point,Project,Road} from '../model'
import type {DistrictBuilding} from '../district-audit'

export type Use='warehouse'|'residential'|'shop'
export type Counts=Record<Use,number>
export type Connection=Point&{roadId?:string}
export interface DistrictSpec {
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
}
export interface PlanOptions {
 signal?:AbortSignal
 onProgress?:(stage:string,done:number,total:number)=>void
 onSurvey?:(survey:Survey)=>void
}
export interface PlanIssue {
 level:'info'|'warning'|'error'
 code:string
 message:string
 point?:Point
 id?:string
}
export interface GroundCell {
 y:number|null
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
 use?:Use
 buildingId?:string
 status:'built'|'available'|'excluded'|'blocked'
 reason?:string
}
export interface LotPlan {
 lots:DistrictLot[]
 buildings:Building[]
 issues:PlanIssue[]
 placed:Counts
 shortfall:Counts
}
export interface PlanBatch {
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
/** Temporary IDs stay in the review graph. Only items and marks enter a project. */
export interface DistrictCandidate {
 spec:DistrictSpec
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
