import {unit} from '../terrain/conditions'
import type {CityScore} from './types'

/** Keep the displayed reason in exactly the order used by the selector. */
function criteria(a:CityScore,b:CityScore):[number,string][]{
 const works=(s:CityScore)=>s.bridge+2*s.tunnel+s.piers
 return [
  [Number(b.ready)-Number(a.ready),'必要条件'],
  [a.missing-b.missing,'少建栋数'],
  [a.walkDetour-b.walkDetour,'步行绕行'],
  [a.earthwork-b.earthwork,'挖填量'],
  [works(a)-works(b),'桥隧代价'],
  [a.greenLoss-b.greenLoss,'绿地占用']
 ]
}
export function compareCity(a:CityScore,b:CityScore,seed:number){
 return criteria(a,b).find(([d])=>d)?.[0]||
  unit(seed,'alignment',a.variant,0,0)-unit(seed,'alignment',b.variant,0,0)||a.variant-b.variant
}

export function choiceNotes(scores:CityScore[]){
 const winner=scores.find(s=>s.selected&&s.ready)
 return scores.map(s=>{
  if(!s.ready)return '未通过必要条件检查'
  if(!winner)return '待复核'
  if(s===winner)return scores.length===1?'沿用已选路线复核':'通过必要条件检查，按分项顺序选用'
  const reason=criteria(s,winner).find(([d])=>d)
  if(!reason)return '各项相同，由种子和路线编号决定'
  const [value,label]=reason
  const units=label==='少建栋数'?' 栋':label==='桥隧代价'?'':' 格'
  return '比第 '+(winner.variant+1)+' 组的'+label+'多 '+value.toLocaleString('zh-CN')+units
 })
}
