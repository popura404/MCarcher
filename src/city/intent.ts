import type {PlanOptions} from '../urban/types'
import type {Suggestion} from '../urban/intent-reply'
import type {Site} from '../urban/intent-site'
import type {TerrainGrid} from '../terrain/types'
import type {CityEdit,CitySpec} from './types'
import {citySpec} from './spec'
import {cityKeys,cityPrompt,cityWords,type CityParameters} from './intent-params'
import {existingChannel} from './land-channel'

/** An isolated pond, a hidden layer and a river in the original palette
 * of an eraser stroke are all insufficient evidence of a usable river. */
export function checkWaterway(grid:TerrainGrid,options:PlanOptions={}){
 const {path,missing}=existingChannel(grid,options)
 if(path.length<2)throw Error(missing?'现有河道无法核实，请补读缺失区块或重选完整河段':
  '选区内没有找到贯通的现有河道，请选择含河流的场地，或明确新河的入水和出水边界')
}

function localLocks(site:Site,text:string){
 const ids=new Set<string>()
 for(const part of text.split(/[。,，、;；!?\n]+/)){
  if(!/锁定/.test(part))continue
  for(const o of site.previous?.items??[]){
   if(o.kind==='terrain'&&o.nature){
    const k=o.nature.operation
    if(k==='river'&&/水系|河道|河流|水面/.test(part)||k==='plants'&&/林带|绿化|植被/.test(part)||
       k==='brush'&&/丘陵|山丘|低丘|地形/.test(part)||k==='shore'&&/沙滩|岸带/.test(part)||
       k==='biome'&&/群系/.test(part))ids.add(o.id)
   }else if(o.kind==='building'){
    if(o.style==='warehouse'&&/仓库|厂房/.test(part)||o.style==='residential'&&/住宅/.test(part)||
       o.style==='shop'&&/商铺/.test(part))ids.add(o.id)
   }else if(o.kind==='road'&&/路网|道路/.test(part))ids.add(o.id)
  }
 }
 return [...ids].sort()
}

function report(city:CitySpec,supplied:Set<string>){
 const {river,water}=city
 const defaults:string[]=[]
 const put=(field:keyof CitySpec,value:string)=>{
  if(!supplied.has(field))defaults.push(value)
  return value
 }
 const parts=[put('hills',city.hills?'北侧低丘高 '+city.hills+' 格':'保留现有地势')]
 if(water==='new'){
  const a=river[0],b=river.at(-1)!
  parts.push('新建河道，西侧入水（'+a.x+'，'+a.z+'），东侧出水（'+b.x+'，'+b.z+'）')
  if(!supplied.has('river'))defaults.push('选区内由西北向东南的 '+river.length+' 个控制点')
  const width='河宽 '+city.minWidth+'–'+city.maxWidth+' 格'
  if(!supplied.has('minWidth')||!supplied.has('maxWidth'))defaults.push(width)
  parts.push(width,put('waterY','水位 Y'+city.waterY),put('depth','水深 '+city.depth+' 格'))
 }else parts.push(water==='existing'?'沿用现有河道，保留河床与水源':'不安排水系')
 if(water!=='none'){
  parts.push(put('bank','岸带 '+city.bank+' 格'),put('beach',city.beach?'内弯留沙滩':'不新铺沙滩'))
 }
 parts.push(put('boulevard','滨河大道 '+city.boulevard),put('street','街道 '+city.street),
  put('walk',city.walk?'增设步道':'不增设步道'),put('trees','目标树冠覆盖率 '+city.trees+'%'))
 const biomes=[water==='new'?city.waterBiome:'',water!=='none'?city.bankBiome:'',city.hills?city.hillBiome:''].filter(Boolean)
 parts.push(put('biomes',city.biomes&&biomes.length?'群系 '+biomes.join('、'):'保留原群系'),
  put('required',city.required?'建筑数量必须满足':'允许报告少建'))
 return {description:parts.join('，')+'。',defaults}
}

