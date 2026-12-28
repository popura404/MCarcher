import {FLOOR_HEIGHT,type Building,type DetailBox} from '../../engine/model.ts'

/** One-block projections for compact street frontages. The downpipe and
 * canopy follow a rotated 17 × 17 parent. Four metres clear at the door. */
export function courtyardV1(b:Building){
 if(b.style!=='residential'||b.width!==17||b.depth!==17||b.doorOffset!==0)
  throw Error('ASSEMBLY_UNSUPPORTED_EDIT 请保持 17 × 17 的住宅和居中入口，或先解除整组关联')
 const top=b.floors*FLOOR_HEIGHT
 const slab='smooth_stone_slab[type=bottom]',sill='polished_andesite',stone='smooth_stone'
 const front:DetailBox[]=[
  [5,4,17,11,4,17,stone],[6,3,17,6,3,17,sill],[10,3,17,10,3,17,sill],
  [0,top,17,16,top,17,slab]
 ]
 for(const start of [1,11])for(let i=1;i<b.floors;i++){
  const y=i*FLOOR_HEIGHT
  front.push([start,y,17,start+4,y,17,sill],
   [start,y+1,17,start+4,y+1,17,'white_terracotta'],
   [start,y+2,17,start+4,y+3,17,'light_blue_stained_glass'],
   [start,y+4,17,start+4,y+4,17,stone])
  for(const x of [start,start+4])front.push([x,y+1,17,x,y+3,17,stone])
 }
 const east:DetailBox[]=[
  [17,0,2,17,0,2,sill],[17,1,2,17,top-1,2,'andesite_wall[up=true]'],
  [17,top,0,17,top,16,slab]
 ]
 for(let i=1;i<b.floors;i+=2){
  const y=i*FLOOR_HEIGHT+1
  east.push([17,y,10,17,y,11,'iron_block'],[17,y-1,10,17,y-1,11,slab])
 }
 return {front:{name:'临街玻璃阳台与雨棚',boxes:front},east:{name:'落水管、外机与檐口',boxes:east}}
}
