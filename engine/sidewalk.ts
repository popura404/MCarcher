import type {Road} from './model.ts'

// All bands are flush, solid paving. "clear" is a review target after lamps,
// planting and later design layers have been placed, not a measured result.
function paving<K extends string>(id:K,name:string,min:number,max:number,clear:number,width:number,
 material:string,curb:string,accent:string){
 return Object.freeze({id,name,min,max,clear,width,material:'minecraft:'+material,
  curb:'minecraft:'+curb,accent:'minecraft:'+accent})
}
export const sidewalkProfiles=Object.freeze({
 'old-alley':paving('old-alley','老巷',1,2,1,1,'stone_bricks','cobblestone','cracked_stone_bricks'),
 plain:paving('plain','普通',2,3,2,2,'smooth_stone','andesite','polished_andesite'),
 shaded:paving('shaded','林荫',4,6,2,5,'polished_andesite','stone_bricks','mossy_stone_bricks'),
 market:paving('market','商业',5,9,3,7,'bricks','smooth_sandstone','polished_granite'),
 arterial:paving('arterial','主干路',6,12,3,8,'light_gray_concrete','gray_concrete','yellow_terracotta'),
 riverside:paving('riverside','滨河',3,8,2,5,'spruce_planks','dark_prismarine','prismarine_bricks'),
 estate:paving('estate','小区',2,4,2,3,'stone_bricks','polished_andesite','polished_diorite'),
 park:paving('park','公园',2,5,2,3,'andesite','mossy_cobblestone','mossy_stone_bricks'),
 arcade:paving('arcade','骑楼',3,6,2,4,'smooth_sandstone','cut_sandstone','smooth_quartz'),
 plaza:paving('plaza','广场',8,24,4,12,'polished_diorite','polished_blackstone','polished_granite')
})
export type SidewalkProfile=keyof typeof sidewalkProfiles
export const sidewalkDetails=Object.freeze({corners:'弯道补面',guide:'连续导向带',drain:'带盖边沟',full:'弯道补面、导向带与边沟'})
export type SidewalkDetail=keyof typeof sidewalkDetails
export const drains=(detail?:SidewalkDetail)=>detail==='drain'||detail==='full'

export function validateSidewalkDetail(road:Pick<Road,'sidewalkDetail'|'sidewalk'|'network'|'foundation'|'points'>){
 const d=road.sidewalkDetail
 if(d===undefined)return
 if(road.network)throw Error('分级道路请用横断面设置人行道')
 if(typeof d!=='string'||!Object.hasOwn(sidewalkDetails,d))throw Error('人行道构造无效')
 const min=d==='corners'?1:d==='full'?4:3
 if(road.sidewalk<min)throw Error(sidewalkDetails[d]+'需要单侧至少 '+min+' 格人行道')
 if(drains(d)){
  // Never deepen the user's foundation automatically to fit a channel.
  const depth=road.foundation
  if(depth===undefined||!Number.isInteger(depth)||depth<2||depth>64)
   throw Error('带盖边沟需要预留 2–64 格路基，请先核对地下空间')
  if(road.points.some(p=>p.y!==road.points[0].y))throw Error('带盖边沟仅支持同高路段')
 }
}
export function withSidewalkDetail<T extends Road>(road:T,id:unknown):T{
 const next={...road}
 if(id===null)delete next.sidewalkDetail
 else{
  if(typeof id!=='string'||!Object.hasOwn(sidewalkDetails,id))throw Error('人行道构造无效')
  next.sidewalkDetail=id as SidewalkDetail
  validateSidewalkDetail(next)
 }
 return next
}
// The diagonal of a k-cell square sweeps a strip sqrt(2) times as wide.
// This is the outer envelope used by clipping, previews and write budgets.
export function sidewalkAllowance(detail:SidewalkDetail|undefined,width:number){
 return detail==='corners'||detail==='full'?Math.ceil((Math.SQRT2-1)*width):0
}
type Profile=(typeof sidewalkProfiles)[SidewalkProfile]

export function readSidewalkProfile(id:unknown){
 if(typeof id!=='string'||!Object.hasOwn(sidewalkProfiles,id))throw Error('无效的人行道铺装预设')
 return sidewalkProfiles[id as SidewalkProfile]
}
export function validateSidewalk(id:unknown,width:unknown,network?:unknown){
 const p=id===undefined?undefined:readSidewalkProfile(id)
 if(p&&network!==undefined)throw Error('分级道路请用横断面设置人行道')
 const min=p?.min??0,max=p?.max??64
 if(typeof width!=='number'||!Number.isInteger(width)||width<min||width>max)
  throw Error((p?.name??'')+'人行道单侧宽度须为 '+min+'–'+max+' 格的整数')
 return p
}

/** Selection sets the suggested width and paving together. Clearing the
 * pattern keeps both editable values, including a custom main material. */
export function withSidewalkProfile<T extends Road>(road:T,id:unknown):T{
 if(road.network)throw Error('分级道路请用横断面设置人行道')
 const next={...road}
 if(id===null)delete next.sidewalkProfile
 else{
  const p=readSidewalkProfile(id)
  next.sidewalkProfile=p.id
  next.sidewalk=p.width
  next.sidewalkMaterial=p.material
 }
 return next
}

/** Use the winning segment's station and distance from the lane, including
 * rounded caps. No tile-relative positions or extra writes at junctions. */
export function sidewalkBlock(p:Profile,base:string,width:number,distance:number,station:number){
 const band=Math.min(width-1,Math.max(0,Math.floor(distance+1e-7)))
 const outer=band===width-1,s=Math.floor(station+1e-7)
 switch(p.id){
  case 'old-alley':return band?p.curb:s%7===2||s%11===8?p.accent:base
  case 'plain':return band?base:p.curb
  case 'shaded':return outer?s%12<3?p.accent:p.curb:band?base:p.curb
  case 'market':return outer?p.accent:!band?p.curb:s%6===0?p.accent:base
  case 'arterial':return !band||outer?p.curb:band===2?p.accent:base
  case 'riverside':return outer?s%8===0?p.accent:p.curb:base
  case 'estate':return band?base:s%5===0?p.accent:p.curb
  case 'park':return outer?(s+band)%5<2?p.accent:p.curb:base
  case 'arcade':return outer||!band?s%5===0?p.accent:p.curb:base
  case 'plaza':{
   if(!band||outer)return p.curb
   const diamond=Math.abs(s%8-4)+Math.abs(band%8-4)
   return diamond===3?p.accent:diamond===0?p.curb:base
  }
 }
}
