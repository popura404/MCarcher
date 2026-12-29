import type {Site} from '../urban/intent-site'
import {normalize} from '../urban/intent-words'
import {districtSpec} from '../urban/spec'
import {landscapeNames,palettes,pavingNames} from './spec'
import {isWaterfront} from './waterfront'
import type {LandscapeSpec} from './types'

function zone(text:string){
 const matches=(['median','park','waterfront'] as const).filter(k=>({
  median:/中央(?:隔离带|绿带|分隔带)/,park:/(?:独立|口袋|街角|城市)公园/,waterfront:/滨水绿化|沿岸绿化|滨河绿化/
 })[k].test(text))
 if(matches.length>1)throw Error('一次只试算一个绿化分区')
 return matches[0]
}
function landscapeIntent(site:Site,text:string,kind:LandscapeSpec['kind']){
 const {project,spec:s}=site
 if(s.street||s.city||s.estate||s.shaded||s.landscape&&s.landscape.kind!==kind||
  /不要|不能|不许|禁止|保留|挪|移门|拆|砍|只在|只种|改宽|铺砖|\d+[.～~至到-]\d+/.test(text))
  throw Error('请在城市绿化与人行道中核对分区、范围和保留物件')
 const targets=project.objects.filter(o=>!o.hidden&&(kind==='waterfront'?isWaterfront(o):
  o.kind==='road'&&(kind==='median'?o.network?.vehicles:!o.network&&o.sidewalk>=2)))
 const targetId=s.landscape?.targetId??(targets.length===1?targets[0].id:undefined)
 if(!targetId||!s.landscape&&project.landscapes?.some(r=>r.spec.kind===kind&&r.spec.targetId===targetId))
  throw Error('请先在绿化分区选择目标与方案编号')
 const species=Object.entries(palettes).find(([,name])=>text.includes(name))?.[0]
 const density=text.match(/密度(?:为)?(\d+)%?/),spacing=text.match(/株距(?:为)?(\d+)格/)
 const setback=text.match(/(?:退让|退距|后退)(?:为)?(\d+)格/),width=text.match(/(?:净宽|园路宽)(?:为)?(\d+)格/)
 if(!species&&!spacing&&!density&&!setback&&!width&&!zone(text))throw Error('请说明树种、密度、株距或退让距离')
 let i=1
 while(project.landscapes?.some(r=>r.spec.key===kind+'-'+i))i++
 const landscape={kind,targetId,key:kind+'-'+i,...s.landscape,
  ...(species?{palette:species}:{}),...(spacing?{spacing:Number(spacing[1])}:{}),...(density?{density:Number(density[1])}:{}),
  ...(setback?{setback:Number(setback[1])}:{}),...(width?{clearWidth:Number(width[1])}:{})}
 const spec=districtSpec(project,{area:s.area,landscape}),g=spec.landscape!
 return {spec,summary:landscapeNames[kind]+' · '+g.key+' · '+palettes[g.palette]+' · 密度 '+g.density+'% · 退让 '+g.setback+' 格'}
}

export function wantsStreet(site:Site){
 return !!site.spec.street||!!site.spec.landscape||!!zone(site.prompt)||/街道绿化|沿街绿化|只换人行道|人行道(?:的)?铺砖/.test(site.prompt)
}
export function streetIntent(site:Site){
 const {project,spec:s,prompt}=site,text=normalize(prompt)
 const kind=zone(text)??s.landscape?.kind
 if(kind)return landscapeIntent(site,text,kind)
 const roads=site.objects.filter(o=>o.kind==='road'&&!o.network&&o.sidewalk)
 const chosen=roads.filter(o=>prompt.includes(o.id)||o.name!=='道路'&&o.name&&prompt.includes(o.name))
 const roadId=s.street?.roadId??(chosen.length===1?chosen[0].id:roads.length===1?roads[0].id:undefined)
 if(!roadId||s.city||s.estate||s.shaded)throw Error('请在城市绿化与人行道中选择一条已有普通道路')
 if(/(?:不要|禁止|不许|不准)(?:更?换|种|重种|绿化)|增加.*栋|拆楼|新建|改宽|砍掉|移门|只在|只种在/.test(text))
  throw Error('请在表单中核对施工范围与需要保留的内容')
 const paving=Object.entries(pavingNames).find(([,name])=>text.includes(name))?.[0]
 const species=Object.entries(palettes).find(([,name])=>text.includes(name))?.[0]
 const density=text.match(/(?:种植)?密度(?:为)?(\d+)%?/),spacing=text.match(/株距(?:为)?(\d+)格/)
 const paint=!!paving||/只换|铺砖|换砖|改铺/.test(text)
 const plant=!!(species||density||spacing||/种树|重种|稀疏|茂盛/.test(text))
 const protect=/不(?:能|要|许)?砍|不动树|保留.*树/.test(text)
 if(!paint&&!plant||protect&&(!paint||plant)||/\d+[.～~至到-]\d+/.test(text))throw Error('请指定树种、密度、株距或要更换的人行道材料')
 const street={...s.street,roadId,pavingOnly:paint&&!plant,
  paving:paint?paving??s.street?.paving??'stone_bricks':undefined,
  ...(species?{palette:species}:{}),...(spacing?{spacing:Number(spacing[1])}:{}),
  ...(density?{density:Number(density[1])}:/稀疏/.test(text)?{density:30}:/茂盛/.test(text)?{density:90}:{})}
 const spec=districtSpec(project,{area:s.area,street}),g=spec.street!
 const material=g.paving?pavingNames[g.paving as keyof typeof pavingNames]:'原铺装'
 return {spec,summary:g.pavingOnly?'仅将人行道主铺面更换为'+material+'，保留所有树木和设施':
  '街道绿化 · '+palettes[g.palette]+' · 密度 '+g.density+'% · '+material}
}
