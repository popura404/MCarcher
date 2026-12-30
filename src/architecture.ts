import {CROWNS,FACADES,FINISHES,FLOOR_USES,type FloorPlan,type FloorUse,type Facade,type Finish,type Crown} from '../engine/model.ts'
import type {Building} from './model'
import {canonicalState} from '../engine/states.ts'
import {buildingPlan,floorLayout} from '../engine/buildings.ts'
import {entranceDesign,validateEntrance,type EntranceDesign} from '../engine/entrance.ts'
import {validateFoundation} from '../engine/foundation.ts'

export const facades:Record<Facade,string>={classic:'原有样式',frame:'明框柱网',ribbon:'水平带窗',masonry:'砖砌拱窗',loggia:'花台外廊'}
export const crowns:Record<Crown,string>={classic:'原有屋顶',parapet:'天窗围檐',plant:'屋顶机组',garden:'屋顶花园'}
export const uses:Record<FloorUse,string>={auto:'随建筑类型',lobby:'接待大厅',retail:'零售商铺',office:'办公区',meeting:'会议室',apartment:'公寓',cafe:'咖啡厅',library:'图书阅览室'}
export const finishes:Record<Finish,string>={auto:'默认配色',warm:'暖木',cool:'冷白',industrial:'工业灰'}
export const defaultTrim='minecraft:gray_concrete'
export const architectureOptions={facade:FACADES,crown:CROWNS,use:FLOOR_USES,finish:FINISHES}
/** Inspector edits are immutable. A custom porch takes a snapshot of the
 * shared dimensions and materials, then remains independent until reset. */
