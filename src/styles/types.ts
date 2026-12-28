import type {Bounds,Building,Item,Road} from '../model'
import type {DistrictCandidate,PlanIssue} from '../urban/types'

export type StyleKind=Building['style']|'road'
export type BuildingPalette=Partial<Pick<Building,'wall'|'glass'|'roof'|'trim'|'floor'|'partition'|'facade'|'finish'>>
export type RoadPalette=Partial<Pick<Road,'material'|'sidewalkMaterial'|'markingMaterial'|'lampMaterial'|'poleMaterial'|'plinthMaterial'>>
export type StyleRef={id:string,revision:number}
export type StylePreset=StyleRef&{
 name:string
 appliesTo:StyleKind[]
 building?:BuildingPalette
 road?:RoadPalette
}
export type StyleDraft=Omit<StylePreset,'id'|'revision'>
export type StyleEdit=
 |{action:'create',draft:StyleDraft}
 |{action:'copy'|'rename',ref:StyleRef,name:string}
 |{action:'update',ref:StyleRef,draft:StyleDraft}
 |{action:'delete',ref:StyleRef}
export interface StyleMaterialIssue {
 field:string
 state:string
 message:string
 code:'missing'|'invalid'|'unsafe'
}
export type StyleRequest={ref:StyleRef,target:{id:string}|{area:Bounds},grade?:import('../../engine/road-types.ts').RoadGrade|'old',excludeIds?:string[]}
export interface StylePreview {
 request:StyleRequest
 changes:Item[]
 affected:string[]
 skipped:{id:string,name:string,reason:string}[]
 materials:StyleMaterialIssue[]
 issues:PlanIssue[]
 ready:boolean
 evidence:DistrictCandidate['evidence']
}
