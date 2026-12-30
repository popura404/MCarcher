import {buildingGeometry,buildingGroundY,buildingRegions,generate,inBounds,porchParts,type Emit,type SceneObject} from '../engine/index.ts'
import {terrainBase} from '../engine/foundation.ts'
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
  if(terrainBase(b)){
   if(!p.objects.some(o=>o.kind==='terrain'&&!o.hidden)&&buildingGroundY(b)!==p.ground)
    throw Error('地形标高已变化，请重新勘测住宅台基')
   const measured=surveyBase(p,b).foundationTerrain,stored=b.foundationTerrain
   if(measured?.length!==stored?.length||measured?.some((v,i)=>v!==stored?.[i]))
    throw Error('地形标高已变化，请重新勘测住宅台基')
  }
  const objects=index.query(area),zones=p.zones.filter(z=>touches(z,area))
  if((candidates+=objects.length)>32768)limit()
  charge(objects,area)
  const cells=new Map<number,string>()
  const at=(x:number,y:number,z:number)=>((y-area.minY)*d+z-area.minZ)*w+x-area.minX
  let owner=''
  const owners=terrainBase(b)?new Map<number,string>():undefined
  const write:Emit=(x,y,z,state)=>{
   if(++writes>500000||(zoneWork+=zones.length)>2_000_000)limit()
   if(!zones.some(zone=>inBounds(zone,x,y,z))){
    const i=at(x,y,z)
    cells.set(i,state);owners?.set(i,owner)
   }
  }
  if(owners)write.source=id=>{owner=id}
  design(objects,write,area)
  const issue=foundationIssue(b,resolve,(x,y,z)=>({state:cells.get(at(x,y,z))??groundBlock(p.ground,y),objectId:owners?.get(at(x,y,z))}))
  if(issue)throw Error(supportMessage(issue))
 }
}

/** The landing can be at a different elevation from the back corner. */
export function floorAtLanding(p:Project,b:Building){
 if(p.world)throw Error('地形台基需要可勘测的草稿地面')
 const a=porchParts(b).find(part=>part.kind==='landing')!
 const x=Math.floor((a.minX+a.maxX)/2),z=Math.floor((a.minZ+a.maxZ)/2)
 const grid=createGrid({...p,objects:p.objects.filter(o=>o.kind==='terrain'&&!o.hidden)},a)
 const sample=inspectFoundation(grid,x,z,{y:p.ground,water:false,buffer:false},materialResolver(p.catalog?.blocks),supportLayers,supportLayers)
 if(sample.y===null||sample.blocked||sample.water)throw Error('入口落脚点不能承重，'+(sample.blocked??'地面未知'))
 return sample.y+b.entranceDesign!.base.plinthHeight
}

/** Keep only the original grade, never generated blocks. A move, rotation
 * or change of size re-surveys the new position before bounds checks. */
export function surveyBase(p:Project,b:Building):Building{
 if(b.foundationTerrain!==undefined){
  b={...b};delete b.foundationTerrain
 }
 if(!terrainBase(b))return b
 if(p.world)throw Error('地形台基需要可勘测的草稿地面，无法从关联存档猜测坡度')
 if(!Number.isInteger(b.width)||!Number.isInteger(b.depth)||b.width<11||b.depth<11||b.width*b.depth>4096)
  throw Error('地形台基占地上限为 4096 格')
 const terrain=p.objects.filter(o=>o.kind==='terrain'&&!o.hidden)
 if(!terrain.length)return b
 const grid=createGrid({...p,objects:terrain},bounds(b)),resolve=materialResolver(p.catalog?.blocks)
 const datum=buildingGroundY(b),g=buildingGeometry(b),offsets:number[]=[]
 for(let j=0;j<b.depth;j++)for(let i=0;i<b.width;i++){
  const [dx,dz]=g.toWorld(i,j),x=b.x+dx,z=b.z+dz
  const sample=inspectFoundation(grid,x,z,{y:p.ground,water:false,buffer:false},resolve,supportLayers,supportLayers)
  const y=sample.y
  if(y===null||sample.blocked||sample.water||y<datum-6||y>=b.y)
   throw Error('台基地形不适用 ('+[x,y,z].join(', ')+')，'+(sample.blocked??'地面须低于首层，与入口落差至多 6 格'))
  const locked=grid.blocked(x,y,z)
  if(locked)throw Error('台基与'+locked+'冲突')
  offsets.push(y-datum)
 }
 return offsets.some(Boolean)?{...b,foundationTerrain:offsets}:b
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
  if(terrainBase(b)&&!('kind' in part))continue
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
 if(!deferSupport&&!p.world)verifyFlatSupport(terrainBase(b)?{...p,objects:[...p.objects.filter(o=>o.id!==b.id),b]}:p,[b])
}
