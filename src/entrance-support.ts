import {buildingGeometry,buildingGroundY,buildingRegions} from '../engine/index.ts'
import {baseBlock,bearingY,terrainBase} from '../engine/foundation.ts'
import {bounds,type Building,type Bounds} from './model'
import type {Obstruction} from './district-walk'
import type {MaterialResolver} from './terrain/properties'
import {supportLayers} from './urban/roads-site'

type Read=(x:number,y:number,z:number)=>{state:string|null|undefined,baseUnknown?:boolean,blockEntity?:boolean,objectId?:string}
export const supportLimit='台基下方支撑核验超过预算，请分批操作 (SEARCH_LIMIT)'

// The exporter's bearing test applies to every column written at the
// bottom of the building. The landing is reserved, but never written.
export function supportBox(b:Building):Bounds{
 const y=buildingGroundY(b)
 const box=bounds(b)
 return {...box,minY:box.minY-supportLayers,maxY:terrainBase(b)?b.y-1:y-1}
}
export function columnIssue(x:number,y:number,z:number,resolve:MaterialResolver,read:Read):Obstruction|undefined{
 for(let h=y-1;h>=y-supportLayers;h--){
  const cell=read(x,h,z),at={x,y:h,z}
  if(!cell.state||cell.baseUnknown)return {code:'UNKNOWN_CHUNK',at}
  const m=resolve(cell.state)
  if(cell.blockEntity||m.blockEntity||m.fluid||m.support===false)return {code:'ENTRY_UNSUPPORTED',at}
  if(!m.support)return {code:'UNKNOWN_COLLISION',at}
 }
}

export function foundationIssue(b:Building,resolve:MaterialResolver,read:Read):Obstruction|undefined{
 if(!b.entranceDesign)return
 const geo=terrainBase(b)?buildingGeometry(b):undefined
 let unknown:Obstruction|undefined
 for(const part of buildingRegions(b))
  for(let z=part.minZ;z<=part.maxZ;z++)for(let x=part.minX;x<=part.maxX;x++){
   const y=bearingY(b,x,z)
   if(y===undefined)continue
   const issue=columnIssue(x,y,z,resolve,read)
   if(issue?.code==='ENTRY_UNSUPPORTED')return issue
   unknown??=issue
   // Compare the actual load path too. An edit above a sound footing can
   // sever a pier, puncture a retaining wall or block the basement ladder.
   if(geo&&!('kind' in part)){
    const [i,j]=geo.toLocal(x-b.x,z-b.z)
    for(let h=y;h<b.y;h++){
     const cell=read(x,h,z),at={x,y:h,z}
     if(!cell.state||cell.baseUnknown)unknown??={code:'UNKNOWN_CHUNK',at}
     else if(cell.blockEntity||cell.objectId&&cell.objectId!==b.id||
      resolve(cell.state).state!==resolve(baseBlock(b,i,h,j)).state)return {code:'ENTRY_UNSUPPORTED',at}
    }
   }
  }
 return unknown
}

export function supportMessage({code,at:{x,y,z}}:Obstruction){
 const reason=code==='ENTRY_UNSUPPORTED'?'台基下方支撑不足，发现空洞、液体或不可承重方块':'台基下方支撑未核实'
 return reason+' '+[x,y,z].join(',')+' ('+code+')'
}
