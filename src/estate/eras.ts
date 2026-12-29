import type {Building} from '../../engine/model.ts'
import {variation} from '../urban/lot-appearance'
import type {EstateEra,EstateSpec} from './types'

export const eraNames:Record<EstateEra,string>={
 factory:'老厂区家属院',nineties:'1990 年代商住街',garden:'普通商品房',tower:'新区高层社区',renewal:'旧城更新'
}
type Defaults=Required<Pick<EstateSpec,'layout'|'crowding'|'building'|'wall'|'walk'|'greenReservePercent'>>
export const eraDefaults:Record<EstateEra,Defaults>={
 factory:{
  layout:'rows',crowding:72,greenReservePercent:12,
  building:{width:19,depth:13,floors:5,plinthHeight:1},
  wall:{style:'brick',height:3,thickness:1,postEvery:6},walk:{mainWidth:3,branchWidth:2,surface:'plain'}
 },
 nineties:{
  layout:'rows',crowding:62,greenReservePercent:14,
  building:{width:17,depth:15,floors:6,plinthHeight:1},
  wall:{style:'brick',height:2,thickness:1,postEvery:4},walk:{mainWidth:3,branchWidth:3,surface:'brick'}
 },
 garden:{
  layout:'staggered',crowding:43,greenReservePercent:23,
  building:{width:17,depth:17,floors:7,plinthHeight:2},
  wall:{style:'rail',height:3,thickness:1,postEvery:5},walk:{mainWidth:5,branchWidth:3,surface:'stone'}
 },
 tower:{
  layout:'rows',crowding:20,greenReservePercent:30,
  building:{width:15,depth:15,floors:12,plinthHeight:3},
  wall:{style:'rail',height:4,thickness:1,postEvery:8},walk:{mainWidth:5,branchWidth:4,surface:'plain'}
 },
 renewal:{
  layout:'staggered',crowding:53,greenReservePercent:20,
  building:{width:15,depth:13,floors:4,plinthHeight:1},
  wall:{style:'hedge',height:2,thickness:1,postEvery:7},walk:{mainWidth:3,branchWidth:2,surface:'stone'}
 }
}

// Keep the public-facing ground floors in the last row. All sites still
// use the residential entrance and staircase, including above retail.
export function appearance(e:EstateSpec,seed:number,home:number,front:boolean):Partial<Building>{
 const accent=variation(seed,'estate-1/'+e.key+'/home-'+home)<.35
 const facade=e.facades?.find(f=>f.home===home)?.facade
 const choices:Record<EstateEra,Partial<Building>>={
  factory:{facade:'masonry',crown:'classic',bay:4,wall:'minecraft:bricks',trim:'minecraft:stone_bricks',
   roof:'minecraft:polished_andesite',glass:'minecraft:glass',finish:'industrial',autoLayout:'classic'},
  nineties:{facade:'frame',crown:'parapet',bay:4,wall:'minecraft:white_terracotta',
   trim:accent?'minecraft:cyan_terracotta':'minecraft:red_terracotta',roof:'minecraft:stone_bricks',
   glass:'minecraft:light_blue_stained_glass',...(front?{floorPlans:{0:{use:'retail',finish:'warm',split:false}}}:{})},
  garden:{facade:accent?'frame':'loggia',crown:'garden',bay:5,wall:'minecraft:smooth_sandstone',
   trim:'minecraft:stripped_spruce_log[axis=y]',roof:'minecraft:smooth_quartz',glass:'minecraft:glass',
   finish:'warm',autoLayout:'classic'},
  tower:{facade:'ribbon',crown:'plant',bay:6,wall:'minecraft:white_concrete',
   trim:accent?'minecraft:blue_terracotta':'minecraft:cyan_concrete',glass:'minecraft:cyan_stained_glass',
   roof:'minecraft:smooth_stone',finish:'cool',autoLayout:'classic'},
  renewal:{facade:'loggia',crown:accent?'garden':'parapet',bay:4,wall:'minecraft:stone_bricks',
   trim:'minecraft:smooth_quartz',glass:'minecraft:glass',roof:'minecraft:polished_deepslate'}
 }
 return {...(e.era?choices[e.era]:{}),...(facade?{facade}:{})}
}
