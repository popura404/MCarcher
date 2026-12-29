import type {Site} from '../urban/intent-site'
import {normalize} from '../urban/intent-words'
import {districtSpec} from '../urban/spec'
import {palettes,pavingNames} from './spec'

export function wantsStreet(site:Site){
 return !!site.spec.street||/街道绿化|沿街绿化|只换人行道|人行道(?:的)?铺砖/.test(site.prompt)
}
export function streetIntent(site:Site){
 const {project,spec:s,prompt}=site,text=normalize(prompt)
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
