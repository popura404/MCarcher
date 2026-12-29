import {buildingEntrances,buildingRegions,FLOOR_HEIGHT,inBounds} from '../../engine/index.ts'
import {objectDigest} from '../city/revisit'
import {bounds,type Building,type Item,type Project} from '../model'
import type {EstateRecord} from './types'

export function contentDigest(o:Item){
 const {locked,hidden,...data}=o
 return objectDigest(data)
}

// Local interior, floor and facade edits remain live at the next survey.
// Managed placement and the porch, including its connection, must agree.
export function sameHomePlacement(o:Building,original:Building){
 return o.style==='residential'&&!o.assembly&&o.x===original.x&&o.z===original.z&&o.y===original.y&&
  o.rotation===original.rotation&&o.width===original.width&&o.depth===original.depth&&o.doorOffset===original.doorOffset&&
  JSON.stringify(o.entranceDesign)===JSON.stringify(original.entranceDesign)
}

// An independent furnishing must be a later layer wholly inside one
// existing storey, never a wall, floor, cut or linked assembly member.
export function interiorLayers(project:Project,r:EstateRecord){
 const homes=new Set(r.groups.flat()),owners=new Map<string,string>()
 const rooms:{id:string,body:ReturnType<typeof bounds>,floor:number,roof:number}[]=[]
 for(const o of project.objects){
  if(o.kind==='building'&&homes.has(o.id)&&!o.hidden&&o.rotation%90===0){
   rooms.push({id:o.id,body:buildingRegions(o)[0],floor:o.y,roof:o.y+o.floors*FLOOR_HEIGHT})
  }else if(o.kind==='prefab'&&!o.binding&&!o.selectionMove&&!o.includeAir){
   const b=bounds(o)
   for(const {id,body,floor,roof} of rooms){
    if(b.minX<=body.minX||b.maxX>=body.maxX||b.minZ<=body.minZ||b.maxZ>=body.maxZ||
      b.minY<=floor||b.maxY>=roof)continue
    const y=(b.minY-floor)%FLOOR_HEIGHT
    if(y&&y+b.maxY-b.minY<FLOOR_HEIGHT)owners.set(o.id,id)
   }
  }
 }
 return owners
}

// Ordinary facade changes keep the existing interior layers. Moving the
// house, changing the fit-out, or occupying the doorway is still a conflict.
export function retainedFurnishings(project:Project,next:Building){
 const record=project.estates?.find(r=>r.groups.some(group=>group.includes(next.id)))
 if(!record)return
 const old=project.objects.find(o=>o.id===next.id)
 if(old?.kind!=='building'||!sameHomePlacement(next,old))return
 const interior=['floor','floors','split','furnished','use','finish','partition','autoLayout'] as const
 if(interior.some(k=>old[k]!==next[k])||JSON.stringify(old.floorPlans)!==JSON.stringify(next.floorPlans))return
 const layers=interiorLayers(project,record),doors=buildingEntrances(next)
 return (o:Item)=>{
  if(o.kind!=='prefab'||o.manual||layers.get(o.id)!==next.id)return false
  const box=bounds(o)
  return !doors.some(({x,z,dx,dz})=>[1,2].some(h=>inBounds(box,x-dx,next.y+h,z-dz)))
 }
}

// New homes can follow the original shared layer after a resize. Unrelated
// objects can be anywhere, but the two runs of homes must remain ordered.
export function changedEstateLayer(objects:Item[],r:EstateRecord){
 const homes=r.groups.flat(),shared=[...r.wallIds,...r.pathIds]
 const owned=new Set([...homes,...shared])
 const order=objects.filter(o=>owned.has(o.id)).map(o=>o.id)
 const cut=order.indexOf(shared[0])
 if(cut<1)return shared[0]
 const expected=[...homes.slice(0,cut),...shared,...homes.slice(cut)]
 return expected.find((id,i)=>order[i]!==id)
}
