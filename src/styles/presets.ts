import {buildingPlan,floorLayout} from '../../engine/buildings.ts'
import {interiorPalette,makeInterior} from '../../engine/interiors.ts'
import {defaultTrim} from '../architecture'
import {uid,type Building,type Item,type Project} from '../model'
import {checkStyleRef,exampleIds,readStyleDraft,STYLE_LIMIT,styleName} from './data'
import type {StyleDraft,StyleEdit,StyleKind,StylePreset,StyleRef} from './types'

const all:StyleKind[]=['warehouse','residential','shop','road']
const examples:StylePreset[]=[
 {
  id:exampleIds[0],revision:1,name:'九十年代工业区',appliesTo:[...all],
  building:{
   wall:'minecraft:bricks',glass:'minecraft:light_gray_stained_glass',roof:'minecraft:deepslate_tiles',
   trim:'minecraft:polished_andesite',floor:'minecraft:smooth_stone',partition:'minecraft:light_gray_concrete',
   facade:'masonry',finish:'industrial'
  },
  road:{
   material:'minecraft:gray_concrete',sidewalkMaterial:'minecraft:stone_bricks',markingMaterial:'minecraft:yellow_concrete',
   lampMaterial:'minecraft:ochre_froglight[axis=y]',poleMaterial:'minecraft:polished_basalt[axis=y]',plinthMaterial:'minecraft:polished_blackstone'
  }
 },
 {
  id:exampleIds[1],revision:1,name:'千禧年住宅区',appliesTo:[...all],
  building:{
   wall:'minecraft:white_terracotta',glass:'minecraft:light_blue_stained_glass',roof:'minecraft:red_terracotta',
   trim:'minecraft:smooth_sandstone',floor:'minecraft:oak_planks',partition:'minecraft:smooth_quartz',
   facade:'frame',finish:'warm'
  },
  road:{
   material:'minecraft:black_concrete',sidewalkMaterial:'minecraft:polished_diorite',markingMaterial:'minecraft:white_concrete',
   lampMaterial:'minecraft:sea_lantern',poleMaterial:'minecraft:iron_block',plinthMaterial:'minecraft:polished_andesite'
  }
 }
]

// A palette opened in a form may be modified before the user confirms it.
// Never hand out references to a built-in or to an undo snapshot.
export function listStyles(p:Project):StylePreset[]{
 return structuredClone([...examples,...(p.stylePresets??[])])
}

export function resolveStyle(p:Project,ref:StyleRef):StylePreset{
 checkStyleRef(ref)
 const style=examples.find(s=>s.id===ref.id)??p.stylePresets?.find(s=>s.id===ref.id)
 if(!style)throw Error('风格已删除或不属于当前工程，请重新选择')
 if(style.revision!==ref.revision)throw Error('风格修订号已变化，请重新预览')
 return structuredClone(style)
}

function partitionOf(b:Building){
 if(b.partition!==undefined)return b.partition
 const use=b.use??'auto',finish=b.finish??'auto'
 if(finish!=='auto')return interiorPalette(finish,0).partition
 if(use==='auto'&&b.autoLayout!=='program')return b.wall
 // Ask the renderer for the default partition without inheriting the
 // selected building's floor-specific paint, furniture or custom details.
 const base={...b,floorPlans:undefined,furnished:false}
 return makeInterior(base,buildingPlan(base),floorLayout(base,0),0,use,finish).partition
}

export function extractStyle(item:Item,name:string):StyleDraft{
 if(item.kind==='building'){
  const {wall,glass,roof,trim=defaultTrim,floor,facade='classic',finish='auto'}=item
  return readStyleDraft({name,appliesTo:[item.style],
   building:{wall,glass,roof,trim,floor,partition:partitionOf(item),facade,finish}})
 }
 if(item.kind==='road'){
  const {material,sidewalkMaterial,markingMaterial,lampMaterial='minecraft:sea_lantern',
   poleMaterial='minecraft:polished_basalt[axis=y]',plinthMaterial='minecraft:polished_andesite'}=item
  return readStyleDraft({name,appliesTo:['road'],
   road:{material,sidewalkMaterial,markingMaterial,lampMaterial,poleMaterial,plinthMaterial}})
 }
 throw Error('只能从建筑主体或道路提取风格')
}

/** Only preset data is edited. Previously applied objects remain independent. */
export function editStyle(p:Project,edit:StyleEdit):Project{
 const presets=p.stylePresets??[]
 function add(input:StyleDraft):Project{
  if(presets.length>=STYLE_LIMIT)throw Error('每个工程最多保存 '+STYLE_LIMIT+' 个自定义风格')
  const draft=readStyleDraft(input)
  let id='style-'+uid()
  while(presets.some(s=>s.id===id))id='style-'+uid()
  return {...p,stylePresets:[...presets,{id,revision:1,...draft}]}
 }
 if(edit.action==='create')return add(edit.draft)
 const {id,revision,...current}=resolveStyle(p,edit.ref)
 if(edit.action==='copy')return add({...current,name:edit.name})
 if(examples.some(s=>s.id===id))throw Error('内置风格不能修改或删除，请先复制为工程风格')
 if(edit.action==='delete'){
  const stylePresets=presets.filter(s=>s.id!==id)
  if(stylePresets.length)return {...p,stylePresets}
  const {stylePresets:_,...rest}=p
  return rest
 }
 let draft:StyleDraft
 if(edit.action==='rename')draft={...current,name:styleName(edit.name)}
 else if(edit.action==='update')draft=readStyleDraft(edit.draft)
 else throw Error('不支持的风格操作')
 if(JSON.stringify(current)===JSON.stringify(draft))return p
 const next={id,revision:revision+1,...draft}
 checkStyleRef(next)
 return {...p,stylePresets:presets.map(s=>s.id===id?next:s)}
}
