import {buildingGeometry} from './building-geometry.ts'
import type {Bounds,Building,BuildingStyle,Emit} from './model.ts'
import {transformState} from './states.ts'
import {flight,rampSlab,type Approach,type Flight} from './porch-run.ts'

type Porch={width:number;depth:number;stairWidth:number;stairMaterial:string;thresholdMaterial:string;approach?:Approach;canopy?:true;rails?:true}
export interface EntranceDesign {
 version:1
 base:{kind:'solid'|'piers'|'stepped'|'retaining'|'basement';plinthHeight:number;material:string;maxCut?:number;maxFill?:number}
 porch:Porch
 entries?:{key:string;minWidth:number;role?:BuildingStyle;required?:boolean;porch?:Porch}[]
}

// Closed material sets. A slab, gravity block or unknown custom shape is
// not interchangeable with a full bearing block or a straight lower stair.
const solid=['stone_bricks','stone','smooth_stone','bricks','polished_andesite','polished_diorite',
 'andesite','cobblestone','deepslate_tiles','quartz_block','smooth_quartz','oak_planks','spruce_planks']
const stairs=['stone_brick_stairs','stone_stairs','brick_stairs','polished_andesite_stairs','polished_diorite_stairs',
 'andesite_stairs','cobblestone_stairs','deepslate_tile_stairs','quartz_stairs','smooth_quartz_stairs','oak_stairs','spruce_stairs']
function material(raw:unknown,options:string[],fallback:string){
 if(raw===undefined)return 'minecraft:'+fallback
 if(typeof raw!=='string'||!options.includes(raw.replace(/^minecraft:/,'')))throw Error('入口材料应为 '+options.join('、'))
 return 'minecraft:'+raw.replace(/^minecraft:/,'')
}
function record(raw:unknown,keys:string[]){
 if(!raw||typeof raw!=='object'||Array.isArray(raw)||Object.keys(raw).some(k=>!keys.includes(k)))
  throw Error('入口配置仅允许 '+keys.join('、'))
 return raw as Record<string,unknown>
}
function dimension(raw:unknown,name:string,min:number,max:number,odd=false){
 if(typeof raw!=='number'||!Number.isInteger(raw)||raw<min||raw>max||odd&&raw%2===0)
  throw Error(name+' 应为 '+min+'–'+max+' 的'+(odd?'奇数':'整数'))
 return raw
}
function porchDesign(raw:unknown,defaults?:Porch):Porch{
 const input=record(raw,['width','depth','stairWidth','thresholdMaterial','stairMaterial','canopy','rails','approach'])
 for(const k of ['rails','canopy'])if(input[k]!==undefined&&typeof input[k]!=='boolean')throw Error('栏杆和雨棚应为布尔值')
 const p:Record<string,unknown>={...defaults,...input}
 if(p.approach!==undefined&&p.approach!=='straight'&&p.approach!=='switchback'&&p.approach!=='ramp')throw Error('未知的入口梯段形式')
 const width=dimension(p.width===undefined?5:p.width,'平台宽度',3,9,true)
 return {width,depth:dimension(p.depth===undefined?2:p.depth,'平台进深',1,4),
  ...(p.approach==='switchback'||p.approach==='ramp'?{approach:p.approach}:{}),
  ...(p.rails?{rails:true}:{}),...(p.canopy?{canopy:true}:{}),
  stairWidth:dimension(p.stairWidth===undefined?3:p.stairWidth,'楼梯宽度',1,Math.min(7,width),true),
  stairMaterial:material(p.stairMaterial,stairs,'stone_brick_stairs'),
  thresholdMaterial:material(p.thresholdMaterial,solid,'smooth_stone')}
}
/** Omit the field entirely for an explicitly disabled level entrance. */
export function entranceDesign(raw:{plinthHeight:number;porch?:object}):EntranceDesign
export function entranceDesign(raw:unknown):EntranceDesign|undefined
export function entranceDesign(raw:unknown):EntranceDesign|undefined{
 const d=record(raw,['version','base','plinthHeight','porch','entries'])
 if(d.version!==undefined&&d.version!==1)throw Error('仅支持入口配置 version 1')
 if(d.base!==undefined&&d.plinthHeight!==undefined)throw Error('请只指定一处台基高度')
 const b=d.base===undefined?{plinthHeight:d.plinthHeight}:record(d.base,['plinthHeight','kind','material','maxCut','maxFill'])
 const kind=b.kind===undefined?'solid':b.kind
 if(kind!=='solid'&&kind!=='piers'&&kind!=='stepped'&&kind!=='retaining'&&kind!=='basement')
  throw Error('台基类型应为 solid、piers、stepped、retaining 或 basement')
 const plinthHeight=dimension(b.plinthHeight,'台基高度',kind==='solid'?0:1,4)
 const base:EntranceDesign['base']={kind,plinthHeight,material:material(b.material,solid,'stone_bricks')}
 if(kind==='solid'&&(b.maxCut!==undefined||b.maxFill!==undefined))throw Error('实心平地台基不接受填切预算')
 if(b.maxCut!==undefined)base.maxCut=dimension(b.maxCut,'最大切方',0,4096)
 if(b.maxFill!==undefined)base.maxFill=dimension(b.maxFill,'最大填方',0,16384)
 if(d.porch===false){
  if(plinthHeight||d.entries!==undefined)throw Error('抬高台基或指定入口时不能关闭门廊')
  return
 }
 const porch=porchDesign(d.porch===undefined?{}:d.porch)
 const result:EntranceDesign={version:1,base,porch}
 if(d.entries!==undefined){
  if(!Array.isArray(d.entries)||!d.entries.length||d.entries.length>5)throw Error('入口配置应包含 1–5 个门键')
  const seen=new Set<string>()
  result.entries=d.entries.map(raw=>{
   const {key,role,required,minWidth,porch:custom}=record(raw,['key','role','required','minWidth','porch'])
   if(typeof key!=='string'||!/^(main|shop-[1-4])$/.test(key)||seen.has(key))throw Error('入口键无效或重复')
   seen.add(key)
   if(required!==undefined&&typeof required!=='boolean')throw Error('入口必达标记应为布尔值')
   if(key==='main'&&required===false)throw Error('主入口必须保留为必达门')
   if(role!==undefined&&role!=='shop'&&role!=='residential'&&role!=='warehouse')throw Error('无效的入口用途')
   return {key,minWidth:dimension(minWidth===undefined?1:minWidth,'最小通行宽度',1,5),...(role?{role}:{}),
    ...(required===false?{required}:{}),...(custom===undefined?{}:{porch:porchDesign(custom,porch)})}
  })
 }
 return result
}

