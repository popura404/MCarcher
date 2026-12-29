import {buildingGroundY,buildingRegions,generate,type SceneObject} from '../engine/index.ts'
import {bounds,touches,type Building,type Project} from './model'
import {inspectFoundation} from './terrain/foundation'
import {createGrid} from './terrain/grid'
import {materialResolver} from './terrain/properties'
import {supportLayers} from './urban/roads-site'

/** Synchronous draft checks cover authored layers on a flat base. Linked
 * saves require a real chunk read during survey or patch preflight. */
export function checkEntranceSite(p:Project,b:Building){
 const y=buildingGroundY(b),box=bounds(b)
 const others=p.objects.filter(o=>!o.hidden&&o.id!==b.id&&
  !(o.kind==='prefab'&&o.binding?.parentId===b.id)&&touches(bounds(o),box))
 const solids=others.filter((o):o is SceneObject=>o.kind!=='terrain')
 const terrain=p.objects.filter(o=>o.kind==='terrain'&&!o.hidden)
 const grid=!p.world&&terrain.length?createGrid({...p,objects:terrain},box):undefined
 const resolve=grid&&materialResolver(p.catalog?.blocks)
 for(const part of buildingRegions(b,true)){
  // A landing may be an existing walk. Never pave over any of its blocks.
  if(!('kind' in part&&part.kind==='landing')&&solids.length){
   const clear={...part,maxY:part.maxY+2}
   for(const o of solids)if(touches(bounds(o),clear))generate([o],(x,h,z)=>{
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
}
