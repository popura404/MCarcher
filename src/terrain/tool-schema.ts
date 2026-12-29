import type {CatalogData} from '../model'
import {biomeIndex} from '../registry'
import {parseConditions} from './conditions'
import {materialResolver} from './properties'
import {parseRecipe,validateMix,type MaterialMix} from './recipes'
import {object,numberIn as num,bool,items} from './spec-helpers'
import {same} from './tool-geometry'
import type {NatureTool,Outlet,RiverBank,RiverPoint,RiverSegment,ShoreSettings,Stroke} from './tool-types'
import {riverNames,riverPreset} from './river-presets'

type Input=Record<string,unknown>
function choice<const T extends string>(v:unknown,values:T[],label:string):T{
 if(!values.includes(v as T))throw Error(label+' 需要 '+values.join('、')+' 之一')
 return v as T
}
function range(v:unknown,lo:number,hi:number,label:string):[number,number]{
 const [a,b]=items(v,label,2,2).map(n=>num(n,lo,hi,label))
 if(a>b)throw Error(label+' 范围次序无效')
 return [a,b]
}
function y(v:unknown){return num(v,-2048,2047,'高程')}
function coord(v:unknown){return num(v,-29999983,29999983,'方块坐标')}
function point(v:unknown){
 const a=object(v,['x','z'],'平面坐标')
 return {x:coord(a.x),z:coord(a.z)}
}
function path(v:unknown,min=1,limit=2048){
 const list=items(v,'路径',limit,min).map(point)
 if(min>1&&list.some((p,i)=>i&&same(p,list[i-1])))throw Error('路径不能有重合的相邻控制点')
 return list
}
const strokeFields=['path','radius','shape']
function stroke(a:Input):Stroke{
 return {path:path(a.path),radius:num(a.radius,0,256,'笔刷半径',false),
  shape:choice(a.shape??'circle',['circle','square'],'笔刷形状')}
}
function mask(a:Input){
 return a.stroke===undefined?{}:{stroke:stroke(object(a.stroke,strokeFields,'笔触'))}
}
function filter(a:Input){
 const {elevation,slope,original}=a
 return parseConditions({elevation,slope,original})
}
const site=['elevation','slope','original']
const shoreFields=['width','thickness','material','side','bend','maxSlope','steep','inner','outer','shallows','shallowDepth']
const waterFields=['kind','level','seed','outlets','fluid','bed','recipe','fillWater','shore','biome']
function outlet(v:unknown):Outlet{
 const a=object(v,['edge','min','max'],'出水口')
 const min=coord(a.min),max=coord(a.max)
 if(max<min)throw Error('出水口范围次序无效')
 return {edge:choice(a.edge,['north','south','east','west'],'出口边界'),min,max}
}
function bankSlope(v:unknown){return num(v??1,.05,16,'岸坡',false)}
function riverPoints(input:unknown,level:number,segments?:RiverSegment[]){
 const result:RiverPoint[]=[]
 for(const raw of items(input,'河流控制点',512,2)){
  const p=object(raw,['x','z','width','depth','level','drop','bankSlope'],'河流控制点')
  const next=p.level===undefined?level:y(p.level)
  const drop=p.drop===undefined?false:bool(p.drop,'跌水口')
  if(next!==level&&!drop)throw Error('水位变化须在对应控制点设置跌水口')
  if(drop&&(!result.length||next>=level))throw Error('跌水口须在下游明确指定更低水位')
  const segment=segments?.[Math.min(result.length,segments.length-1)]
  const q={x:coord(p.x),z:coord(p.z),width:segment?.width??num(p.width,2,512,'河宽',false),
   depth:segment?.depth??num(p.depth,1,128,'河深'),bankSlope:segment?.bankSlope??bankSlope(p.bankSlope),level:next,drop}
  if(result.length&&same(q,result.at(-1)!))throw Error('河流控制点不能相邻重合')
  result.push(q)
  level=next
 }
 return result
}

