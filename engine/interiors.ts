import {AIR,quarter} from './model.ts'
import type {Building,FloorUse,Finish} from './model.ts'
import type {BuildingPlan,FloorLayout} from './buildings.ts'
import {transformState} from './states.ts'

type Use=Exclude<FloorUse,'auto'>
type Scheme=Exclude<Finish,'auto'>
type Furniture=(x:number,z:number,sy:number)=>string
const empty:Furniture=()=>AIR

function program(style:Building['style'],floor:number,count:number):Use {
  if(style==='warehouse')return 'office'
  if(style==='shop')return !floor?'retail':'office'
  return !floor&&count>1?'lobby':'apartment'
}

// Chair facings refer to the high back of a stair. The four versions are
// shared across all buildings and chunks. An area may itself be rotated
// to put the long side of a table along the long side of a narrow room.
function palette(partition:string,wood:string,slab:string,stair:string,frame:string,accent:string,lamp:string) {
  return [0,90,180,270].map(angle=>{
    const orient=(state:string)=>transformState(state,angle)
    const seat=(back:string)=>orient(stair+'_stairs[facing='+back+',half=bottom,shape=straight,waterlogged=false]')
    return {partition:orient(partition),desk:orient(wood),frame:orient(frame),accent:orient(accent),lamp:orient(lamp),
      table:orient(slab+'_slab[type=top,waterlogged=false]'),low:orient(slab+'_slab[type=bottom,waterlogged=false]'),
      north:seat('north'),south:seat('south'),east:seat('east')}
  })
}
const finishes={
  warm:palette('white_terracotta','stripped_spruce_log[axis=x]','birch','spruce','dark_oak_planks','orange_wool','ochre_froglight[axis=y]'),
  cool:palette('light_gray_concrete','polished_diorite','smooth_quartz','quartz','gray_concrete','cyan_wool','sea_lantern'),
  industrial:palette('polished_andesite','waxed_cut_copper','smooth_stone','polished_deepslate','polished_blackstone','yellow_wool','pearlescent_froglight[axis=y]')
}
type Materials=typeof finishes.warm[number]
/** Classic furnishings share the same desks, seats and partition colors.
 * The old layout already determines their positions and facing. */
export function interiorPalette(scheme:Scheme,rotation:number):Readonly<Materials>{
  return finishes[scheme][quarter(rotation)]
}
const books='minecraft:bookshelf',screen='minecraft:black_concrete',pillow='minecraft:white_wool'
const goods=['minecraft:red_wool','minecraft:honeycomb_block','minecraft:lime_wool','minecraft:light_blue_wool']

// Preferred island size. Each repeat has a clear aisle. Partly fitting
// islands are resized as a whole, so a tile boundary cannot cut a chair
// away from its desk or leave half of a shelf in a doorway.
const sizes:Record<Use,[number,number]>={
  lobby:[6,2],retail:[5,2],office:[5,2],meeting:[7,3],
  apartment:[6,2],cafe:[2,3],library:[5,3]
}
function pitch(span:number,target:number,oblique:boolean){
  const gap=oblique||span>=target*2+2?2:1
  // In a four-row space keep a full desk and chair, with access behind
  // it, instead of squeezing in two separate rows of unseated desks.
  const fit=(span+gap)/(target+gap)
  const count=Math.max(1,target<=3?Math.floor(fit):Math.round(fit))
  const size=Math.min(target,Math.floor((span+gap)/count)-gap)
  const occupied=count*(size+gap)-gap,start=Math.floor((span-occupied)/2)
  return {size,step:size+gap,start,occupied}
}

