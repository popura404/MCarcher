import {FLOOR_HEIGHT,AIR,generate,buildingPlan,type Building} from '../engine/index.ts'
import {floorLayout} from '../engine/buildings.ts'
import {canonicalState} from '../engine/states.ts'

export type Side='front'|'right'|'back'|'left'
export type Plane={width:number,height:number,blocks:Uint16Array,depths:Uint8Array}
export type BuildingDrawing={index:number,side:Side,palette:string[],elevation:Plane,plan:Plane,roof?:Plane}
export type DrawingRequest={b:Building,index:number,side:Side,roof:boolean}
export function drawing({b,index,side,roof}:DrawingRequest):BuildingDrawing{
 if(!Number.isInteger(index)||index<0||index>=b.floors)throw Error('楼层超出范围')
 const local={...b,x:0,y:0,z:0,rotation:0}
 const {width:w,depth:d}=local,h=b.floors*FLOOR_HEIGHT+3,base=index*FLOOR_HEIGHT
 const palette=[AIR],ids=new Map([[AIR,0]])
 function id(s:string){
  let n=ids.get(s)
  if(n===undefined){n=palette.length;ids.set(s,n);palette.push(s)}
  return n
 }
 function plane(width:number,height:number):Plane{
  return {width,height,blocks:new Uint16Array(width*height),depths:new Uint8Array(width*height)}
 }
 // Trace just the frontmost column of the chosen wall. Local X grows to
 // the viewer's right when standing outside the south-facing entrance.
 const elevation=plane(side==='front'||side==='back'?w:d,h)
 const face={front:{minZ:d-1},back:{maxZ:0},right:{minX:w-1},left:{maxX:0}}[side]
 generate([local],(x,y,z,s)=>{
  const column=side==='front'?x:side==='right'?d-1-z:side==='left'?z:w-1-x
  const q=(h-1-y)*elevation.width+column
  elevation.blocks[q]=id(s)
  elevation.depths[q]=y
 },face)
 // Plan cut at two blocks above the slab. Retain stair treads in the well
 // even when a higher tread rises above the normal cut.
 const plan=plane(w,d)
 generate([local],(x,y,z,s)=>{
  if(s===AIR||(y-base>2&&!s.startsWith('minecraft:oak_stairs[')))return
  const q=z*w+x
  plan.blocks[q]=id(s)
  plan.depths[q]=y-base
 },{minY:base,maxY:base+(index<b.floors-1?5:4)})
 const out:BuildingDrawing={index,side,plan,elevation,palette}
 if(roof){
  const top=out.roof=plane(w,d)
  generate([local],(x,y,z,s)=>{
   if(s===AIR)return
   top.blocks[z*w+x]=id(s);top.depths[z*w+x]=y-h+3
  },{minY:h-3})
 }
 return out
}
export function layoutAt(b:Building,index:number){
 const p=buildingPlan(b),l=floorLayout(b,index)
 return {p,l,use:b.floorPlans?.[index]?.use??b.use??'auto'}
}
export function resolveFinish(b:Building,index:number){
 const q=b.floorPlans?.[index]
 return {glass:canonicalState(b.glass),floor:canonicalState(q?.floor??b.floor)}
}