function materialReaders(catalog?:CatalogData,archived=false){
 const blocks=catalog?.blocks
 const resolve=materialResolver(blocks)
 function state(value:unknown){
  const m=resolve(value as string)
  if(archived&&!m.registered&&!m.id.startsWith('minecraft:'))return m
  if(!m.registered||!m.paintable||m.blockEntity)throw Error('方块未注册、含方块实体或不允许绘制 '+m.state)
  return m
 }
 function materials(value:unknown){
  if(!archived)return validateMix(value as MaterialMix,blocks)
  const result=items(value,'材料组',256).map(raw=>{
   const a=object(raw,['state','weight'],'材料')
   return {state:state(a.state).state,weight:num(a.weight,0,1e9,'材料权重',false)}
  })
  if(!result.some(s=>s.weight>0))throw Error('材料组的权重不能全为零')
  return result
 }
 function mix(value:unknown){
  const m=materials(value)
  for(const s of m){
   const props=resolve(s.state)
   if(props.fluid||props.air||props.attached||props.vegetation)throw Error('地层材料不能是空气、流体、植被或依附方块 '+s.state)
  }
  return m
 }
 return {state,materials,mix,resolve}
}

function segment(raw:unknown,index:number,mix:(v:unknown)=>MaterialMix):RiverSegment{
 const label='第 '+(index+1)+' 段'
 const a=object(raw,['preset','width','depth','bankSlope','bed','left','right','profile','nature'],label)
 const preset=choice(a.preset,Object.keys(riverNames) as RiverSegment['preset'][],label+' 河道类型')
 const base=riverPreset(preset)
 const def=(value:unknown,fallback:unknown)=>value===undefined?fallback:value
 function bank(side:'left'|'right'):RiverBank{
  const name=label+(side==='left'?'左岸':'右岸')
  const b=object(def(a[side],{}),['width','height','material','slope','steps','cap','wall','base','facilities'],name)
  const width=num(def(b.width,base[side].width),0,64,name+'宽度')
  const out:RiverBank={width,height:num(def(b.height,base[side].height),0,32,name+'高度'),
   material:mix(def(b.material,base[side].material))}
  if(b.slope!==undefined)out.slope=num(b.slope,0,16,name+'坡度',false)
  if(b.steps!==undefined)out.steps=items(b.steps,name+'台阶',width,width).map(v=>num(v,0,32,name+'台阶高度'))
  for(const k of ['cap','wall','base'] as const)if(b[k]!==undefined)out[k]=mix(b[k])
  if(b.facilities!==undefined){
   const f=object(b.facilities,['path','rail','lampSpacing','treeSpacing'],name+'沿岸设施')
   out.facilities={path:bool(def(f.path,false),name+'步道'),rail:bool(def(f.rail,false),name+'栏杆'),
    lampSpacing:num(def(f.lampSpacing,0),0,256,name+'路灯间距'),treeSpacing:num(def(f.treeSpacing,0),0,256,name+'树木间距')}
  }
  return out
 }
 const width=num(def(a.width,base.width),2,512,label+'水面宽度')
 const out:RiverSegment={preset,width,depth:num(def(a.depth,base.depth),1,128,label+'水深'),
  bankSlope:num(def(a.bankSlope,base.bankSlope),.05,16,label+'岸坡',false),
  bed:mix(def(a.bed,base.bed)),left:bank('left'),right:bank('right')}
 if(a.profile!==undefined){
  out.profile=items(a.profile,label+'河床断面',width,width).map(v=>num(v,1,128,label+'断面水深'))
  out.depth=Math.max(...out.profile)
 }
 if(a.nature!==undefined){
  if(preset!=='natural')throw Error(label+'仅自然河可设置曲折、侵蚀和沙洲')
  const n=object(a.nature,['meander','erosion','bars'],label+'自然河形态')
  out.nature={meander:num(def(n.meander,0),0,1,'曲折度',false),erosion:num(def(n.erosion,0),0,1,'侵蚀程度',false),
   bars:num(def(n.bars,0),0,1,'沙洲密度',false)}
 }
 return out
}

/** Presets carry no route or project catalog. Installation can defer checking
 * mod registrations, but application always resolves them in the target project. */
