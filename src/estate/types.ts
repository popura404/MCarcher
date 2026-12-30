import type {Bounds,Item,Point} from '../model'
import type {DistrictSpec} from '../urban/types'
import type {Facade} from '../../engine/model.ts'

export type EstateEra='factory'|'nineties'|'garden'|'tower'|'renewal'
export type WallStyle='brick'|'rail'|'hedge'|'openHedge'
export type WalkSurface='plain'|'brick'|'stone'
export type EraMode='keep'|'reset'|'keepWall'
export type EstateEdit={gateOffset:number,gateKey?:string}|{era:EstateEra,eraMode?:EraMode}|
 {count?:number,crowding?:number}|{home:number,plinthHeight:number}|
 {wall?:{style?:WallStyle,plaques?:boolean},walk?:{surface:WalkSurface}}|{home:number,facade:Facade}

export type RectXZ=Omit<Bounds,'minY'|'maxY'>
export interface EstateGate {
 key:string
 use?:'mixed'|'vehicle'
 required:boolean
 side:'north'|'east'|'south'|'west'
 offset:number
 width:number
 targetRoadIds:[string]
}
export interface EstateSpec {
 version:1
 key:string
 era?:EstateEra
 generator?:{ref:string,version:string,digest:string}
 facades?:{home:number,facade:Facade}[]
 plinths?:{home:number,plinthHeight:number}[]
 boundary:RectXZ
 layout:'rows'|'staggered'
 crowding:number
 minGap?:number
 building:{width:number,depth:number,floors:number,plinthHeight:number}
 wall:{height:number,postEvery:number,thickness:number,style?:WallStyle,plaques?:boolean}
 walk?:{mainWidth:number,branchWidth:number,surface:WalkSurface}
 gates:EstateGate[]
 greenReservePercent:number
}
export type EstateDistrict=DistrictSpec&{estate:EstateSpec}
export interface EstateLayout {
 items:Item[]
 groups:string[][]
 wallIds:string[]
 pathIds:string[]
 target:Point
 targets:Point[]
 metrics:{
  coverage:number
  builtCoverage:number
  floorRatio:number
  greenPercent:number
  minGap:number|null
  rows:number
  columns:number
 }
}
// Logical names survive a revision. Only the host can issue scene IDs.
export interface EstateRecord extends Omit<EstateLayout,'items'|'metrics'> {
 algorithm:'estate-1'
 pendingClosure?:true
 spec:EstateDistrict
 gateBindings?:{key:string,roadId:string,required:boolean,use?:EstateGate['use']}[]
 ids:Record<string,string>
 groundY:number
 digests:string[]
}
export interface EstateReview {
 removed?:string[]
 requestedFacades?:string[]
 plants?:import('../streets/gates').GatePlants
 retained:string[]
 record:EstateRecord
 metrics:EstateLayout['metrics']
 evidence:Omit<import('./audit').EstateAudit,'access'|'issues'>
}
