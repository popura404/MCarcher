import type {BlockInfo} from '../registry'
import {materialResolver,type MaterialResolver} from './properties'
import {bool,items,key,numberIn,object} from './spec-helpers'
import {matches,parseConditions,unit} from './conditions'
import type {LayerRole,LayerRule,MaterialChoice,MaterialMix,Recipe,RecipeLayer,RulePoint,Thickness} from './recipe-types'
export type * from './recipe-types'
export {matches,registerCondition,conditionDefinitions,parseConditions} from './conditions'
export {extractRecipe} from './sample-layers'

export const layerRoles:LayerRole[]=['cover','surface','soil','rock','deep','bed','water','bank']
export function readRole(raw:unknown){
 if(!layerRoles.includes(raw as LayerRole))throw Error('无效的地层用途 '+String(raw).slice(0,64))
 return raw as LayerRole
}
function readMix(raw:unknown,resolve:MaterialResolver,strict:boolean,dependencies:Set<string>):MaterialMix{
 let sum=0
 const result=items(raw,'材料组',256).map(entry=>{
  const a=object(entry,['state','weight'],'材料')
  const m=resolve(a.state as string)
  if(strict){
   if(!m.registered)throw Error('缺失方块目录依赖 '+m.id)
   if(m.blockEntity)throw Error('不能绘制方块实体 '+m.id)
   if(!m.paintable)throw Error('不能绘制 '+m.state)
  }
  const weight=numberIn(a.weight,0,1e9,'材料权重',false)
  sum+=weight
  dependencies.add(m.id)
  return {state:m.state,weight}
 })
 if(!sum)throw Error('材料组的权重不能全为零')
 return result
}
export function validateMix(mix:MaterialMix,blocks?:BlockInfo[]):MaterialMix{
 return readMix(mix,materialResolver(blocks),true,new Set())
}
export function pickMaterial(mix:MaterialMix,seed:number,id:string,x:number,y:number,z:number):string{
 if(mix.length===1&&mix[0].weight>0)return mix[0].state
 let total=0
 for(const {weight} of mix)total+=weight
 if(!(total>0&&Number.isFinite(total)))throw Error('材料组的权重必须为有限正数')
 let n=unit(seed,id,x,y,z)*total,last=''
 for(const {state,weight} of mix)if(weight>0){
  if(n<weight)return state
  n-=weight
  last=state
 }
 return last
}
function thickness(v:unknown):Thickness{
 if(v==='base')return v
 if(typeof v==='number')return numberIn(v,1,8192,'层厚')
 if(Array.isArray(v)){
  const [lo,hi]=items(v,'厚度区间',2,2).map(x=>numberIn(x,1,8192,'层厚'))
  if(lo>hi)throw Error('地层厚度区间次序错误')
  return [lo,hi]
 }
 return {toY:numberIn(object(v,['toY'],'地层厚度').toY,-4096,4096,'指定下界')}
}
function resolveGroups(groups:Record<string,MaterialChoice>){
 const normalized=new Map<string,MaterialMix>()
 const expanding=new Set<string>()
 function resolve(value:MaterialChoice):MaterialMix{
  if(Array.isArray(value))return value
  const {ref}=value,existing=normalized.get(ref)
  if(existing)return existing
  if(!Object.hasOwn(groups,ref))throw Error('缺少引用的材料组 '+ref)
  if(expanding.has(ref))throw Error('材料组循环引用 '+ref)
  expanding.add(ref)
  const result=resolve(groups[ref])
  expanding.delete(ref)
  normalized.set(ref,result)
  return result
 }
 for(const key of Object.keys(groups))resolve({ref:key})
 return resolve
}

/** Shape and default states are normalized without substituting for missing
 * dependencies. A project keeps those IDs even when reopened without mods. */
