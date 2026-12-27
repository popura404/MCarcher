import {canonicalState} from '../../engine/states.ts'
import {validateBiomes} from '../catalog-data'
import type {Conditions,ExtensionParams,Interval,RulePoint} from './recipe-types'
import {items,numberIn,object,registry,type Algorithm} from './spec-helpers'

type ConditionAlgorithm=Algorithm&{test:(point:Readonly<RulePoint>,params:ExtensionParams)=>boolean}
const conditions=registry<ConditionAlgorithm>('地层条件')
export const registerCondition=conditions.register
export const conditionDefinitions=conditions.definitions

const limits={
 elevation:[-4096,4096],slope:[0,90],aspect:[0,360],depth:[0,8192],
 distance:[0,1e7],weight:[0,1]
} as const
const numeric=Object.keys(limits) as (keyof typeof limits)[]
function interval(value:unknown,name:string,low:number,high:number):Interval{
 const [a,b]=items(value,name,2,2).map(v=>numberIn(v,low,high,name,false))
 if(name!=='aspect'&&b<a)throw Error(name+' 范围次序无效')
 return [a,b]
}
export function parseConditions(raw:unknown):Conditions{
 const a=object(raw,[...numeric,'biome','original','zone','noise','extensions'],'地层分布条件')
 const out:Conditions={}
 for(const name of numeric)if(a[name]!==undefined)
  out[name]=interval(a[name],name,limits[name][0],limits[name][1])
 if(a.biome!==undefined){
  const ids=items(a.biome,'群系')
  validateBiomes(ids)
  out.biome=[...ids]
 }
 if(a.original!==undefined)out.original=items(a.original,'原方块').map(s=>canonicalState(s as string))
 if(a.zone!==undefined)out.zone=items(a.zone,'分区').map(n=>numberIn(n,0,65535,'分区编号'))
 if(a.noise!==undefined){
  const n=object(a.noise,['scale','range'],'噪声')
  out.noise={scale:numberIn(n.scale,1,65536,'噪声尺度',false),range:interval(n.range,'噪声范围',0,1)}
 }
 if(a.extensions!==undefined)out.extensions=items(a.extensions,'自定义条件',16).map(conditions.read)
 return out
}

/** Every draw is addressed by absolute position and stable layer/rule ID.
 * Neither the order in which tiles are visited nor the number of weights
 * consumed by another layer can perturb a sample. */
export function unit(seed:number,id:string,x:number,y:number,z:number){
 let h=seed^0x811c9dc5
 for(let i=0;i<id.length;i++)h=Math.imul(h^id.charCodeAt(i),0x01000193)
 h=Math.imul(h^x,0x9e3779b1)
 h=Math.imul(h^y,0x85ebca6b)
 h=Math.imul(h^z,0xc2b2ae35)
 h=Math.imul(h^(h>>>16),0x7feb352d)
 h=Math.imul(h^(h>>>15),0x846ca68b)
 return ((h^(h>>>16))>>>0)/4294967296
}
export function noise(seed:number,id:string,x:number,z:number,scale:number){
 const X=Math.floor(x/scale),Z=Math.floor(z/scale)
 const smooth=(v:number)=>v*v*(3-2*v)
 const u=smooth(x/scale-X),v=smooth(z/scale-Z)
 const row=(k:number)=>unit(seed,id,X,0,k)*(1-u)+unit(seed,id,X+1,0,k)*u
 return row(Z)*(1-v)+row(Z+1)*v
}

export function matches(when:Conditions,p:RulePoint,seed:number,id:string,transition=0,blend=1):boolean{
 let weight=blend
 for(const name of numeric){
  const range=when[name]
  if(!range)continue
  const value=p[name]
  if(value===undefined||!Number.isFinite(value))return false
  const [a,b]=range
  let distance=Math.max(a-value,value-b,0)
  if(name==='aspect'){
   if(a>b)distance=value>=a||value<=b?0:Math.min(a-value,value-b)
   else distance=Math.min(distance,360+value-b,360+a-value)
  }
  if(distance>0){
   if(distance>=transition)return false
   weight*=1-distance/transition
  }
 }
 if(when.zone&&(p.zone===undefined||!when.zone.includes(p.zone)))return false
 if(when.biome&&(!p.biome||!when.biome.includes(p.biome)))return false
 if(when.original&&(!p.original||!when.original.includes(p.original)&&!when.original.includes(p.original.split('[',1)[0])))return false
 if(when.noise){
  const {scale,range:[a,b]}=when.noise,n=noise(seed,id,p.x,p.z,scale)
  if(n<a||n>b)return false
 }
 if(when.extensions)for(const ext of when.extensions)
  if(!conditions.resolve(ext.id,ext.version).test(p,ext.params))return false
 return weight>=1||weight>0&&unit(seed,id+'#blend',p.x,p.elevation,p.z)<weight
}