// u runs along the furniture, v from the back towards the open aisle.
// Nothing here depends on neighbouring chunk data, block entities or
// attachments that would drop if edited independently of their support.
function island(use:Use,m:Materials,u:number,v:number,sy:number,w:number,d:number,n:number,feature:boolean):string {
  const middle=Math.floor(w/2)
  if(sy===4){
    if(v!==Math.floor(d/2))return AIR
    const strip=feature&&w>=5&&(use==='meeting'||use==='lobby')
    return Math.abs(u-middle)<=(strip?1:0)?m.lamp:AIR
  }
  switch(use){
    case 'lobby': {
      // One reception desk with a low return. Use the other bays as
      // waiting areas rather than duplicating reception in every niche.
      if(!feature){
        if(v===0)return sy===1?(u===0?m.desk:m.north):sy===2&&u===0?m.lamp:AIR
        return sy===1&&u===middle?m.low:AIR
      }
      if(v===0){
        if(sy===1)return u===0||u===w-1?m.frame:m.desk
        return sy===2?(u===0?m.lamp:u===middle?m.accent:AIR):AIR
      }
      return sy===1&&u===w-1?m.table:AIR
    }
    case 'retail': {
      // Display cases face the aisle. Solid ends frame the coloured stock.
      if(feature&&w>=2){
        if(v)return sy===1&&u===0?m.south:AIR
        if(sy===1)return u===0?'minecraft:cartography_table':m.desk
        if(sy!==2)return AIR
        return u===0?screen:u===w-1?m.lamp:goods[u%goods.length]
      }
      if(!v){
        const end=w>=4&&(u===0||u===w-1)
        if(sy===1)return end?m.frame:m.desk
        if(sy===2)return end?m.frame:goods[(n+u)%goods.length]
        return w>=3?(end?m.frame:m.low):AIR
      }
      if(u===middle)return sy===1?m.accent:sy===2?'minecraft:glass':AIR
      return AIR
    }
    case 'office': {
      if(d===1&&u%3===1)return sy===1?m.east:AIR
      if(!v){
        const cabinet=w>=4&&u===w-1&&u%3!==0
        if(sy===1)return cabinet?m.frame:m.desk
        if(sy===2)return cabinet?'minecraft:iron_block':u%3===0?screen:u===2?m.lamp:AIR
        return AIR
      }
      return sy===1&&u%3===0?m.south:AIR
    }
    case 'meeting': {
      // White presentation board on the end wall, long table, two banks
      // of seats. In a single-row niche use a short board and credenza.
      if(feature&&u===0&&w>=3)return sy===1?m.frame:'minecraft:white_concrete'
      if(v===(d===3?1:0)){
        if(sy===1)return u===middle?m.desk:m.table
        return sy===2&&d===1&&u===middle?(feature?'minecraft:white_concrete':m.lamp):AIR
      }
      if(sy!==1)return AIR
      if(v===0)return m.north
      return u%2===1||w===1?m.south:AIR
    }
    case 'apartment': {
      // Prefer a short wall run for the kitchenette. In a one-room flat
      // it shares one end of the main bay with the bed.
      if(feature&&!v&&(d===1||u>=3)){
        if(sy===1)return u===w-1?'minecraft:cauldron':u===w-2?'minecraft:crafting_table':m.desk
        return sy===2&&w>=3&&u===0?m.lamp:AIR
      }
      if(d===1||n%3!==0){
        if(v)return sy===1&&u===middle?m.low:AIR
        if(sy===1)return u===0?m.desk:u===w-1?books:m.north
        return sy===2&&u===0?m.lamp:AIR
      }
      // Represent a sleeping alcove with wool, never a bed block entity.
      // The adjacent nightstand carries a light. Larger rooms also have
      // a reading nook, book storage and a coffee table.
      if(u<Math.min(2,w))return sy===1?(v?m.accent:pillow):AIR
      if(u===2&&v===0)return sy===1?m.desk:sy===2?m.lamp:AIR
      if(u===w-1&&w>=5&&!v)return sy===3?m.low:books
      if(u>2&&sy===1)return v?(u===3?m.low:AIR):m.north
      return AIR
    }
    case 'cafe': {
      // Counter service at the end of a row of booths. A very shallow
      // alcove gets a single table and stool facing along the wall.
      if(d===1){
        if(sy!==1)return AIR
        return u?m.east:m.desk
      }
      if(feature&&w>=2){
        if(!v)return sy===1?m.frame:sy===2?u?'minecraft:cauldron':m.lamp:AIR
        return sy===1&&v===1?m.table:AIR
      }
      if(v===(d===3?1:0)){
        if(sy===1)return u===0?m.desk:m.table
        return sy===2&&u===0&&w>1&&n%3===0?m.lamp:AIR
      }
      return sy===1?(v?m.south:m.north):AIR
    }
    case 'library': {
      if(feature&&d===2&&w>=3){
        if(v)return sy===1&&u%2===1?m.south:AIR
        if(!u)return books
        return sy===1?m.desk:sy===2&&u===w-1?m.lamp:AIR
      }
      if(!v)return w>=4&&(u===0||u===w-1)?m.frame:books
      if(v===1){
        if(sy===1)return u===0?m.desk:m.table
        return sy===2&&!u&&w>1?m.lamp:AIR
      }
      return sy===1&&u%2===1?m.south:AIR
    }
  }
}

