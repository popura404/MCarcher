import {buildingEntries,buildingEntrances,buildingGroundY,inBounds,type BuildingEntrance} from '../engine/index.ts'
import type {Building,Point} from './model'
import {flight,rampSlab} from '../engine/porch-run.ts'
import type {DistrictGrid} from './district-sample'
import {normals,uncertain,type walkers,type Obstruction} from './district-walk'
import {foundationIssue} from './entrance-support'
import {terrainBase} from '../engine/foundation.ts'
import {materialResolver} from './terrain/properties'

export function checkSupport(g:DistrictGrid,b:Building){
 if(!b.entranceDesign)return
 return foundationIssue(b,materialResolver(g.blocks),(x,y,z)=>g.get(x,y,z))
}

function channel(b:Building,{x,z,dx,dz}:BuildingEntrance){
 const at=(d:number)=>({x:x+d*dx,y:b.y+1,z:z+d*dz})
 return {door:at(0),inside:at(-1),outside:at(1)}
}

/** Keep the existing main-entrance API for frontage and transport planning. */
export function districtEntries(b:Building){
 return buildingEntrances(b).map(l=>channel(b,l))
}

/** A lane starts at a leaf of one door. For wide openings a narrower
 * stair may require a sideways step on the last row of the landing. */
export function entryGroups(b:Building){
 return buildingEntries(b).map(entry=>{
  const porch=b.entranceDesign?.entries?.find(o=>o.key===entry.key)?.porch??b.entranceDesign?.porch
  const center=Math.floor((entry.lanes.length-1)/2)
  const lanes=entry.lanes.map((l,i)=>{
   const points=channel(b,l),run=[points.outside]
   // The shop-house recipe reserves each shop aisle to local z=2 and
   // the separate lobby to z=9. A later manual layer can still close it.
   const depth=b.assembly?.recipe==='shop-house'?(entry.key==='main'?3:10):1
   const aisle=Array.from({length:depth},(_,j)=>({x:l.x-(j+1)*l.dx,y:b.y+1,z:l.z-(j+1)*l.dz}))
   if(porch){
    const {dx,dz}=l,{depth,stairWidth}=porch,h=b.y-buildingGroundY(b)
    let shift=0
    function add(d:number){
     run.push({x:l.x+d*dx+shift*dz,y:b.y+1-Math.max(0,d-depth-1),z:l.z+d*dz-shift*dx})
    }
    for(let d=2;d<=depth;d++)add(d)
    while(h&&Math.abs(i+shift-center)>Math.floor(stairWidth/2)){
     shift+=Math.sign(center-i)
     add(depth)
    }
    if(porch.approach){
     for(const {d,u,drop} of flight(porch,h))
      run.push({x:l.x+d*dx+u*dz,y:b.y+1-drop,z:l.z+d*dz-u*dx})
    }else for(let d=depth+1;d<=depth+h+1;d++)add(d)
   }
   return {...points,run,aisle,porch}
  })
  return {...entry,lanes}
 })
}
export type EntryGroup=ReturnType<typeof entryGroups>[number]
type Lane=EntryGroup['lanes'][number]

/** Width is per continuous opening. Adjacent door leaves that converge
 * on one stair only provide one lane at the narrowest cross section. */
export function measureLanes({lanes,minWidth}:EntryGroup,checks:(Obstruction|undefined)[],allowUnknown=false){
 const open:Lane[]=[]
 let max=0,start=0
 for(let i=0;i<=lanes.length;i++){
  const issue=checks[i]
  if(i<lanes.length&&(!issue||allowUnknown&&uncertain(issue)))continue
  const run=lanes.slice(start,i)
  const width=new Set(run.map(l=>{
   const p=l.run.at(-1)!
   return p.x+','+p.z
  })).size
  max=Math.max(max,width)
  if(width>=minWidth)open.push(...run)
  start=i+1
 }
 return {max,open}
}

/** Inspect the same real cells for entry-only review and for estate
 * routing. A pass on a nearby stair cannot hide a defective straight run. */