export function cityIntent(site:Site,text:string,model?:Suggestion){
 const cue=cityPrompt(text),previous=site.previous?.spec.city
 const base=previous??site.spec.city
 if(!cue.active&&!base&&!model?.city)return
 const words=cityWords(text)
 const shift=text.match(/水位(?:提高|抬高|上调|下调|降低|下降|上升)(\d+)格/)
 if(shift){
  if(!base||base.water!=='new'||words.waterY!==undefined)throw Error('请在新建河道方案中指定唯一的目标水位')
  words.waterY=base.waterY+Number(shift[1])*(/下调|降低|下降/.test(shift[0])?-1:1)
 }
 if(previous&&cue.preserve&&!cue.explicit&&!/沿用/.test(text))delete words.water
 const proposed=model?.city??{}
 if(previous&&model?.city&&/[只仅](?:改|把|重算|调整|降低|减少).{0,12}(?:住宅|仓库|商铺)/.test(text)&&!Object.keys(words).length)
  throw Error('仅调整建筑时不能同时修改水系、道路或地貌，请核对模型建议')
 for(const k of cityKeys){
  if(words[k]!==undefined&&proposed[k]!==undefined&&words[k]!==proposed[k])
   throw Error('模型给出的地貌、水系或道路参数与要求不一致，请核对')
 }
 if(cue.beside&&!cue.explicit&&!base&&proposed.water==='new')
  throw Error('沿河建设不能自动改为开挖新河，请明确选择')
 if(proposed.required===false&&words.required!==false&&base?.required!==false)
  throw Error('模型不能自行放宽建筑数量要求，请明确是否允许少建')
 const water=words.water??proposed.water??base?.water??(cue.beside?'existing':'none')
 if(water==='new'&&!cue.outlets&&!previous?.river.length&&!site.supplied?.city?.river?.length)
  throw Error('新建河道缺少起终边界，请明确西侧入水和东侧出水位置，例如从西北流向东南')
 if(water==='existing'&&[words.minWidth,words.maxWidth,words.depth,words.waterY].some(n=>n!==undefined))
  throw Error('保留原河道不能同时改变河宽、深度或水位，请明确允许改变的范围')
 if(water==='none'&&(cue.beside||words.beach||words.waterY!==undefined||words.minWidth!==undefined||words.depth!==undefined))
  throw Error('请先选择沿用现有河道或新建河道，再指定沿河建设要求')
 if(/(?:不设|取消|没有|封闭|未定|待定|缺少)(?:河流|河道)?(?:出口|出水口)/.test(text)&&water==='new')
  throw Error('新建河流需要明确的西侧入水与东侧出水边界')
 const change:CityParameters={...proposed,...words}
 if(water!=='new'&&!previous){
  if(change.hills===undefined&&/山丘|低丘|丘陵/.test(text))change.hills=12
  if(change.trees===undefined&&/种树|种植树|补植|住宅.{0,8}绿化/.test(text))change.trees=22
 }
 const inherited=water===base?.water?base:undefined
 const spec=citySpec(site.project,site.spec.area,{...inherited,...change,water})
 if(spec.minWidth===spec.maxWidth&&/宽窄变化|河宽变化|宽度渐变/.test(text))
  throw Error('宽窄变化的河道需要不同的最窄与最宽值')
 if(!spec.hills&&words.hills!==0&&/低缓山丘|建低丘|做低丘|生成丘陵/.test(text))
  throw Error('要求生成山丘时，丘陵高度应当大于零')
 if(!spec.trees&&words.trees!==0&&/(?:种植|补植|种)树|小巷和绿化|增加绿化/.test(text))
  throw Error('要求新增绿化时，请指定大于零的植被覆盖率')
 const supplied=new Set([...Object.keys(site.supplied?.city??{}),...Object.keys(change)])
 const {description,defaults}=report(spec,supplied)
 const edit:CityEdit={}
 if(previous){
  const locks=localLocks(site,text)
  if(locks.length)edit.lockIds=locks
  if(Object.keys(change).length)edit.params=change
 }
 return {spec,description,defaults,...Object.keys(edit).length?{edit}:{}}
}
export type CityIntent=NonNullable<ReturnType<typeof cityIntent>>
