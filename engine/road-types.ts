import type {Point,Road} from './model.ts'

export const GRADES=['L1','L2','L3','L4','L5','L6','L7'] as const
export type RoadGrade=typeof GRADES[number]
export type Shape='line'|'arc'|'smooth'|'rounded'|'circle'|'loop'|'roundabout'
export type RoadDirection='both'|'forward'|'reverse'
export type EndType='open'|'external'|'reserve'|'end'|'circle'|'tee'
export type BandKind='lane'|'median'|'shoulder'|'cycle'|'sidewalk'|'green'|'path'|'shared'
export type Band={kind:BandKind,width:number,material?:string,direction?:RoadDirection}
export type RoadPreset={
 grade:RoadGrade,name:string,section:Band[],minWidth:number,maxWidth:number,
 minRadius:number,maxSlope:number,clearance:number,lampSpacing:number,
 vehicles:boolean,pedestrians:boolean,freight:boolean,markings:boolean
}
export type StructureKind='ground'|'bridge'|'viaduct'|'tunnel'|'ramp'
/** All distance fields are horizontal chainage, in blocks from the first sample. */
export type RoadSpan={
 from:number,to:number,kind:StructureKind,section?:Band[],lampSpacing?:number,
 material?:string,clearance?:number,pierSpacing?:number,keepWater?:boolean,
 maxCut?:number,maxFill?:number,lining?:string,rail?:string,light?:string,foundation?:string
}
export type RoadPort=Point&{id:string,layer:number,end?:EndType}
export type Crossing=Point&{id:string,width?:number}
export type TurnRule={at:Point,to:string,allow:boolean}
/** Surface and clearance are generated separately. These inclusive solid or
 * air columns are a reviewed snapshot of the setting-out and structural work. */
export type RoadWork={x:number,z:number,lo:number,hi:number,state:string,role:string}
export type RoadNetwork={
 version:1,grade:RoadGrade,shape:Shape,controls:Point[],radius?:number,
 layer:number,direction:RoadDirection,ports:RoadPort[],crossings:Crossing[],turns:TurnRule[],
 section:Band[],spans:RoadSpan[],minRadius:number,maxSlope:number,
 vehicles:boolean,pedestrians:boolean,freight:boolean,connector?:'ramp',
 style?:{id:string,revision:number},works?:RoadWork[]
}
export type RoadOptions=Partial<Omit<RoadNetwork,'version'|'grade'|'controls'|'works'>> &
 Partial<Omit<Road,'kind'|'id'|'points'|'network'|'sidewalkProfile'|'sidewalkDetail'>>
export type GradedCell=Point&{
 roadId:string,kind:BandKind,along:number,lateral:number,layer:number,structure:StructureKind,
 state:string,clearance:number,edge:boolean,crossing:boolean,junction:boolean,lamp:boolean
 /** Surface light in a narrow walk. Only lamp=true occupies headroom. */
 insetLight?:boolean
 /** Same-level contributors at an overlap. Absent for a single road. */
 roadIds?:string[],direction?:RoadDirection,band?:number,width?:number
}
