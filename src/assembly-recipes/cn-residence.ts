import {FLOOR_HEIGHT,type Building,type DetailBox} from '../../engine/model.ts'

// Frozen recipe v1. All boxes are local to the unrotated building, including
// projections beyond its 25 × 13 footprint. The main door is centred at u=12.
export function residenceV1(b:Building){
 if(b.style!=='residential'||b.width!==25||b.depth!==13||b.doorOffset!==0)
  throw Error('ASSEMBLY_UNSUPPORTED_EDIT 请保持 25 × 13 的住宅和居中入口，或先解除整组关联 (detach_group)')
 const top=b.floors*FLOOR_HEIGHT
 const white='white_concrete',pink='white_terracotta',slab='smooth_stone_slab[type=bottom]'
 const wall='andesite_wall[up=true]',base='polished_andesite'
 const front:DetailBox[]=[]
 if(b.floors>1)for(const x of [4,16]){
  for(const u of [x,x+4])front.push([u,5,13,u,top-1,14,white])
  for(let y=FLOOR_HEIGHT;y<top;y+=FLOOR_HEIGHT)front.push(
   [x+1,y,13,x+3,y,14,white],
   [x+1,y+1,14,x+3,y+1,14,pink],
   [x+1,y+2,14,x+3,y+3,14,'light_blue_stained_glass'],
   [x+1,y+4,14,x+3,y+4,14,white]
  )
  front.push([x,top,13,x+4,top,14,slab])
 }
 front.push(
  [10,0,13,10,2,13,base],[14,0,13,14,2,13,base],
  [10,3,13,14,3,13,'smooth_stone'],[10,3,14,14,3,14,slab],[10,4,13,14,4,13,pink]
 )
 if(b.floors>1)front.push([12,5,13,12,top-1,13,pink])
 for(const x of [0,24])front.push([x,1,13,x,top-1,13,wall],[x,0,13,x,0,13,base])
 // The original sixth storey has no unit. Keep that gap when extending
 // upwards, then alternate right/left starting on the seventh storey.
 for(const x of [2,22])for(let i=x===2?1:2;i<b.floors;i+=2){
  if(i===5)continue
  const y=i*FLOOR_HEIGHT+1
  front.push([x,y,13,x,y,13,'iron_block'],[x,y,14,x,y,14,'iron_trapdoor[facing=south,half=bottom,open=true]'])
 }
 front.push([0,top,13,24,top,13,slab])
 for(const x of [4,8,16,20])front.push([x,0,13,x,4,13,base])
 for(const x of [4,16])for(let y=2*FLOOR_HEIGHT;y<top;y+=FLOOR_HEIGHT)front.push([x,y,15,x+4,y,15,slab])
 for(const x of [1,21])front.push([x,2,13,x+2,3,13,'iron_bars[east=true,west=true]'])
 const east:DetailBox[]=[
  [25,1,0,25,top-1,0,wall],[25,0,0,25,0,0,base],
  [25,1,4,25,top-1,4,'smooth_quartz'],[25,1,8,25,top-1,8,'smooth_quartz'],
  [25,0,4,25,0,4,base],[25,0,8,25,0,8,base],[25,top,0,25,top,13,slab]
 ]
 return {front:{name:'封阳台、门斗与外机',boxes:front},east:{name:'东侧落水管及檐线',boxes:east}}
}
