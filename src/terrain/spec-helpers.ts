import type {ExtensionParams,ExtensionRef} from './recipe-types'

/** An extension is trusted code registered by a developer in the application,
 * never a script loaded from a recipe or MCP request. */
export interface Algorithm {
 id:string
 version:number
 label:string
 fields:Record<string,{type:'integer'|'number',min:number,max:number}|{type:'boolean'}|{type:'enum',values:string[]}>
}
export function object(raw:unknown,allowed:readonly string[],label:string):Record<string,unknown>{
 if(!raw||typeof raw!=='object'||Array.isArray(raw)||
    Object.getPrototypeOf(raw)!==Object.prototype&&Object.getPrototypeOf(raw)!==null)
  throw Error(label+' 需要普通对象')
 for(const key of Object.keys(raw)){
  if(!allowed.includes(key))throw Error(label+' 含未知参数 '+key.slice(0,100))
 }
 return raw as Record<string,unknown>
}
export function numberIn(v:unknown,low:number,high:number,name:string,integer=true):number{
 if(typeof v!=='number'||!Number.isFinite(v)||integer&&!Number.isSafeInteger(v)||v<low||v>high)
  throw Error(name+' 需要 '+low+' 至 '+high+' 的'+(integer?'整数':'数值'))
 return v
}
export function bool(v:unknown,label:string):boolean{
 if(typeof v!=='boolean')throw Error(label+' 需要布尔值')
 return v
}
export function key(v:unknown,label='编号'):string{
 if(typeof v!=='string'||!/^[a-z0-9_.:-]{1,96}$/i.test(v)||['constructor','prototype','__proto__'].includes(v))
  throw Error(label+' 无效')
 return v
}
export function items(input:unknown,name:string,limit=256,min=1):unknown[]{
 if(!Array.isArray(input)||input.length<min||input.length>limit)throw Error(name+' 需要 '+min+' 至 '+limit+' 项')
 return input
}
export function registry<T extends Algorithm>(label:string){
 const map=new Map<string,T>()
 function resolve(id:string,version:number){
  const algorithm=map.get(key(id)+'@'+numberIn(version,1,1e6,'版本'))
  if(!algorithm)throw Error('不支持的'+label+'或版本 '+id+' v'+version)
  return algorithm
 }
 function register(input:T){
  const tag=key(input.id)+'@'+numberIn(input.version,1,1e6,'版本')
  if(map.has(tag))throw Error('重复注册'+label+' '+tag)
  const fields=Object.keys(input.fields)
  if(fields.length>64)throw Error(label+'参数过多')
  fields.forEach(k=>key(k,'参数名'))
  map.set(tag,input)
  return ()=>{if(map.get(tag)===input)map.delete(tag)}
 }
 function read(raw:unknown):ExtensionRef{
  const a=object(raw,['id','version','params'],label)
  const algorithm=resolve(key(a.id),numberIn(a.version,1,1e6,'版本'))
  const input=object(a.params,Object.keys(algorithm.fields),label+'参数')
  const params:ExtensionParams={}
  for(const [name,field] of Object.entries(algorithm.fields)){
   const value=input[name]
   if(field.type==='enum'){
    if(typeof value!=='string'||!field.values.includes(value))throw Error(label+'的 '+name+' 无效')
    params[name]=value
   }else if(field.type==='boolean')params[name]=bool(value,name)
   else params[name]=numberIn(value,field.min,field.max,name,field.type==='integer')
  }
  return {id:algorithm.id,version:algorithm.version,params}
 }
 function definitions():Algorithm[]{
  return [...map.values()].map(({id,version,label,fields})=>({id,version,label,fields:structuredClone(fields)}))
 }
 return {resolve,register,read,definitions}
}
