import type {Point,Road} from '../../engine/model.ts'
import type {RoadGrade,StructureKind} from '../../engine/road-types.ts'
export type Issue={
 code:string,level:'error'|'warning',message:string,point:Point,roadId?:string,objectId?:string,
 suggestion?:string,shortfall?:number,count?:number
}
export type Junction=Point&{
 id:string,layer:number,roads:string[],kind:string,arms:number
}
export type NetworkEdge={
 from:string,to:string,roadId:string,grade?:RoadGrade,length:number,layer:number,vehicles:boolean,pedestrians:boolean,
 freight:boolean
}
export type NetworkGraph={
 nodes:Junction[],edges:NetworkEdge[],issues:Issue[]
}
export type RouteMode='vehicle'|'walk'|'freight'
/** Points are supporting surface coordinates, not the player's feet. */
export type RouteRequest={
 id:string,mode:RouteMode,from:Point,to:Point,fromRoad?:string,toRoad?:string,building?:string,required?:boolean
}
export type RouteReport={
 id:string,mode:RouteMode,reachable:boolean,roads:string[],path:Point[],length:number,issues:Issue[]
}
export type ProfilePoint=Point&{
 roadId:string,along:number,ground:number|null,water:number|null,kind:StructureKind,
 clearance:number,cut:number,fill:number,depth?:number,support?:string
}
export type StructureResult={
 roads:Road[],issues:Issue[],profile:ProfilePoint[],cut:number,fill:number,piers:number,works:number
}