export function checkLane(g:DistrictGrid,walk:ReturnType<typeof walkers>,b:Building,lane:Lane):Obstruction|undefined{
 const {door,aisle,outside,run,porch}=lane
 const dir=normals.findIndex(([dx,dz])=>outside.x-door.x===dx&&outside.z-door.z===dz)
 const ground=buildingGroundY(b)
 // A walkable top face alone cannot prove a solid plinth. Include the
 // actual threshold and the reserved indoor aisle as well as the run.
 function support({x,y,z}:Point,stair=false,landing=false,slab=false):Obstruction|undefined{
  if(!inBounds(g.box,x,ground-1,z))return {code:'SEARCH_LIMIT',at:{x,y:ground-1,z}}
  for(let sy=ground-1;sy<y;sy++){
   const cell=g.get(x,sy,z),at={x,y:sy,z},shape=walk.classify(cell)
   if(slab&&sy===y-1){
    if(cell.state!==rampSlab||cell.objectId!==b.id||cell.protected||cell.blockEntity)
     return shape==='unknown'&&cell.state!==rampSlab?walk.unknown(at,cell):{code:'ENTRY_BLOCKED',at}
    continue
   }
   if(shape==='unknown')return walk.unknown(at,cell)
   if(shape!==(stair&&sy===y-1?'stairs':'solid'))return {code:'ENTRY_UNSUPPORTED',at}
   if(sy>=ground&&(cell.protected||cell.blockEntity||!landing&&cell.objectId!==b.id))
    return {code:'ENTRY_BLOCKED',at}
  }
 }
 let doubt:Obstruction|undefined
 for(const at of [...aisle,door,outside]){
  const check=walk.stand(at,dir,at===door&&b.style!=='warehouse')
  // A suspended floor or cellar has an intentional void underneath it.
  // Its actual load paths are checked separately by checkSupport.
  if(!('code' in check)&&terrainBase(b)&&at!==outside){
   const floor=g.get(at.x,at.y-1,at.z)
   if(floor.objectId!==b.id||floor.protected||floor.blockEntity)
    return {code:'ENTRY_BLOCKED',at:{...at,y:at.y-1}}
  }
  const issue='code' in check?check:porch&&at!==outside&&!terrainBase(b)?support(at):undefined
  if(issue){
   if(!uncertain(issue))return issue
   doubt??=issue
  }
 }
 if(!porch||doubt)return doubt
 const extended=flight(porch,b.y-ground)
 for(const [i,at] of run.entries()){
  const {x,y,z}=at,base={x,y:y-1,z}
  if(!inBounds(g.box,x,ground-1,z)||!inBounds(g.box,x,y+1,z))return {code:'SEARCH_LIMIT',at}
  const surface=extended[i-porch.depth]?.surface
  const slab=surface==='slab'
  const current=walk.stand(at,dir,false,slab?b.id:undefined)
  if('code' in current)return current
  const [dx,dz]=normals[dir]
  const onStair=porch.approach?surface==='out'||surface==='back':
   i<run.length-1&&(x-door.x)*dx+(z-door.z)*dz>porch.depth
  if(current.stairs!==(onStair?(surface==='back'?dir:dir^2):-1))return {code:'ENTRY_BLOCKED',at:base}
  if(g.interior[g.index(x,y,z)])return {code:'ENTRY_BLOCKED',at}
  const issue=support(at,onStair,i===run.length-1,slab)
  if(issue)return issue
  const next=run[i+1]
  if(!next)continue
  if(porch.approach==='ramp'){
   // Only the owner's exact bottom slabs are walkable here. Check the
   // swept head volume when leaving a half-step for the lower block.
   const halfNext=extended[i+1-porch.depth]?.surface==='slab'
   if(Math.abs(at.y-(slab?0.5:0)-next.y+(halfNext?0.5:0))>0.5)return {code:'ENTRY_BLOCKED',at}
   if(next.y<at.y){
    const head={...next,y:at.y+1}
    if(!inBounds(g.box,head.x,head.y,head.z))return {code:'SEARCH_LIMIT',at:head}
    const cell=g.get(head.x,head.y,head.z),shape=walk.classify(cell)
    if(shape!=='air')return shape==='unknown'?walk.unknown(head,cell):{code:'ENTRY_BLOCKED',at:head}
   }
   continue
  }
  const move=normals.findIndex(([dx,dz])=>next.x===x+dx&&next.z===z+dz)
  const step=walk.step(at,current,move)
  if('code' in step)return step
  if(step.y!==next.y)return {code:'ENTRY_BLOCKED',at:{...next,y:next.y-1}}
  const arrival=walk.arrival(step,move,at)
  if('code' in arrival)return arrival
 }
}
