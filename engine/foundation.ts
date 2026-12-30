import {buildingGeometry} from './building-geometry.ts'
import {buildingGroundY,mainOpening} from './entrance.ts'
import type {Building} from './model.ts'
import {transformState} from './states.ts'

export const terrainBase=(b:Building)=>!!b.entranceDesign&&b.entranceDesign.base.kind!=='solid'
const edge=(b:Building,x:number,z:number)=>Math.min(x,z,b.width-1-x,b.depth-1-z)
const grade=(b:Building,x:number,z:number)=>buildingGroundY(b)+(b.foundationTerrain?.[z*b.width+x]??0)
const pier=(n:number,size:number)=>n%4===0||n===size-1

/** First block written in this local column. Gaps under the suspended slab
 * must neither replace terrain with air nor be treated as bearing columns. */
export function footing(b:Building,x:number,z:number):number|undefined{
 const y=grade(b,x,z)
 switch(b.entranceDesign?.base.kind){
  case 'piers':return pier(x,b.width)&&pier(z,b.depth)||z===b.depth-1&&x===mainOpening(b).doorX?y:undefined
  case 'stepped':{
   // Each two-by-two pad bears on the lowest grade in that pad.
   // The outer course is embedded one block deeper to key the edge.
   const i=x&~1,j=z&~1,I=Math.min(i+1,b.width-1),J=Math.min(j+1,b.depth-1)
   return Math.min(grade(b,i,j),grade(b,I,j),grade(b,i,J),grade(b,I,J))-
    Number(!i||!j||I===b.width-1||J===b.depth-1)
  }
  case 'retaining':return y-Number(!edge(b,x,z))
  case 'basement':return b.y-5
  default:return y
 }
}

/** Exterior porch and stair columns always meet the landing's datum. */
export function bearingY(b:Building,x:number,z:number){
 if(terrainBase(b)){
  const g=buildingGeometry(b),X=x-b.x,Z=z-b.z
  if(g.contains(X,Z))return footing(b,...g.toLocal(X,Z))
 }
 return buildingGroundY(b)
}
export function foundationBottom(b:Building){
 let y=buildingGroundY(b)
 if(terrainBase(b)){
  if(b.entranceDesign!.base.kind==='basement')return b.y-5
  for(let z=0;z<b.depth;z++)for(let x=0;x<b.width;x++)y=Math.min(y,footing(b,x,z)??y)
 }
 return y
}

/** Earthwork is separate from the general write budget. Count the depth
 * below the old surface and the built-up height above it, excluding the
 * ground block itself. The unfilled basement void is not backfill. */
export function foundationSurvey(b:Building){
 const base=b.entranceDesign!.base,datum=buildingGroundY(b)
 let cut=0,fill=0,columns=0,minY=b.y,maxY=-Infinity,low=Infinity,high=-Infinity
 for(let z=0;z<b.depth;z++)for(let x=0;x<b.width;x++){
  const top=grade(b,x,z),bottom=footing(b,x,z)
  low=Math.min(low,top);high=Math.max(high,top)
  if(bottom===undefined)continue
  if(bottom>top)throw Error('半地下室底板悬空，请降低地坪或另选台基')
  columns++;minY=Math.min(minY,bottom);maxY=Math.max(maxY,bottom)
  cut+=top-bottom
  if(base.kind!=='basement'||!edge(b,x,z))fill+=b.y-top-1
 }
 if(cut>(base.maxCut??4096)||fill>(base.maxFill??16384))
  throw Error('台基填切超过预算，切方 '+cut+' / '+(base.maxCut??4096)+'，填方 '+fill+' / '+(base.maxFill??16384))
 const [dx,dz]=buildingGeometry(b).toWorld(1,b.depth-3)
 return {kind:base.kind,datum,low,high,columns,minY,maxY,cut,fill,
  ...(base.kind==='basement'?{hatch:{x:b.x+dx,y:b.y,z:b.z+dz}}:{})}
}

export function validateFoundation(b:Building){
 const heights=b.foundationTerrain
 if(heights!==undefined&&(!terrainBase(b)||!Array.isArray(heights)||heights.length!==b.width*b.depth||
  !heights.every(v=>Number.isInteger(v)&&v>=-6&&v<b.entranceDesign!.base.plinthHeight)))
  throw Error('地基测高记录无效，请重新勘测')
 if(terrainBase(b)){
  foundationSurvey(b)
  if(b.entranceDesign!.base.kind==='basement'&&b.floorPlans?.[0]?.details?.some(([x,y,z,X,,Z])=>
   x<=1&&X>=1&&z<=b.depth-2&&Z>=b.depth-3&&y<=2))throw Error('首层精修占用半地下室梯口')
 }
}

/** Only called for occupied foundation cells below the ground floor. */
export function baseBlock(b:Building,x:number,y:number,z:number){
 const {material,kind}=b.entranceDesign!.base
 if(kind==='retaining'&&edge(b,x,z))return y===b.y-1?'minecraft:cobblestone':'minecraft:dirt'
 if(kind==='basement'&&y>b.y-5){
  if(!edge(b,x,z)){
   const side=x===0||x===b.width-1,along=side?z:x
   const window=y===b.y-1&&y>grade(b,x,z)&&along>0&&along<(side?b.depth:b.width)-1&&along%3===0&&!(x===0&&z===b.depth-3)
   return window?'minecraft:glass':material
  }
  if(x===1&&z===b.depth-3)return transformState('minecraft:ladder[facing=east,waterlogged=false]',b.rotation)
  if(y===b.y-1&&x%5===0&&z%5===0)return 'minecraft:sea_lantern'
  return 'minecraft:air'
 }
 return material
}