export const shopDoorOffsets=[-10,-5,0,5] as const
export const lobbyDoorOffset=10
export function mainOpening(b:Building){
 const w=b.width,warehouse=b.style==='warehouse'
 const partitionX=warehouse?Math.min(w-7,Math.round(w*.65)):0
 const doorWidth=warehouse?Math.min(5,partitionX-1):b.style==='shop'?2:1
 const doorArea=partitionX||w-1
 const doorX=Math.max(1,Math.min(doorArea-doorWidth,Math.round((doorArea-doorWidth+1)/2)+b.doorOffset))
 return {partitionX,doorWidth,doorX}
}

/** All offsets here are in the unrotated front wall. A multi-cell door
 * shares one key. Independent shop doors are provided by the linked front. */
export function localEntries(b:Building & {assembly?:{recipe:string}}){
 const {doorX,doorWidth}=mainOpening(b)
 const entries=[{key:'main',role:b.style,x:doorX,width:doorWidth}]
 if(b.assembly?.recipe==='shop-house')entries.unshift(...shopDoorOffsets.map((offset,i)=>
  ({key:'shop-'+(i+1),role:'shop' as const,x:12+offset,width:1})))
 return entries.map(e=>{
  const override=b.entranceDesign?.entries?.find(o=>o.key===e.key)
  return {...e,center:e.x+Math.floor((e.width-1)/2),required:override?.required!==false,
   minWidth:override?.minWidth??1,porch:override?.porch??b.entranceDesign?.porch}
 })
}

export function validateEntrance(b:Building){
 const d=b.entranceDesign
 if(!d)return
 if(b.rotation%90)throw Error('带台基或门廊的建筑须朝向 0、90、180 或 270 度')
 if(d.base.kind!=='solid'){
  if(b.style!=='residential'||'assembly' in b&&b.assembly)throw Error('地形台基仅支持独立住宅')
  if(b.width*b.depth>4096)throw Error('地形台基占地上限为 4096 格')
 }
 const entries=localEntries(b)
 for(const e of d.entries??[]){
  const door=entries.find(v=>v.key===e.key)
  if(!door||e.role&&e.role!==door.role)throw Error('楼型没有对应的入口或用途 '+e.key)
  if(e.porch&&entries.length===1)throw Error('只有多入口建筑能单独设置门廊，单门楼请使用整楼设置')
 }
 let end=-Infinity
 for(const {key,center,width,minWidth,porch=d.porch} of entries){
  if(porch.approach||porch.rails||porch.canopy){
   if(entries.length!==1||b.style!=='residential'||'assembly' in b&&b.assembly)throw Error('扩展门廊只支持独立单门住宅')
   if(porch.approach&&d.base.plinthHeight<(porch.approach==='switchback'?2:1))throw Error('折返梯至少需要 2 格台基，坡道至少需要 1 格')
   if((porch.rails||porch.canopy)&&porch.stairWidth>porch.width-2)throw Error('门廊两侧须分别为栏杆和雨棚立柱留出一格')
  }
  if(width>porch.width)throw Error(key+' 平台宽度不足以覆盖门洞')
  if(minWidth>width||d.base.plinthHeight&&minWidth>porch.stairWidth)throw Error(key+' 门洞或楼梯不能满足最小通行宽度')
  const half=porch.width>>1
  if(center-half<=end)throw Error(key+' 与相邻入口平台重叠，请减小平台宽度')
  end=center+half
 }
}

