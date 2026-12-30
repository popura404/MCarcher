import type {Bounds} from '../model'
import type {EstateRecord} from '../estate/types'
import type {LandscapeRecord,StreetRecord} from '../streets/types'

export interface FillSpec {
 from?:string
 mode?:'replay'|'vacant'
 roadId:string
 additionalRoadIds?:string[]
 era:'factory'|'nineties'|'garden'|'tower'|'renewal'
 maxEstates:number
 homesPerEstate:number
 maxFrontages:number
 maxParks?:number
 maxParking?:number
 maxActivity?:number
 planting?:boolean
}
export interface FillRecord {
 parameterPack?:import('../urban/types').DistrictSpec['parameterPack']
 version:1
 area:Bounds
 seed:number
 noBuild:Bounds[]
 keepIds:string[]
 fill:Omit<FillSpec,'from'|'mode'>
 ids:string[]
 digest:string
}
export interface FillParcel {
 roadId?:string
 kind:'frontage'|'estate'|'park'|'parking'|'activity'|'vacant'
 bounds:Bounds
 reason:string
 ids:string[]
}
export interface FillReview {
 street?:StreetRecord
 additionalStreets?:StreetRecord[]
 estates:EstateRecord[]
 landscapes:LandscapeRecord[]
 parcels:FillParcel[]
 estimate:{
  buildings:number
  frontages:number
  shops:number
  estates:number
  parks:number
  parking:number
  activity:number
  vacant:number
  coverage:number
  walkColumns:number
  changedColumns:number
  writes:number
 }
}

export function fillStreets(review:FillReview){
 return review.street?[review.street,...review.additionalStreets??[]]:[]
}