interface Focus {score:number; key:number; count:number}
function furnish(use:Use,scheme:Scheme,turn:number,x0:number,x1:number,z0:number,z1:number,
    facesWest:boolean,facesNorth:boolean,focus:Focus,oblique:boolean):Furniture {
  if(x1<x0)return empty
  const width=x1-x0+1,depth=z1-z0+1,alongZ=depth>width
  const rotation=alongZ?(facesWest?1:3):(facesNorth?2:0)
  const m=finishes[scheme][(turn+rotation)%4]
  const [w,d]=sizes[use]
  const a=pitch(alongZ?depth:width,w,oblique),b=pitch(alongZ?width:depth,d,oblique)
  // Rank the actual fitting bays once. The selected bay gets the counter,
  // kitchenette or presentation board, even in separately clipped chunks.
  const compactKitchen=use==='apartment'&&a.size>=3&&b.size===1
  const key=z0*1024+x0
  const score=(compactKitchen?100:0)+a.size*5+b.size*6+z1/1024
  focus.count++
  if(score>focus.score){focus.score=score;focus.key=key}
  return (x,z,sy)=>{
    const h=(rotation===0?x-x0:rotation===1?z-z0:rotation===2?x1-x:z1-z)-a.start
    const k=(rotation===0?z-z0:rotation===1?x1-x:rotation===2?z1-z:x-x0)-b.start
    if(h<0||k<0||h>=a.occupied||k>=b.occupied)return AIR
    const u=h%a.step,v=k%b.step
    if(u>=a.size||v>=b.size)return AIR
    const n=Math.floor(h/a.step)+Math.floor(k/b.step)
    const feature=n===0&&key===focus.key&&(use!=='cafe'||focus.count>1||a.occupied>a.size||b.occupied>b.size)
    return island(use,m,u,v,sy,a.size,b.size,n,feature)
  }
}

interface Band {
  first:number; last:number; spine:number; right:number; leftFurniture:Furniture; rightFurniture:Furniture
  side:Furniture
}

/** Plan a bounded number of rectangular areas independently of floor size.
 * Caller handles the exterior, walls, stairs and original warehouse cargo.
 * at() takes pre-rotation block coordinates and returns world-oriented states.
 */
