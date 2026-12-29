import type {Building,FloorPlan} from '../../engine/model.ts'
import {canonicalState} from '../../engine/states.ts'
import {Layer} from '../districts/site'
import {drawShopFront,flat,lobbyDoorOffset,shopDoorOffsets,shopGroundFloor} from '../districts/shaded-buildings'

function unsupported(reason:string):never{
 throw Error('ASSEMBLY_UNSUPPORTED_EDIT '+reason+'，或先解除整组关联 (detach_group)')
}
function checkFloors(floors:number){
 if(!Number.isInteger(floors)||floors<2||floors>17)unsupported('商住楼支持 2–17 层')
}
export function checkShopShape(b:Building){
 checkFloors(b.floors)
 if(b.style!=='residential'||b.width!==25||b.depth!==13||b.doorOffset!==lobbyDoorOffset||b.rotation%90)
  unsupported('商住楼须保持 25 × 13 住宅、入口偏移 +10、朝向 0/90/180/270 度')
}

// Seed missing storeys before applying a user's edits. A saved empty plan
// is a deliberate reset. Both that and dormant upper floors must survive.
export function shopFloorPlans(plans:Building['floorPlans'],floors:number,from=0){
 checkFloors(floors)
 const result:Record<number,FloorPlan>={...plans}
 for(let i=from;i<floors;i++){
  if(Object.hasOwn(result,i))continue
  if(i===0){
   const ground=shopGroundFloor()
   result[i]={...ground,floor:canonicalState(ground.floor)}
  }else{
   const plan=flat(0)
   for(const box of plan.details)box[6]=canonicalState(box[6])
   result[i]=plan
  }
 }
 return result
}

export function shopHouseV1(b:Building){
 checkShopShape(b)
 const ground=b.floorPlans?.[0]
 if(ground?.use!=='retail'||(ground.split??b.split)||(ground.furnished??b.furnished))
  unsupported('商住楼首层须为零售，关闭自动隔断和家具以保留四铺通道')
 for(const [x,y,z,X,,Z] of ground.details??[]){
  if(y>2)continue
  for(const [i,offset] of [...shopDoorOffsets,lobbyDoorOffset].entries()){
   const door=12+offset,lobby=offset===lobbyDoorOffset,aisle=lobby?9:2
   if(x<=door&&X>=door&&Z>=aisle)
    unsupported('商住楼首层摆件挡住'+(lobby?'住宅入口':'第 '+(i+1)+' 间商铺通道')+'，局部坐标 ('+[door,y,Math.max(aisle,z)].join(', ')+')')
  }
 }
 for(let i=1;i<b.floors;i++){
  const plan=b.floorPlans?.[i]
  if(!plan)unsupported('商住楼缺少第 '+(i+1)+' 层设置')
  const use=plan.use??b.use??'auto'
  if(use!=='apartment'&&use!=='auto')unsupported('商住楼第 '+(i+1)+' 层须保持住宅用途')
 }
 // The front wall centre is local (12,12). The overlay includes shop
 // partitions inside the footprint and must be emitted after the body.
 const layer=new Layer()
 drawShopFront(layer.at(12,12),b.floors,0)
 return {front:{name:'1号 · 四铺门面与住户阳台',boxes:layer.boxes}}
}
