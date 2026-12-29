import {floorLayout} from '../engine/buildings.ts'
import {type Building} from './model'
import {changeFloor} from './architecture'
import {btn,field,select,section,pair,number,check} from './ui'

export function floorPanel(o:Building,i:number){
 const plan=floorLayout(o,i)
 const levels=Array.from({length:o.floors},(_,j)=>[j,(j+1)+' 层 · Y '+(o.y+j*5)+(Object.keys(o.floorPlans?.[j]??{}).length?' · 已调整':'')])
 const movable=plan.split&&plan.kind!=='none'
 const info=plan.kind==='none'?'进深不足 13 格，此层不设隔墙。':plan.kind==='single'?'可调单隔墙。':'可调办公室隔墙、内门和侧门。'
 const controls=movable?field('隔墙偏移',number('level.partitionOffset',plan.partitionOffset,...plan.partitionRange))+
  field('内门偏移',number('level.doorOffset',plan.doorOffset,...plan.doorRange)):''
 const action=(key:string,icon:string,s:string)=>btn(key,icon,s,'','wide bordered')
 const selector=field('楼层',select('levelIndex',i,Object.fromEntries(levels)))
 if(i===0&&o.assembly?.recipe==='shop-house')return section('分层微调',selector+
  '<p>首层为四间商铺，保留独立入口。请选择上层调整隔断或陈设。</p>'+action('endLevel','Check','结束微调'))
 return section('分层微调',selector+
  (plan.kind==='none'?'':field('本层隔断',check('level.split',plan.split)))+
  field('本层陈设',check('level.furnished',plan.furnished))+controls+
  '<p>'+info+'正值向建筑右侧或正门方向移动，遇到楼梯和通道时自动限制。</p>'+
  pair(action('resetLevel','Undo2','恢复默认'),action('endLevel','Check','结束微调')))
}
export function adjustFloor<T extends Building>(o:T,i:number,field?:string,value?:boolean|number):T{
 return changeFloor(o,i,field?{...o.floorPlans?.[i],[field]:value}:{})
}
