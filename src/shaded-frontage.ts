import {generate} from '../engine/index.ts'
import {transformXZ} from '../engine/states.ts'
import {checkRange,EDGE} from './design-limits'
import {Site} from './districts/site'
import {shopHouse,shopDoorOffsets,lobbyDoorOffset} from './districts/shaded-buildings'
import {planTreeRows,streetTree,type TreeSpot} from './districts/shaded-trees'
import {planFrontage,type FrontageOptions,type FrontageResult} from './frontage'
import {bounds,fresh,shift,span,touches,valid,type Building,type Item,type Project,type Road} from './model'
import {proposal} from './planner'
import {SceneIndex} from './spatial'
import {SHADED_DEFAULTS} from './urban/spec'

export type ShadedOptions=Pick<FrontageOptions,'side'|'start'|'count'|'gap'|'setback'|'floors'>&{trees?:boolean}
export interface ShadedResult extends FrontageResult {buildings:Building[],trees:TreeSpot[]}

function checkStreet(r:Road){
 valid(r)
 const [start,next]=r.points,dx=Math.sign(next.x-start.x),dz=Math.sign(next.z-start.z)
 if(r.network||dx*dz||r.points.some((p,i)=>p.y!==start.y||i>0&&
  (Math.sign(p.x-r.points[i-1].x)!==dx||Math.sign(p.z-r.points[i-1].z)!==dz)))
  throw Error('林荫商住楼适用于平坦、东西或南北走向的普通直路。请单独选择直路段。')
 if(r.sidewalk<2)throw Error('林荫商住楼需要每侧至少 2 格人行道。')
}

// Keep the original sidewalk free. Plant on the adjoining apron and probe
// actual lamp cells rather than guessing spacing or half-cell rounding.
function plant(s:Site,road:Road,project:Project,others:SceneIndex,slot:Building,
 x:number,z:number,setback:number,i:number,dense:boolean){
 const {y,rotation}=slot
 const [tx,tz]=[[1,0],[0,1],[-1,0],[0,-1]][rotation/90]
 const distance=setback
 const point=(u:number,v:number,h=0)=>({x:x+tx*u-tz*v,y:y+h,z:z+tz*u+tx*v})
 const a=point(-12,distance),b=point(12,distance)
 const lamps:{x:number,z:number,radius:number}[]=[]
 if(road.lamps)generate([road],(x,_y,z,block)=>{
  if(block!=='minecraft:air')lamps.push({x,z,radius:2})
 },span(point(-12,setback+1,1),point(12,setback+road.sidewalk,1)))
 const doors:number[]=[...shopDoorOffsets,lobbyDoorOffset]
 const spots=planTreeRows({
  start:[a.x,a.z],end:[b.x,b.z],sides:['left'],offset:0,margin:dense?4:6,spacing:dense?8:11,
  avoid:lamps,seed:1997+i*73,canPlant:({station})=>{
   const u=station-12
   if(doors.includes(u))return false
   // Keep crowns clear of intersections, neighbouring designs and protected
   // plots. Only the selected road may run under the new branches.
   const canopy=span(point(u-6,distance-2),point(u+6,distance+5,15))
   if([canopy.minX,canopy.minZ,canopy.maxX,canopy.maxZ].some(v=>Math.abs(v)>EDGE))return false
   if(project.zones.some(zone=>touches(canopy,zone)))return false
   return !others.query(canopy).some(o=>touches(bounds(o),canopy))
  }
 })
 if(spots.length){
  const row=s.layer('行道树 · '+(i+1)+'号楼前')
  for(const p of spots)streetTree(row.at(p.x-x,p.z-z,p.rotation),p.form,p.seed)
 }
 return spots
}

/** Reserve the building, projecting facade and apron in one placement.
 * The resulting shop doors face the selected road in all four rotations. */
export function planShadedFrontage(road:Road,options:ShadedOptions,project:Project):ShadedResult{
 checkStreet(road)
 const {trees=true,setback=trees?SHADED_DEFAULTS.setback:2,floors=6,gap=1}=options
 if(!Number.isInteger(setback)||setback<(trees?5:2)||setback>12)
  throw Error(trees?'带行道树时请将退让设为 5–12 格，为店铺雨棚和树冠留出空间。':'请留出 2–12 格商铺门前退让，含 2 格雨棚。')
 if(!Number.isInteger(floors)||floors<5||floors>7)throw Error('请选择 5–7 层，含首层商铺。')
 const slots=planFrontage(road,{...options,style:'residential',width:25,depth:13+setback,floors,gap,setback:0},project)
 const others=new SceneIndex(project.objects.filter(o=>!o.hidden&&o.kind!=='terrain'&&o.id!==road.id))
 const buildings:Building[]=[],items:Item[]=[],spots:TreeSpot[]=[]
 let pitches=0
 for(const [i,slot] of slots.items.entries()){
  if(slot.kind!=='building')throw Error('商住楼缺少建筑地块')
  const [u,v]=transformXZ(12,12,slot.width,slot.depth,slot.rotation/90,false)
  const x=slot.x+u,z=slot.z+v,s=new Site()
  shopHouse(s,0,0,slot.rotation,floors,i)
  s.paving.at(0,0,slot.rotation).ground(-12,1,12,setback)
  if(trees){
   // Alternate three and two pitches. On lamp-lined roads probe all
   // three opportunities, since poles already remove planting sites.
   const dense=road.lamps||i%4<2
   pitches+=dense?3:2
   spots.push(...plant(s,road,project,others,slot,x,z,setback,i,dense))
  }
  // Compile in local coordinates, then check the translated geometry
  // against the user's protection zones. No source object is mutated.
  const batch=proposal(JSON.stringify({operations:s.operations()}),fresh())
  for(const member of batch.objects){
   const o=shift(member,x,slot.y,z)
   checkRange(o,project)
   if(o.kind==='building'){
    o.name=road.name.slice(0,80)+' · '+(i+1)+'号商住楼'
    buildings.push(o)
   }
   items.push(o)
  }
 }
 const warnings=slots.warnings.slice()
 if(trees&&spots.length<pitches)warnings.push('部分树位靠近路灯、路口或保护范围，已留空。')
 return {items,buildings,trees:spots,skipped:slots.skipped,warnings}
}
