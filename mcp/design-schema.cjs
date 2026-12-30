'use strict'

// Both transports accept the same operation shape. The planner knows the
// target kind of an edit and checks its rotation constraints before applying.
const rotation={
 type:'number',
 description:'顺时针角度。普通建筑可取任意有限数值，含负数和小数，按 360° 归一化。联动建筑请修改主体。shop-house 商住楼、独立投影和自定义结构仅支持 0、90、180、270。'
}
const sidewalkProfile={
 type:'string',enum:['old-alley','plain','shaded','market','arterial','riverside','estate','park','arcade','plaza'],
 description:'普通道路的人行道铺装。自动设置单侧建议宽度与主材，可用 sidewalk 和 sidewalkMaterial 覆盖。'
}
const sidewalkDetail={
 type:'string',enum:['corners','guide','drain','full'],
 description:'普通道路弯道补面、导向带、带盖边沟或三项组合。导向或边沟至少 3 格，组合至少 4 格。边沟需同高和至少 2 格路基。'
}
const operations={
 type:'array',minItems:1,maxItems:32,
 items:{
  type:'object',required:['type'],additionalProperties:true,
  properties:{
   type:{type:'string',enum:['road.add','building.add','prefab.add','structure.add','edit'],description:'操作类型'},
   rotation,sidewalkProfile,sidewalkDetail,
   set:{type:'object',description:'edit 要修改的字段',properties:{rotation,
    sidewalkDetail:{type:['string','null'],enum:[...sidewalkDetail.enum,null],description:sidewalkDetail.description+'传 null 取消。'},
    sidewalkProfile:{type:['string','null'],enum:[...sidewalkProfile.enum,null],description:sidewalkProfile.description+'传 null 恢复自定义单色。'}
   },additionalProperties:true}
  }
 }
}
module.exports={operations}