export const buildingGroundY=(b:Building)=>b.y-(b.entranceDesign?.base.plinthHeight??0)
export function entranceReach(b:Building){
 const d=b.entranceDesign
 if(!d)return 4
 const h=d.base.plinthHeight
 return Math.max(...localEntries(b).map(e=>{
  const p=e.porch!
  return p.depth+(p.approach==='ramp'?4*h:p.approach==='switchback'?Math.ceil(h/2):h)+1
 }))
}
/** Disjoint exterior rectangles, including their solid supports. The
 * last row is reserved as a landing but never written over a public road. */
export function porchParts(b:Building){
 const parts:(Bounds&{key:string;kind:'porch'|'stair'|'landing';surface?:Flight['surface']})[]=[]
 const d=b.entranceDesign
 if(!d)return parts
 const {base}=d,g=buildingGeometry(b),minY=buildingGroundY(b)
 for(const {key,center,porch=d.porch} of localEntries(b)){
  function add(kind:'porch'|'stair'|'landing',start:number,end:number,width:number,maxY:number,u=0,surface?:Flight['surface']){
   const [x,z]=g.toWorld(center+u-(width>>1),b.depth-1+start)
   const [X,Z]=g.toWorld(center+u-(width>>1)+width-1,b.depth-1+end)
   parts.push({key,kind,...(surface?{surface}:{}),minX:b.x+Math.min(x,X),minZ:b.z+Math.min(z,Z),minY,
    maxX:b.x+Math.max(x,X),maxZ:b.z+Math.max(z,Z),maxY})
  }
  add('porch',1,porch.depth,porch.width,b.y+(porch.canopy?4:porch.rails?1:0))
  if(porch.approach){
   const run=flight(porch,base.plinthHeight)
   const offset=run.at(-1)!.u
   for(const {d,u,drop,surface} of run){
    if(surface==='turn'){
     if(!u)add('porch',d,d,porch.stairWidth+offset,b.y-drop,Math.ceil(offset/2),surface)
    }else add(surface==='landing'?'landing':surface==='slab'||surface==='flat'?'porch':'stair',
     d,d,porch.stairWidth,b.y-drop,u,surface)
   }
   continue
  }
  for(let i=1;i<=base.plinthHeight;i++)add('stair',porch.depth+i,porch.depth+i,porch.stairWidth,b.y-i+1)
  const run=porch.depth+base.plinthHeight+1
  add('landing',run,run,base.plinthHeight?porch.stairWidth:porch.width,minY)
 }
 return parts
}
export function generatePorch(b:Building,emit:Emit,clip:Bounds){
 const {base,porch:shared,entries}=b.entranceDesign!
 for(const a of porchParts(b)){
  if(a.kind==='landing')continue
  const porch=entries?.find(e=>e.key===a.key)?.porch??shared
  const top=a.surface==='slab'?rampSlab:a.kind==='stair'?
   transformState(porch.stairMaterial+'[facing='+(a.surface==='back'?'south':'north')+',half=bottom,shape=straight,waterlogged=false]',b.rotation):
   porch.thresholdMaterial
  const deck=a.kind==='porch'&&!a.surface
  const floor=deck?b.y:a.maxY
  for(let z=Math.max(clip.minZ,a.minZ);z<=Math.min(clip.maxZ,a.maxZ);z++)
   for(let x=Math.max(clip.minX,a.minX);x<=Math.min(clip.maxX,a.maxX);x++){
    for(let y=Math.max(clip.minY,a.minY);y<=Math.min(clip.maxY,floor);y++)
     emit(x,y,z,y===floor?top:base.material)
    if(!deck)continue
    const side=b.rotation%180===0?x===a.minX||x===a.maxX:z===a.minZ||z===a.maxZ
    const front=[z===a.maxZ,x===a.minX,z===a.minZ,x===a.maxX][b.rotation/90]
    function put(y:number,state:string){if(y>=clip.minY&&y<=clip.maxY)emit(x,y,z,state)}
    if(porch.canopy){
     put(floor+4,'minecraft:smooth_stone_slab[type=bottom,waterlogged=false]')
     if(side&&front)for(let y=1;y<=3;y++)put(floor+y,'minecraft:polished_andesite')
    }
    if(side&&porch.rails&&!(front&&porch.canopy))put(floor+1,'minecraft:iron_bars')
   }
 }
}
