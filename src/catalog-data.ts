import {canonicalState} from '../engine/states.ts'
import type {CatalogData} from './model'
import type {BlockInfo} from './registry'
const validId=(k:unknown):k is string=>typeof k==='string'&&k.length<=4096&&/^[a-z0-9_.-]+:[a-z0-9_./-]+$/.test(k)
const record=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v)
const label=(s:unknown):s is string=>typeof s==='string'&&s.length<=4096&&!s.includes('\u0000')
export function validateBiomes(ids:unknown):asserts ids is string[]{
 if(!Array.isArray(ids)||!ids.length||ids.length>65536||new Set(ids).size!==ids.length||
    ids.some(id=>!validId(id)||id.length>2048||id.split(/[:/]/).some(part=>!part||part==='.'||part==='..')))
  throw Error('目录中的群系 ID 无效、重复或超过 65536 项')
}
const physicsFields=['support','replaceable','walkThrough','gravity','fluid','attached','blockEntity','paintable'] as const
function validatePhysics(block:BlockInfo,keys:string[]){
 if(block.physics===undefined)return
 if(!record(block.physics))throw Error('方块状态性质表无效 '+block.id)
 for(const [state,fields] of Object.entries(block.physics)){
  const [id,props]=canonicalState(state).split('[')
  const pairs=props?props.slice(0,-1).split(','):[]
  if(id!==block.id||canonicalState(state)!==state||pairs.length!==keys.length||pairs.some(pair=>{
   const [name,value]=pair.split('=')
   return !Object.hasOwn(block.properties,name)||!block.properties[name].includes(value)
  }))throw Error('性质必须对应目录中的完整方块状态 '+state.slice(0,128))
  if(!record(fields)||Object.keys(fields).length!==physicsFields.length||physicsFields.some(k=>typeof fields[k]!=='boolean'))
   throw Error('方块状态的性质字段无效 '+block.id)
 }
}
export function indexBlocks(list:BlockInfo[]){
 const result=new Map<string,BlockInfo>()
 for(const x of list){
  if(!x||!validId(x.id)||typeof x.blockEntity!=='boolean'||!record(x.properties)||x.name!==undefined&&!label(x.name))throw Error('目录中的方块定义无效')
  if(result.has(x.id))throw Error('目录包含重复方块 '+x.id)
  const [id,fields]=canonicalState(x.defaultState).split('[')
  const keys=Object.keys(x.properties)
  const pairs=fields?fields.slice(0,-1).split(','):[]
  if(id!==x.id||pairs.length!==keys.length)throw Error('目录中的默认状态不完整 '+x.id)
  for(const entry of pairs){
   const [key,value]=entry.split('=')
   const values=x.properties[key]
   if(!Object.hasOwn(x.properties,key)||!Array.isArray(values)||!values.includes(value)||values.some(v=>!label(v)||!/^[a-z0-9_:./+-]+$/.test(v)))throw Error('无效的方块属性 '+x.id)
  }
  validatePhysics(x,keys)
  result.set(x.id,x)
 }
 return result
}
export function validateCatalogData(c:CatalogData){
 if(!c||!Array.isArray(c.blocks)||!record(c.names))throw Error('工程内的方块目录不完整')
 indexBlocks(c.blocks)
 if(c.biomes!==undefined)validateBiomes(c.biomes)
 if(c.sources!==undefined&&(!Array.isArray(c.sources)||c.sources.length>64||c.sources.some(s=>!label(s)||s.length>=1024||!s)))throw Error('工程的模组资源来源无效，最多能关联 64 项。可直接选择模组目录。')
 if(c.aliases!==undefined&&(!Array.isArray(c.aliases)||c.aliases.some(k=>!validId(k))))throw Error('工程方块别名无效')
 for(const names of [c.names,c.hints]){
  if(names!==undefined&&(!record(names)||Object.entries(names).some(([k,v])=>!validId(k)||!label(v))))throw Error('工程方块名称或状态无效')
 }
 if(c.terms!==undefined&&(!record(c.terms)||Object.entries(c.terms).some(([k,a])=>!validId(k)||!Array.isArray(a)||!a.every(label))))throw Error('工程方块搜索词无效')
}