export function makeInterior(b:Building,plan:BuildingPlan,layout:FloorLayout,index:number,use:FloorUse,finish:Finish):
    {at:Furniture,partition:string} {
  const purpose=use==='auto'?program(b.style,index,b.floors):use
  const scheme=finish!=='auto'?finish:b.style==='warehouse'?'industrial':
    purpose==='apartment'||purpose==='cafe'||purpose==='library'?'warm':'cool'
  const partition=finishes[scheme][0].partition
  if(!layout.furnished)return {at:empty,partition}

  const {width:w,depth:d,stairX:sx,stairZ:sz,partitionX:divider}=plan
  const turn=quarter(b.rotation),stairs=b.floors>1,oblique=b.rotation%90!==0
  const office=layout.split&&layout.kind==='office'
  const left=Math.max(2,divider+1),right=w-3
  const entry=divider?plan.doorOfficeX:plan.doorX,entryWidth=divider?1:plan.doorWidth
  const aisle=layout.split?layout.doorX:!index?entry:Math.floor((left+right)/2)
  const lanes=oblique?2:!index&&!layout.split?entryWidth:1
  // Cross the office wing on the landing side of its partition, even if
  // the divider has been moved past the staircase. Keep the upper approach
  // open all the way from that crossing to the first step.
  const upper=office?Math.min(sz-1,layout.backZ-1):sz-1,lower=sz+5
  const tinyWing=!!divider&&index>0&&left===sx-2
  const cuts=[1,d-2]
  if(stairs)cuts.push(upper,lower)
  // The glass cap across the last stair occupies two cells on the lower
  // approach. Keep its southern bypass clear, including the corner rails.
  if(stairs&&index===b.floors-1)cuts.push(lower+1)
  if(layout.split)cuts.push(layout.frontZ)
  if(office)cuts.push(layout.backZ,layout.doorZ)
  if(oblique){
    // Leave face-connected aisles around the cardinal treads and doors
    // before sizing the islands, so a rotated gap cannot pinch shut.
    if(stairs)cuts.push(upper-1,lower+1)
    if(layout.split)cuts.push(layout.frontZ-1,layout.frontZ+1)
    if(office)cuts.push(layout.backZ-1,layout.backZ+1,layout.doorZ-1)
  }
  if(divider&&!index)cuts.push(plan.passageZ,plan.passageZ+1)
  if(!index)cuts.push(d-3)
  cuts.sort((a,b)=>a-b)
  const bands:Band[]=[]
  const focus:Focus={score:-1,key:-1,count:0}
  for(let i=1;i<cuts.length;i++){
    const first=cuts[i-1]+1,last=cuts[i]-1
    if(first>last||last>=d-2)continue
    const core=stairs&&first>upper&&first<lower
    const west=office&&first>layout.backZ
    const hi=west?layout.sideX-1:core?sx-2:right
    const spine=core?Math.min(aisle,index?sx-2:sx-1):aisle
    const north=layout.split&&(last+1===layout.frontZ||office&&last+1===layout.backZ)
    const room=(from:number,to:number,westFacing:boolean)=>
      furnish(purpose,scheme,turn,from,to,first,last,westFacing,north,focus,oblique)
    // On the far side of an L-shaped divider the clear stair corridor
    // continues to the moved side door. Only furnish the outer recess.
    const side=west&&first>lower?room(layout.sideX+1,sx-1,false):empty
    bands.push({first,last,spine,right:hi,side,
      leftFurniture:room(left,Math.min(spine-1,hi),false),
      rightFurniture:room(Math.max(left,spine+lanes),hi,true)})
  }
  let previousZ=-1,band:Band|undefined
  function at(x:number,z:number,sy:number):string {
    if(sy<1||sy>4||x<left||x>right||z<2||z>d-3)return AIR
    if(tinyWing&&sy===4&&x===left&&z===sz+2)return finishes[scheme][turn].lamp
    if(z!==previousZ){
      previousZ=z
      band=undefined
      for(const row of bands)if(z>=row.first&&z<=row.last){band=row;break}
    }
    if(!band)return AIR
    if(x>band.right){
      if(office&&x>layout.sideX&&x<sx)return band.side(x,z,sy)
      return AIR
    }
    if(x>=band.spine&&x<band.spine+lanes)return AIR
    return x<band.spine?band.leftFurniture(x,z,sy):band.rightFurniture(x,z,sy)
  }
  return {at,partition}
}
