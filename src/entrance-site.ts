import {buildingGroundY,buildingRegions,generate,inBounds,type SceneObject} from '../engine/index.ts'
import {bounds,design,dims,touches,type Building,type Item,type Project,type Zone} from './model'
import {roadBudget} from './agent-sample'
import {foundationIssue,supportBox,supportLimit,supportMessage} from './entrance-support'
import {retainedFurnishings} from './estate/ownership'
import {groundBlock} from './eyedropper'
import {catalogPhysicsChanged,changedLayers} from './layer-changes'
import {SceneIndex} from './spatial'
import {inspectFoundation} from './terrain/foundation'
import {createGrid} from './terrain/grid'
import {materialResolver} from './terrain/properties'
import {supportLayers} from './urban/roads-site'

// Include both ends of moves and removals. A change below the far wall
// need not be anywhere near the doorway or the usual walking radius.
export function affectedSupports(before:Item[],after:Item[],base?:Project,draft?:Project){
 const sites=after.filter((o):o is Building=>o.kind==='building'&&!o.hidden&&!!o.entranceDesign)
 if(!sites.length)return []
 const zones:Zone[]=[]
 if(base&&draft){
  if(base.ground!==draft.ground||catalogPhysicsChanged(base,draft))return sites
  if(base.zones!==draft.zones){
   const old=new Set(base.zones),next=new Set(draft.zones)
   zones.push(...base.zones.filter(z=>!next.has(z)),...draft.zones.filter(z=>!old.has(z)))
  }
 }
 const {old,live,changed}=changedLayers(before,after)
 const changes:Item[]=[]
 for(const id of changed){
  const a=old.get(id),b=live.get(id)
  if(a&&!a.hidden)changes.push(a)
  if(b&&!b.hidden)changes.push(b)
 }
 if(!zones.length&&!changes.length)return []
 const index=new SceneIndex(changes)
 return sites.filter(b=>{
  if(changed.has(b.id))return true
  const area=supportBox(b)
  return zones.some(z=>touches(z,area))||index.query(area).some(o=>touches(bounds(o),area))
 })
}
export function needsSupportReview(p:Project,objects:Item[],next=p){
 return affectedSupports(p.objects,objects,p,next).length>0
}
export function checkChangedSupport(p:Project,objects:Item[],next=p){
 if(!next.world)verifyFlatSupport({...next,objects},affectedSupports(p.objects,objects,p,next))
}
function verifyFlatSupport(p:Project,sites:Building[]){
 if(!sites.length)return
 const index=new SceneIndex(p.objects),resolve=materialResolver(p.catalog?.blocks),charge=roadBudget()
 const limit=()=>{throw Error(supportLimit)}
 let samples=0,candidates=0,writes=0,zoneWork=0
 for(const b of sites){
  const area=supportBox(b),[w,h,d]=dims(area)
  if((samples+=w*h*d)>500000)limit()
  const objects=index.query(area),zones=p.zones.filter(z=>touches(z,area))
  if((candidates+=objects.length)>32768)limit()
  charge(objects,area)
  const cells=new Map<number,string>()
  const at=(x:number,y:number,z:number)=>((y-area.minY)*d+z-area.minZ)*w+x-area.minX
  design(objects,(x,y,z,state)=>{
   if(++writes>500000||(zoneWork+=zones.length)>2_000_000)limit()
   if(!zones.some(zone=>inBounds(zone,x,y,z)))cells.set(at(x,y,z),state)
  },area)
  const issue=foundationIssue(b,resolve,(x,y,z)=>({state:cells.get(at(x,y,z))??groundBlock(p.ground,y)}))
  if(issue)throw Error(supportMessage(issue))
 }
}

/** Synchronous draft checks cover authored layers on a flat base. Linked
 * saves require a real chunk read during survey or patch preflight. */
export function checkEntranceSite(p:Project,b:Building,deferSupport=false){
 const y=buildingGroundY(b),box=bounds(b)
 const others=p.objects.filter(o=>!o.hidden&&o.id!==b.id&&
  !(o.kind==='prefab'&&o.binding?.parentId===b.id)&&touches(bounds(o),box))
 const solids=others.filter((o):o is SceneObject=>o.kind!=='terrain')
 const retain=solids.length?retainedFurnishings(p,b):undefined
 const terrain=p.objects.filter(o=>o.kind==='terrain'&&!o.hidden)
 const grid=!p.world&&terrain.length?createGrid({...p,objects:terrain},box):undefined
 const resolve=grid&&materialResolver(p.catalog?.blocks)
 for(const part of buildingRegions(b,true)){
  // A landing may be an existing walk. Never pave over any of its blocks.
  if(!('kind' in part&&part.kind==='landing')&&solids.length){
   const clear={...part,maxY:part.maxY+2}
   for(const o of solids)if(!retain?.(o)&&touches(bounds(o),clear))generate([o],(x,h,z)=>{
    throw Error('台基或门廊与现有对象 '+o.id+' 重叠 ('+[x,h,z].join(', ')+')')
   },clear)
  }
  if(p.world)continue
  if(!grid){
   if(y!==p.ground)throw Error('台基底面 Y='+y+' 与地面不符，请设置首层地板 Y='+
    (p.ground+b.entranceDesign!.base.plinthHeight))
   continue
  }
  for(let z=part.minZ;z<=part.maxZ;z++)for(let x=part.minX;x<=part.maxX;x++){
   const ground=inspectFoundation(grid,x,z,{y:p.ground,water:false,buffer:false},resolve!,supportLayers,supportLayers)
   if(ground.y!==y||ground.blocked||ground.water)
    throw Error('台基或门廊需要连续平地 ('+[x,y,z].join(', ')+')，'+(ground.blocked??'地面与基底不同高'))
  }
 }
 if(!deferSupport&&!p.world)verifyFlatSupport(p,[b])
}