export function adjustEntrance(d:EntranceDesign,door:string,key:string,value:string|number|boolean){
 const patch={[key]:key.endsWith('Material')||['approach','canopy','rails'].includes(key)?value:Number(value)}
 if(key==='enabled')return d
 if(key==='kind'){
  const {material,plinthHeight}=d.base
  return entranceDesign({...d,base:{kind:value,material,plinthHeight}})
 }
 if(key==='maxCut'||key==='maxFill')return entranceDesign({...d,base:{...d.base,[key]:Number(value)}})
 if(key==='height')return entranceDesign({...d,base:{...d.base,plinthHeight:value}})
 if(!door)return entranceDesign({...d,porch:{...d.porch,...patch}})
 const entries=d.entries?.slice()??[]
 const i=entries.findIndex(e=>e.key===door)
 const e={...(entries[i]??{key:door,minWidth:1})}
 if(key==='required'){
  if(value)delete e.required
  else e.required=false
 }else if(key==='independent'){
  if(value)e.porch=d.porch
  else delete e.porch
 }else if(key==='minWidth')e.minWidth=Number(value)
 else e.porch={...e.porch??d.porch,...patch}
 if(e.porch||e.required===false||e.minWidth!==1||e.role)entries[i<0?entries.length:i]=e
 else if(i>=0)entries.splice(i,1)
 return entranceDesign({...d,entries:entries.length?entries:undefined})
}
export function validateArchitecture(b:Partial<Building>){
 if(b.foundationTerrain!==undefined&&!b.entranceDesign)throw Error('地基测高记录缺少台基')
 if(b.entranceDesign!==undefined){
  // Stored objects must already have complete defaults. Accept shorthand
  // only at the constructor / edit boundary, never as a partial snapshot.
  const d=entranceDesign(b.entranceDesign)
  if(!d||!sameEntrance(b.entranceDesign,d))throw Error('工程中的入口配置不完整')
  validateEntrance(b as Building)
  validateFoundation(b as Building)
 }
 if(b.autoLayout!==undefined&&b.autoLayout!=='classic'&&b.autoLayout!=='program')throw Error('无效的自动陈设布局')
 for(const k of ['facade','crown','use','finish'] as const)
  if(b[k]!==undefined&&!(architectureOptions[k] as readonly unknown[]).includes(b[k]))throw Error('无效建筑参数 '+k)
 if(b.bay!==undefined&&(!Number.isInteger(b.bay)||b.bay<3||b.bay>9))throw Error('开间 bay 应为 3 至 9 格')
 for(const v of [b.trim,b.partition])if(v!==undefined)surface(v)
}
function sameEntrance(a:unknown,b:unknown):boolean{
 if(a===b)return true
 if(!a||!b||typeof a!=='object'||typeof b!=='object'||Array.isArray(a)!==Array.isArray(b))return false
 return Object.keys(a).length===Object.keys(b).length&&Object.entries(b).every(([k,v])=>
  Object.hasOwn(a,k)&&sameEntrance(Reflect.get(a,k),v))
}
function surface(v:unknown){
 if(typeof v!=='string'||v.length>256||/^minecraft:(air|void_air|cave_air)(\[|$)/.test(canonicalState(v)))throw Error('请用有效的非空气方块作为建筑材质')
}
function validateBoxes(n:unknown){
 if(!Array.isArray(n)||n.length>128)throw Error('每层 details 最多 128 项')
 for(const box of n){
  if(!Array.isArray(box)||box.length!==7||!box.slice(0,6).every(v=>Number.isInteger(v)&&v>=1&&v<=510))
   throw Error('室内摆件使用 [x1,y1,z1,x2,y2,z2,方块状态]，坐标须为楼层内正整数')
  if(box[0]>box[3]||box[1]>box[4]||box[2]>box[5]||box[4]>4)throw Error('请按最小角至最大角填写摆件，局部 Y 为 1 至 4')
  surface(box[6])
 }
}
export function validateFitout(b:Building){
 if(!b.floorPlans)return
 let count=0
 for(const [idx,p] of Object.entries(b.floorPlans)){
  if(!p.details?.length)continue
  count+=p.details.length
  if(count>1024)throw Error('单栋楼的自定义摆件合计不能超过 1,024 项')
  const f=Number(idx)
  if(f>=b.floors)continue
  const {width:w,depth:d,floors,partitionX:divider,stairX:sx,stairZ:sz,doorX,doorWidth,doorOfficeX,passageZ}=buildingPlan(b)
  const layout=floorLayout(b,f)
  p.details.forEach(([x,y,z,X,_Y,Z],i)=>{
   function conflict(msg:string){throw Error('第 '+(f+1)+' 层摆件 '+(i+1)+' '+msg)}
   const touches=(x0:number,z0:number,x1:number,z1:number)=>X>=x0&&Z>=z0&&x<=x1&&z<=z1
   if(x<=divider||X>w-2||Z>d-2)conflict(divider?'请放在仓库办公翼内，避开主厅与外墙':'超出室内边界')
   if(y<=2&&f===0&&(touches(doorX,d-2,doorX+doorWidth-1,d-2)||
     divider&&(touches(doorOfficeX,d-2,doorOfficeX,d-2)||touches(divider+1,passageZ,divider+1,passageZ+1))))conflict('挡住首层入口')
   if(floors>1&&(touches(sx,sz,sx+1,sz+4)||y<=2&&touches(sx,sz-1,sx+1,sz+5)||
     f>0&&y===1&&touches(sx-1,sz,sx+2,sz+4)))conflict('占用楼梯、平台或栏杆')
   if(layout.split&&y<=2){
    const {doorX:dx,doorZ:dz,frontZ,backZ,sideX}=layout
    const blocked=(x0:number,z0:number)=>touches(x0,z0,x0,z0)
    if(blocked(dx,frontZ-1)||blocked(dx,frontZ+1)||layout.kind==='office'&&(
     blocked(dx,backZ-1)||blocked(dx,backZ+1)||blocked(sideX-1,dz)||blocked(sideX+1,dz)))
     conflict('挡住内门通道，请给门两侧各留一格和两格净高')
   }
   if(layout.split&&(touches(divider+1,layout.frontZ,w-2,layout.frontZ)||
     layout.kind==='office'&&(touches(divider+1,layout.backZ,layout.sideX,layout.backZ)||
      touches(layout.sideX,layout.backZ+1,layout.sideX,d-2))))conflict('与内墙或内门重叠，请挪动摆件或关闭该层隔断')
  })
 }
}
export function validatePlans(plans:unknown):asserts plans is NonNullable<Building['floorPlans']>{
 if(!plans||typeof plans!=='object'||Array.isArray(plans))throw Error('楼层设置必须为对象')
 for(const [i,f] of Object.entries(plans)){
  if(!/^(0|[1-9]\d?)$/.test(i)||+i>47||!f||Array.isArray(f)||typeof f!=='object')throw Error('无效的楼层编号或设置')
  for(const [k,n] of Object.entries(f)){
   if(k==='split'||k==='furnished'){if(typeof n==='boolean')continue}
   if(k==='partitionOffset'||k==='doorOffset'){if(typeof n==='number'&&Number.isInteger(n)&&Math.abs(n)<=512)continue}
   if(k==='facade'||k==='use'||k==='finish'){if((architectureOptions[k] as readonly unknown[]).includes(n))continue}
   if(k==='details'){validateBoxes(n);continue}
   if(k==='floor'||k==='partition'){surface(n);continue}
   throw Error('楼层参数无效 '+k)
  }
 }
}
export const recipes={exchange:'滨河商务楼',garden:'花园公寓',library:'社区图书馆',atelier:'街角工作室'}
export type Recipe=keyof typeof recipes
export const newBuildingDefaults:Record<Recipe,Pick<Building,'style'|'floors'>>={
 exchange:{style:'shop',floors:8},garden:{style:'residential',floors:7},
 library:{style:'shop',floors:4},atelier:{style:'shop',floors:3}
}
export function applyRecipe<T extends Building>(b:T,recipe:Recipe):T{
 const options:Record<Recipe,Pick<Building,'facade'|'use'|'finish'|'crown'|'bay'|'trim'|'wall'|'glass'|'roof'|'floor'>>={
  exchange:{facade:'frame',use:'office',finish:'cool',crown:'plant',bay:5,trim:'minecraft:cyan_concrete',
    wall:'minecraft:smooth_quartz',glass:'minecraft:light_blue_stained_glass',roof:'minecraft:light_gray_concrete',floor:'minecraft:polished_diorite'},
  garden:{facade:'loggia',use:'apartment',finish:'warm',crown:'garden',bay:6,trim:'minecraft:stripped_spruce_log[axis=y]',
    wall:'minecraft:white_concrete',glass:'minecraft:glass',roof:'minecraft:smooth_stone',floor:'minecraft:oak_planks'},
  library:{facade:'masonry',use:'library',finish:'warm',crown:'parapet',bay:5,trim:'minecraft:smooth_sandstone',
    wall:'minecraft:bricks',glass:'minecraft:glass',roof:'minecraft:deepslate_tiles',floor:'minecraft:spruce_planks'},
  atelier:{facade:'ribbon',use:'office',finish:'industrial',crown:'garden',bay:4,trim:'minecraft:black_concrete',
    wall:'minecraft:orange_terracotta',glass:'minecraft:light_gray_stained_glass',roof:'minecraft:stone_bricks',floor:'minecraft:polished_andesite'}
 }
 const floorPlans:Record<number,FloorPlan>={}
 const shop=b.style==='shop'
 if(b.floors>1)floorPlans[0]={use:recipe==='atelier'?'cafe':shop&&recipe!=='exchange'?'retail':'lobby',split:false,
  facade:recipe==='garden'||recipe==='atelier'?'frame':'ribbon',floor:'minecraft:smooth_stone'}
 if(b.floors>3&&recipe==='exchange')floorPlans[1]={use:'cafe',finish:'warm',split:false,floor:'minecraft:oak_planks'}
 if(b.floors>2&&recipe==='exchange')floorPlans[b.floors-1]={use:'meeting',finish:'warm',split:false,facade:'ribbon',floor:'minecraft:dark_oak_planks'}
 if(b.floors>2&&recipe==='library')floorPlans[b.floors-1]={use:'cafe',finish:'cool',split:false,facade:'frame'}
 if(b.floors>3&&recipe==='atelier')floorPlans[1]={use:'meeting',finish:'warm',split:false}
 // Preserve both horizontal footprint and structural type, including warehouse voids.
 const {partition:_,floorPlans:__,autoLayout:___,...rest}=b
 return {...rest,...options[recipe],split:recipe==='garden'||recipe==='exchange',furnished:true,
    ...(Object.keys(floorPlans).length?{floorPlans}:{})} as T
}
export type CopyPart='all'|'facade'|'interior'|'layout'
export const copyLabels:Record<CopyPart,string>={all:'整层设置',facade:'仅外墙',interior:'用途与内饰',layout:'隔墙和内门'}
const groups:Record<Exclude<CopyPart,'all'>,(keyof FloorPlan)[]>={
 facade:['facade'],interior:['use','finish','floor','partition','furnished','details'],layout:['split','partitionOffset','doorOffset']
}
export function changeFloor<T extends Building>(b:T,i:number,plan:FloorPlan):T{
 if(!Number.isInteger(i)||i<0||i>=b.floors)throw Error('楼层编号超出建筑范围')
 const plans={...b.floorPlans}
 const clean=Object.fromEntries(Object.entries(plan).filter(([,value])=>value!==undefined))
 // A cleared apartment must stay empty when a later edit restores this floor.
 if(!Object.keys(clean).length&&!(i>0&&b.assembly?.recipe==='shop-house'))delete plans[i]
 else{validatePlans({[i]:clean});plans[i]=clean}
 return {...b,floorPlans:Object.keys(plans).length?plans:undefined}
}
export function copyLevels<T extends Building>(b:T,source:number,start:number,end:number,part:CopyPart):T{
 if(![source,start,end].every(n=>Number.isInteger(n)&&n>=0&&n<b.floors)||start>end)throw Error('检查起止楼层，起始楼层不能高于结束楼层')
 if(!Object.hasOwn(copyLabels,part))throw Error('请选择要复制的内容')
 const src=b.floorPlans?.[source]||{}
 let out=b
 for(let i=start;i<=end;i++){
  if(i===source)continue
  const dst={...b.floorPlans?.[i]}
  if(part==='all')out=changeFloor(out,i,src)
  else{
   for(const k of groups[part]){
    if(Object.hasOwn(src,k))Object.assign(dst,{[k]:src[k]})
    else delete dst[k]
   }
   out=changeFloor(out,i,dst)
  }
 }
 return out
}