export function validateRiverSegment(value:unknown,catalog?:CatalogData,archived=false){
 return segment(value,0,materialReaders(catalog,archived).mix)
}

/** Parse on every entry path, including recalculation of older projects.
 * Only immutable data and canonical full block states enter the layer. */
export function validateNatureTool(raw:unknown,catalog?:CatalogData,archived=false):NatureTool{
 const kind=(raw as Input|null)?.kind,blocks=catalog?.blocks
 const {state,materials,mix,resolve}=materialReaders(catalog,archived)
 function biome(value:unknown){
  if(archived&&typeof value==='string'&&value.length<=4096&&!value.startsWith('minecraft:')&&
    /^[a-z0-9_.-]+:[a-z0-9_./-]+$/.test(value))return value
  if(typeof value!=='string'||!biomeIndex(catalog?.biomes).has(value))throw Error('目标目录未注册群系 '+String(value).slice(0,128))
  return value
 }
 function shore(a:Input,hasLine:boolean):ShoreSettings{
  const out:ShoreSettings={
   width:num(a.width,1,128,'岸带宽度'),thickness:num(a.thickness,1,64,'岸带厚度'),
   side:choice(a.side??'both',['both','left','right'],'岸侧'),bend:choice(a.bend??'both',['both','inner','outer'],'弯侧'),
   maxSlope:num(a.maxSlope??35,0,90,'缓岸最大坡度',false),shallowDepth:num(a.shallowDepth??1,1,64,'浅滩深度')
  }
  for(const k of ['material','inner','outer','steep','shallows'] as const)if(a[k]!==undefined)out[k]=mix(a[k])
  if(!hasLine&&(out.side!=='both'||out.bend!=='both'||out.inner||out.outer))throw Error('单岸或内外弯设置需要有方向的参考线')
  return out
 }
 const seed=(a:Input)=>num(a.seed??1997,-2147483648,2147483647,'种子')
 function recipe(a:Input){
  if(a.recipe===undefined)return {}
  const recipe=parseRecipe(a.recipe,blocks)
  for(const id of recipe.dependencies??[])state(id)
  return {recipe}
 }
 switch(kind){
  case 'biome':{
   const a=object(raw,['kind','id','mode','minY','maxY','required','stroke'],'群系笔刷')
   const mode=choice(a.mode,['band','surface','column'],'群系模式')
   const band=mode==='band'?{minY:y(a.minY),maxY:y(a.maxY)}:undefined
   if(band&&band.maxY<band.minY)throw Error('群系高度带次序无效')
   if(!band&&(a.minY!==undefined||a.maxY!==undefined))throw Error('仅指定高度带时可填写上下界')
   return {kind,mode,id:biome(a.id),required:bool(a.required??false,'要求完整覆盖'),...band,...mask(a)}
  }
  case 'shore':{
   const a=object(raw,['kind','line','seed','recipe',...shoreFields],'岸带')
   const line=a.line===undefined?{}:{line:path(a.line,2,512)}
   return {kind,seed:seed(a),...line,...shore(a,!!line.line),...recipe(a)}
  }
  case 'river':case 'lake':case 'coast':{
   const a=object(raw,[...waterFields,...(kind==='river'?['points','segments']:['boundary','origin','depth','bankSlope'])],'水体')
   const fluid=state(a.fluid??'minecraft:water').state
   if(fluid!=='minecraft:water[level=0]')throw Error('水体只接受静止源水')
   const outlets=a.outlets===undefined?[]:items(a.outlets,'出口',64,0).map(outlet)
   if(kind==='lake'&&outlets.length)throw Error('封闭湖泊不能指定开放出口')
   if(kind==='coast'&&!outlets.length)throw Error('海湾需要明确的开放边界')
   const level=y(a.level)
   const common={seed:seed(a),level,fluid,outlets,fillWater:bool(a.fillWater??true,'注水'),
    ...a.biome===undefined?{}:{biome:biome(a.biome)},...recipe(a),
    ...a.shore===undefined?{}:{shore:shore(object(a.shore,shoreFields,'岸带'),kind==='river')},
    ...a.bed===undefined?{}:{bed:mix(a.bed)}}
   if(kind==='river'){
    if(a.segments===undefined)return {kind,...common,points:riverPoints(a.points,level)}
    if(a.bed!==undefined||a.shore!==undefined||a.recipe!==undefined)
     throw Error('分段河道请分别设置各段河床与左右岸，不能同时指定整条河的材料或配方')
    const segments=items(a.segments,'河段',511).map((s,i)=>segment(s,i,mix))
    const points=riverPoints(a.points,level,segments)
    if(segments.length!==points.length-1)throw Error('河段数量须等于控制点数量减一')
    return {kind,...common,points,segments}
   }
   const boundary=path(a.boundary,3,512)
   if(same(boundary[0],boundary.at(-1)!))boundary.pop()
   if(boundary.length<3)throw Error('水体边界需要至少三个顶点')
   return {kind,...common,boundary,origin:point(a.origin),bankSlope:bankSlope(a.bankSlope),
    ...a.depth===undefined?{}:{depth:num(a.depth,1,128,'水深')}}
  }
  case 'brush':{
   const a=object(raw,['kind','mode','seed','amount','strength','hardness','falloff','noiseScale','targetY','startY','endY',
    'material','thickness','offset',...site,...strokeFields],'地形笔刷')
   const mode=choice(a.mode,['raise','lower','smooth','flatten','grade','noise','paint'],'地形笔刷模式')
   const base={kind,mode,seed:seed(a),...stroke(a),...filter(a),
    strength:num(a.strength??1,0,1,'笔刷强度',false),hardness:num(a.hardness??.5,0,1,'笔刷硬度',false),
    falloff:choice(a.falloff??'smooth',['linear','smooth'],'边缘衰减')}
   if(mode==='grade'&&(base.path.length!==2||same(base.path[0],base.path[1])))throw Error('定坡需要两个不同的起终点')
   return {...base,kind,
    ...mode==='flatten'?{targetY:y(a.targetY)}:{},
    ...a.startY===undefined?{}:{startY:y(a.startY)},...a.endY===undefined?{}:{endY:y(a.endY)},
    ...a.material===undefined&&mode!=='paint'?{}:{material:mix(a.material)},
    ...mode==='paint'?{thickness:num(a.thickness??1,1,128,'厚度'),offset:num(a.offset??0,0,256,'表层偏移')}:{},
    ...mode==='noise'?{noiseScale:num(a.noiseScale??8,1,512,'噪声尺度',false)}:{},
    ...['raise','lower','noise'].includes(mode)?{amount:num(a.amount??1,0,512,'高差',false)}:{}}
  }
  case 'plants':{
   const a=object(raw,['kind','mode','seed','density','spacing','stroke','trunk','leaves','grass','height','crown',...site],'植被')
   const mode=choice(a.mode,['tree','shrub','grass','erase','reseed'],'植被模式')
   const trunk=state(a.trunk??'minecraft:oak_log[axis=y]')
   const leaves=state(a.leaves??'minecraft:oak_leaves[persistent=true]')
   if(trunk.registered&&(trunk.support!==true||trunk.gravity||trunk.attached))throw Error('树干需要已核实支撑的稳定方块')
   if(leaves.gravity||leaves.attached||leaves.fluid||leaves.air||leaves.state.includes('persistent=false'))
    throw Error('树冠需要不会衰减、掉落或依附的方块')
   const grass=materials(a.grass??[{state:'minecraft:grass',weight:1}])
   if(grass.some(s=>resolve(s.state).registered&&(!resolve(s.state).vegetation||!resolve(s.state).replaceable||resolve(s.state).fluid||s.state.includes('half='))))
    throw Error('地被需使用可替换的单格陆生植物')
   return {kind,mode,seed:seed(a),density:num(a.density??.15,0,1,'密度',false),spacing:num(a.spacing??(mode==='grass'?1:5),1,128,'间距'),
    trunk:trunk.state,leaves:leaves.state,grass,height:range(a.height??[4,6],2,48,'树高'),crown:num(a.crown??2,1,6,'树冠半径'),
    ...mask(a),...filter(a)}
  }
  default:throw Error('未知自然环境工具')
 }
}
