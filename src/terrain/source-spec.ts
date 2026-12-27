import type {Bounds,CatalogData,Point} from '../model'
import {validateHeightfield,type Heightfield} from '../heightfield'
import {checkArea} from './archive'
import {parseRecipe,readRole} from './recipes'
import {bool,items,numberIn,object,registry,type Algorithm} from './spec-helpers'
import type {ExtensionParams} from './recipe-types'
import type {HeightSource,Mask,SnapshotSource,SourceSpec,StrataSource} from './source-types'
import type {TerrainGrid,TerrainSink} from './types'

export type SourceAlgorithm=Algorithm&{
 apply:(params:ExtensionParams,source:TerrainGrid,target:TerrainGrid,sink:TerrainSink)=>void
}
export const sourceAlgorithms=registry<SourceAlgorithm>('地形来源')
const limit=33_554_432
function samples(v:unknown){
 if(v instanceof Uint16Array)return v
 const array=items(v,'灰度样本',limit)
 return Uint16Array.from(array,x=>numberIn(x,0,65535,'灰度值'))
}
function image(raw:unknown):Heightfield{
 const a=object(raw,['x','z','width','depth','min','max','heights','invert','sourceWidth','sourceDepth','flipX','flipZ','sampling'],'高度图')
 const field={...a,heights:samples(a.heights)} as Heightfield
 validateHeightfield(field)
 checkArea({minX:field.x,minZ:field.z,maxX:field.x+field.width-1,maxZ:field.z+field.depth-1,minY:0,maxY:0})
 return field
}
function mask(raw:unknown,name:string):Mask{
 const a=object(raw,['width','depth','heights','sampling','unknown'],name)
 const width=numberIn(a.width,1,limit,'遮罩宽度'),depth=numberIn(a.depth,1,limit,'遮罩深度')
 const heights=samples(a.heights)
 if(width*depth>limit||width*depth!==heights.length)throw Error(name+' 样本数量与尺寸不符')
 const result:Mask={width,depth,heights}
 if(a.sampling!==undefined){
  if(a.sampling!=='nearest'&&a.sampling!=='linear')throw Error(name+' 的采样方式不支持')
  if(a.sampling==='linear'&&name!=='weight')throw Error('标签和保留遮罩只能用最近邻采样')
  result.sampling=a.sampling
 }
 if(a.unknown!==undefined)result.unknown=numberIn(a.unknown,0,65535,'遮罩的未知值')
 return result
}
const coordinate=(n:unknown)=>numberIn(n,-2048,2047,'高程')
function offset(raw:unknown):Point{
 const o=object(raw,['x','y','z'],'移动偏移')
 return {x:numberIn(o.x,-59_999_966,59_999_966,'横向偏移'),y:numberIn(o.y,-4095,4095,'垂直偏移'),
  z:numberIn(o.z,-59_999_966,59_999_966,'纵向偏移')}
}
const masks=['zone','wet','preserve','weight'] as const
export function validateSource(raw:unknown,catalog?:CatalogData):SourceSpec{
 const kind=(raw as SourceSpec)?.kind
 if(kind==='extension'){
  const a=object(raw,['kind','id','version','params'],'扩展来源')
  return {kind,...sourceAlgorithms.read({id:a.id,version:a.version,params:a.params})}
 }
 if(kind==='surface'||kind==='snapshot'){
  const a=object(raw,['kind','bounds','offset','depth','keepWater','keepVegetation','excludeArtificial','lossless','copyBiomes'],'存档地形')
  const b=a.bounds as Bounds
  checkArea(b)
  const result:SnapshotSource={kind,bounds:{...b}}
  if(a.offset!==undefined){
   const {x,y,z}=result.offset=offset(a.offset)
   checkArea({minX:b.minX+x,maxX:b.maxX+x,minY:b.minY+y,maxY:b.maxY+y,minZ:b.minZ+z,maxZ:b.maxZ+z})
   if(a.copyBiomes&&(x%4||y%4||z%4))throw Error('群系采样单元必须按 4 格的整数倍移动')
  }
  if(a.depth!==undefined)result.depth=numberIn(a.depth,1,4096,'地表提取深度')
  for(const k of ['keepWater','keepVegetation','excludeArtificial','lossless','copyBiomes'] as const)
   if(a[k]!==undefined)result[k]=bool(a[k],k)
  if(kind==='snapshot'&&(result.depth!==undefined||result.keepWater===false||result.keepVegetation===false||result.excludeArtificial))
   throw Error('保留三维原貌时不能截断地层或移除覆盖物，请选择提取地表')
  return result
 }

 if(kind!=='heightmap'&&kind!=='strata')throw Error('地形来源类型无效')
 const extra=kind==='heightmap'?['field','crop','relative','waterY']:['roles']
 const a=object(raw,['kind','baseY','recipe',...masks,...extra],'来源')
 const baseY=coordinate(a.baseY)
 const recipe=kind==='heightmap'&&a.recipe===undefined?undefined:parseRecipe(a.recipe,catalog?.blocks)
 let result:HeightSource|StrataSource
 if(kind==='heightmap'){
  const field=image(a.field)
  result={kind,field,baseY}
  if(recipe)result.recipe=recipe
  if(a.relative!==undefined)result.relative=bool(a.relative,'相对高程')
  if(a.waterY!==undefined){
   result.waterY=coordinate(a.waterY)
   if(!a.wet)throw Error('设置水位时请指定湿区遮罩，其他洼地将保持干燥')
  }
  if(a.wet&&!Number.isInteger(result.waterY))throw Error('湿区遮罩需要指定水位')
  if(a.crop!==undefined){
   const c=object(a.crop,['x','z','width','depth'],'像素裁剪')
   const w=field.sourceWidth??field.width,d=field.sourceDepth??field.depth
   const x=numberIn(c.x,0,w-1,'裁剪起点 X'),z=numberIn(c.z,0,d-1,'裁剪起点 Z')
   result.crop={x,z,width:numberIn(c.width,1,w-x,'裁剪宽度'),depth:numberIn(c.depth,1,d-z,'裁剪深度')}
  }
 }else{
  result={kind,recipe:recipe!,baseY}
  if(a.roles!==undefined){
   result.roles=items(a.roles,'重绘地层',8).map(readRole)
   if(new Set(result.roles).size!==result.roles.length)throw Error('重绘地层不能重复')
  }
 }
 for(const k of masks)if(a[k]!==undefined){
  const layer=result[k]=mask(a[k],k)
  if(result.kind==='heightmap'&&result.crop&&
    (layer.width!==(result.field.sourceWidth??result.field.width)||layer.depth!==(result.field.sourceDepth??result.field.depth)))
   throw Error('同时裁剪时，分区或遮罩图必须与高度图同尺寸')
 }
 return result
}