export function parseRecipe(value:unknown,blocks?:BlockInfo[]):Recipe{
 if(typeof value==='string'){
  if(value.length>2*1024*1024)throw Error('地层配方超过 2 MiB')
  value=JSON.parse(value)
 }
 const a=object(value,['format','id','revision','name','seed','dependencies','groups','layers','fallback'],'地层配方')
 if(a.format!=='mc-terrain-recipe-1')throw Error('不支持的地层配方版本')
 if(typeof a.name!=='string'||!a.name.trim()||a.name.length>128)throw Error('地层配方名称无效')
 const recipe:Recipe={format:a.format,id:key(a.id,'配方编号'),name:a.name,
  revision:numberIn(a.revision,1,2147483647,'配方修订'),seed:numberIn(a.seed,0,4294967295,'配方种子'),layers:[]}
 if(a.dependencies!==undefined)for(const id of items(a.dependencies,'配方依赖',8192,0)){
  if(typeof id!=='string'||id.length>4096||!/^[a-z0-9_.-]+:[a-z0-9_./-]+$/.test(id))throw Error('配方依赖 ID 无效')
 }
 const dependencies=new Set<string>(),resolve=materialResolver(blocks)
 const groups:Record<string,MaterialChoice>={}
 const ids=new Set<string>()
 let total=0
 function token(raw:unknown){
  const id=key(raw,'图层或规则编号')
  if(ids.has(id))throw Error('地层中重复的编号 '+id)
  if(ids.size>=2048)throw Error('地层和分布规则过多')
  ids.add(id)
  return id
 }
 function choice(raw:unknown):MaterialChoice{
  if(Array.isArray(raw)){
   if((total+=raw.length)>16384)throw Error('配方的加权状态总数超过上限')
   return readMix(raw,resolve,false,dependencies)
  }
  return {ref:key(object(raw,['ref'],'材料组引用').ref,'材料组编号')}
 }
 if(a.groups!==undefined){
  const keys=Object.keys(a.groups??{})
  if(keys.length>256)throw Error('材料组不能超过 256 个')
  const source=object(a.groups,keys,'材料组')
  for(const k of keys)groups[key(k,'材料组编号')]=choice(source[k])
  recipe.groups=groups
 }
 const unroll=resolveGroups(groups)
 function referenced(raw:unknown){
  const result=choice(raw)
  unroll(result)
  return result
 }
 function rule(raw:unknown):LayerRule{
  const r=object(raw,['id','priority','when','material','transition','blend','enabled'],'地层规则')
  const out:LayerRule={id:token(r.id),priority:numberIn(r.priority,-1e6,1e6,'规则优先级'),
   when:parseConditions(r.when),material:referenced(r.material)}
  if(r.transition!==undefined)out.transition=numberIn(r.transition,0,65536,'过渡宽度',false)
  if(r.blend!==undefined)out.blend=numberIn(r.blend,0,1,'规则混合权重',false)
  if(r.enabled!==undefined)out.enabled=bool(r.enabled,'启用规则')
  return out
 }
 for(const raw of items(a.layers,'地层',128)){
  const l=object(raw,['id','role','material','thickness','enabled','when','rules'],'地层')
  const layer:RecipeLayer={id:token(l.id),role:readRole(l.role),material:referenced(l.material),thickness:thickness(l.thickness)}
  if(l.enabled!==undefined)layer.enabled=bool(l.enabled,'启用图层')
  if(l.when!==undefined)layer.when=parseConditions(l.when)
  if(l.rules!==undefined)layer.rules=items(l.rules,'分布规则',256,0).map(rule)
  recipe.layers.push(layer)
 }
 if(a.fallback!==undefined)recipe.fallback=referenced(a.fallback)
 recipe.dependencies=[...dependencies].sort()
 if(dependencies.size>8192)throw Error('配方的方块依赖超过上限')
 return recipe
}
export function exportRecipe(recipe:Recipe,blocks?:BlockInfo[]):string{
 return JSON.stringify(parseRecipe(recipe,blocks),null,2)
}
export function copyRecipe(recipe:Recipe,id:string,name=recipe.name+' · 副本',blocks?:BlockInfo[]):Recipe{
 return parseRecipe({...recipe,id,name,revision:1},blocks)
}
export function reviseRecipe(recipe:Recipe,patch:Partial<Pick<Recipe,'name'|'seed'|'groups'|'layers'|'fallback'>>,blocks?:BlockInfo[]):Recipe{
 object(patch,['name','seed','groups','layers','fallback'],'配方修改')
 return parseRecipe({...recipe,...patch,revision:recipe.revision+1},blocks)
}

/** Explicit remapping, including rule overrides and shared material groups.
 * No automatic fallback is made if the requested replacement is unavailable. */
