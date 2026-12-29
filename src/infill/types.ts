import type {Bounds} from '../model'
import type {EstateRecord} from '../estate/types'
import type {LandscapeRecord,StreetRecord} from '../streets/types'

export interface FillSpec {
 roadId:string
 additionalRoadIds?:string[]
 era:'factory'|'nineties'|'garden'|'tower'|'renewal'
 maxEstates:number
 homesPerEstate:number
 maxFrontages:number
 planting?:boolean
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
