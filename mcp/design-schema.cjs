'use strict'

// Both transports accept the same operation shape. The planner knows the
// target kind of an edit and checks its rotation constraints before applying.
const rotation={
 type:'number',
 description:'顺时针角度。普通建筑可取任意有限数值，含负数和小数，按 360° 归一化。联动建筑请修改主体。shop-house 商住楼、独立投影和自定义结构仅支持 0、90、180、270。'
}
const operations={
 type:'array',minItems:1,maxItems:32,
 items:{
  type:'object',required:['type'],additionalProperties:true,
  properties:{
   type:{type:'string',enum:['road.add','building.add','prefab.add','structure.add','edit'],description:'操作类型'},
   rotation,
   set:{type:'object',description:'edit 要修改的字段',properties:{rotation},additionalProperties:true}
  }
 }
}
module.exports={operations}