export function mapRecipe(recipe:Recipe,mapping:Record<string,string>,blocks?:BlockInfo[]):Recipe{
 const result=parseRecipe(recipe,blocks),resolve=materialResolver(blocks)
 function replace(value:MaterialChoice|undefined){
  if(!Array.isArray(value))return
  for(const item of value){
   const id=item.state.split('[',1)[0]
   const target=Object.hasOwn(mapping,item.state)?mapping[item.state]:Object.hasOwn(mapping,id)?mapping[id]:undefined
   if(target===undefined)continue
   const next=resolve(target)
   if(!next.registered||!next.paintable||next.blockEntity)throw Error('替换的材料不可绘制 '+target)
   item.state=next.state
  }
 }
 for(const g of Object.values(result.groups??{}))replace(g)
 for(const layer of result.layers){
  replace(layer.material)
  layer.rules?.forEach(r=>replace(r.material))
 }
 replace(result.fallback)
 return reviseRecipe(result,{},blocks)
}
export type Stratum={id:string,role:LayerRole,lo:number,hi:number,material:MaterialMix}
function bottom(thickness:Thickness,hi:number,base:number,seed:number,id:string,p:RulePoint){
 if(thickness==='base')return base
 if(typeof thickness==='object'&&!Array.isArray(thickness))return Math.max(base,thickness.toY)
 const n=typeof thickness==='number'?thickness:thickness[0]+
  Math.floor(unit(seed,id+'#depth',p.x,p.elevation,p.z)*(thickness[1]-thickness[0]+1))
 return Math.max(base,hi-n+1)
}
/** Compile table lookups and stable priority order once per edit. Each
 * handed-out interval includes both endpoints. Cover grows above ground,
 * water fills the specified wet cells; soil follows the author's order. */
export function compileRecipe(input:Recipe,blocks?:BlockInfo[]){
 const recipe=parseRecipe(input,blocks)
 const {seed}=recipe,unroll=resolveGroups(recipe.groups??{})
 const table=recipe.layers.filter(l=>l.enabled!==false).map(l=>({...l,material:unroll(l.material),
  rules:(l.rules??[]).filter(r=>r.enabled!==false).map(r=>({...r,material:unroll(r.material)})).sort((a,b)=>b.priority-a.priority)}))
 function layers(p:RulePoint,baseY:number):Stratum[]{
  const runs:Stratum[]=[]
  let hi=p.elevation,coverY=p.elevation+1,waterY=p.elevation+p.depth
  for(const layer of table){
   const {role}=layer
   if(layer.when&&!matches(layer.when,p,seed,layer.id))continue
   if(role==='water'&&waterY<=p.elevation||role==='bed'&&p.depth===0)continue
   if(role!=='cover'&&role!=='water'&&hi<baseY)continue
   const rule=layer.rules.find(r=>matches(r.when,p,seed,r.id,r.transition,r.blend))
   const {id,material}=rule??layer
   if(role==='cover'){
    const t=layer.thickness
    if(p.depth>0)continue
    const end=t==='base'?coverY:typeof t==='object'&&!Array.isArray(t)?t.toY:
     coverY-bottom(t,0,-8192,seed,layer.id,p)
    if(end>=coverY)runs.push({lo:coverY,hi:end,id,role,material})
    coverY=Math.max(coverY,end+1)
   }else if(role==='water'){
    const lo=bottom(layer.thickness,waterY,p.elevation+1,seed,layer.id,p)
    if(lo<=waterY){runs.push({lo,hi:waterY,id,role,material});waterY=lo-1}
   }else{
    const lo=bottom(layer.thickness,hi,baseY,seed,layer.id,p)
    if(lo<=hi){runs.push({lo,hi,id,role,material});hi=lo-1}
   }
  }
  if(hi>=baseY&&recipe.fallback)runs.push({lo:baseY,hi,id:'fallback',role:'deep',material:unroll(recipe.fallback)})
  return runs
 }
 return {recipe,layers}
}

/** A data preset, deliberately separate from the generation algorithm. */
export function defaultRecipe():Recipe{
 const one=(state:string):MaterialMix=>[{state,weight:1}]
 return parseRecipe({format:'mc-terrain-recipe-1',id:'weathered-ridge',revision:1,seed:1997,name:'风化岩坡与缓岸',
  groups:{
   scree:[{state:'minecraft:granite',weight:2},{state:'minecraft:andesite',weight:3}],
   shore:[{state:'minecraft:gravel',weight:2},{state:'minecraft:clay',weight:1}]
  },
  layers:[
   {id:'river-water',role:'water',thickness:'base',material:one('minecraft:water[level=0]')},
   {id:'river-bed',role:'bed',thickness:1,material:{ref:'shore'}},
   {id:'bank',role:'bank',thickness:2,when:{distance:[1,6],slope:[0,24]},material:{ref:'shore'}},
   {id:'surface',role:'surface',thickness:1,when:{depth:[0,0]},material:one('minecraft:grass_block'),
    rules:[{id:'outcrop',priority:10,when:{slope:[35,90]},material:{ref:'scree'}}]},
   {id:'soil',role:'soil',thickness:[2,4],when:{slope:[0,34.999999]},material:[
    {state:'minecraft:rooted_dirt',weight:1},{state:'minecraft:dirt',weight:3}]},
   {id:'rock',role:'rock',thickness:5,material:one('minecraft:stone')},
   {id:'deep',role:'deep',thickness:'base',material:one('minecraft:deepslate')}
  ]})
}
