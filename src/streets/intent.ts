import type {Site} from '../urban/intent-site'
import {normalize} from '../urban/intent-words'
import {districtSpec} from '../urban/spec'
import {landscapeNames,palettes,pavingNames,streetscapes} from './spec'
import {isWaterfront} from './waterfront'
import type {LandscapeSpec,PlantOptions,Streetscape} from './types'

function details(text:string,kind?:LandscapeSpec['kind']){
 const options:PlantOptions&{streetscape?:Streetscape,railing?:boolean,promenade?:boolean}={}
 const radius=text.match(/(?:树冠|冠幅)半径(?:为|上限)?(\d+)格/)
 const h=/树高(?:为)?(\d+)(?:格?[～~至到-](\d+))?格/
 const height=text.match(h),cap=text.match(/(?:树冠|绿地)覆盖率?(?:为|上限|不超过)?(\d+)%/)
 if(radius)options.crownRadius=Number(radius[1])
 if(height)options.heightRange=[Number(height[1]),Number(height[2]??height[1])]
 if(cap)options.coveragePercent=Number(cap[1])
 if(/避窗|避开窗/.test(text))options.avoidWindows=!/不避窗|取消避窗/.test(text)
 if(/逐窗(?:避让|退让)|按实际窗位(?:避让|退让)/.test(text))options.windowSight=options.avoidWindows=true
 if(kind==='waterfront'&&/(?:新建|铺设)(?:连续)?(?:滨水|沿岸|滨河)?(?:连续)?步道/.test(text)){
  if(/不|取消|禁止/.test(text.replace(/不超过|不跨/g,'')))throw Error('请在表单中确认是否新建滨水步道')
  options.promenade=true
 }
 if(/树冠(?:允许|可以|不)?跨(?:过)?(?:步道|人行道)/.test(text))
  options.allowCanopyOverWalk=!text.includes('树冠不跨')
 const street=([['arcade',/柱廊|骑楼/],['shelter',/候车棚/],['railing',/栏杆|护栏/]] as const)
  .filter(([,pattern])=>pattern.test(text))
 if(street.length>1||street.length&&/不要|禁止|拆|取消|不加/.test(text))throw Error('请在表单中选定一种街景设施')
 if(street.length){
  if(!kind)options.streetscape=street[0][0]
  else if(kind==='waterfront'&&street[0][0]==='railing')options.railing=true
  else throw Error('柱廊和候车棚需要普通道路，岸外护栏请选滨水绿化')
 }
 if(/树高|树冠半径|覆盖率/.test(text.replace(h,'').replace(radius?.[0]??'','').replace(cap?.[0]??'','')))
  throw Error('请指定树高与半径的整数格数、树冠覆盖率的百分数')
 const labels=[radius?.[0],height?.[0],cap?.[0],options.streetscape&&streetscapes[options.streetscape],
  options.railing&&'岸外栏杆',options.promenade&&'新建一段连续等高步道',
  options.windowSight?'逐窗退让':options.avoidWindows===undefined?'':options.avoidWindows?'避窗':'仅避建筑',
  options.allowCanopyOverWalk===undefined?'':options.allowCanopyOverWalk?'树冠允许跨步道':'树冠不跨步道']
 return {options,summary:labels.filter(Boolean).map(v=>' · '+v).join(''),other:text.replace(h,'')}
}

function zone(text:string){
 const matches=(['median','park','waterfront'] as const).filter(k=>({
  median:/中央(?:隔离带|绿带|分隔带)/,park:/(?:独立|口袋|街角|城市)公园/,waterfront:/(?:滨水|沿岸|滨河)(?:绿化|栏杆|护栏|(?:连续)?步道)/
 })[k].test(text))
 if(matches.length>1)throw Error('一次只试算一个绿化分区')
 return matches[0]
}
function landscapeIntent(site:Site,text:string,kind:LandscapeSpec['kind']){
 const {project,spec:s}=site
 const extra=details(text,kind)
 if(s.street||s.city||s.estate||s.shaded||s.landscape&&s.landscape.kind!==kind||
  /不要|不能|不许|禁止|保留|挪|移门|拆|砍|只在|只种|改宽|铺砖|\d+[.～~至到-]\d+/.test(extra.other))
  throw Error('请在城市绿化与人行道中核对分区、范围和保留物件')
 const targets=project.objects.filter(o=>!o.hidden&&(kind==='waterfront'?isWaterfront(o):
  o.kind==='road'&&(kind==='median'?o.network?.vehicles:!o.network&&o.sidewalk>=2)))
 const targetId=s.landscape?.targetId??(targets.length===1?targets[0].id:undefined)
 if(!targetId||!s.landscape&&project.landscapes?.some(r=>r.spec.kind===kind&&r.spec.targetId===targetId))
  throw Error('请先在绿化分区选择目标与方案编号')
 const species=Object.entries(palettes).find(([,name])=>text.includes(name))?.[0]
 const density=text.match(/密度(?:为)?(\d+)%?/),spacing=text.match(/株距(?:为)?(\d+)格/)
 const setback=text.match(/(?:退让|退距|后退)(?:为)?(\d+)格/),width=text.match(/(?:净宽|园路宽)(?:为)?(\d+)格/)
 if(!species&&!spacing&&!density&&!setback&&!width&&!zone(text)&&!extra.summary)throw Error('请说明树种、密度、株距或退让距离')
 let i=1
 while(project.landscapes?.some(r=>r.spec.key===kind+'-'+i))i++
 const landscape={kind,targetId,key:kind+'-'+i,...s.landscape,...extra.options,
  ...(species?{palette:species}:{}),...(spacing?{spacing:Number(spacing[1])}:{}),...(density?{density:Number(density[1])}:{}),
  ...(setback?{setback:Number(setback[1])}:{}),...(width?{clearWidth:Number(width[1])}:{})}
 const spec=districtSpec(project,{area:s.area,landscape}),g=spec.landscape!
 return {spec,summary:landscapeNames[kind]+' · '+g.key+' · '+palettes[g.palette]+' · 密度 '+g.density+'% · 退让 '+g.setback+' 格'+extra.summary}
}

export function wantsStreet(site:Site){
 return !!site.spec.street||!!site.spec.landscape||!!zone(site.prompt)||/街道绿化|沿街绿化|只换人行道|人行道(?:的)?铺砖|候车棚|骑楼柱廊|树冠半径/.test(site.prompt)
}
export function streetIntent(site:Site){
 const {project,spec:s,prompt}=site,text=normalize(prompt)
 const kind=zone(text)??s.landscape?.kind
 if(kind)return landscapeIntent(site,text,kind)
 const extra=details(text)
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
 const plant=!!(species||density||spacing||extra.summary||/种树|重种|稀疏|茂盛/.test(text))
 const protect=/不(?:能|要|许)?砍|不动树|保留.*树/.test(text)
 if(!paint&&!plant||protect&&(!paint||plant)||/\d+[.～~至到-]\d+/.test(extra.other))throw Error('请指定树种、密度、株距或要更换的人行道材料')
 const street={...s.street,...extra.options,roadId,pavingOnly:paint&&!plant,
  paving:paint?paving??s.street?.paving??'stone_bricks':undefined,
  ...(species?{palette:species}:{}),...(spacing?{spacing:Number(spacing[1])}:{}),
  ...(density?{density:Number(density[1])}:/稀疏/.test(text)?{density:30}:/茂盛/.test(text)?{density:90}:{})}
 const spec=districtSpec(project,{area:s.area,street}),g=spec.street!
 const material=g.paving?pavingNames[g.paving as keyof typeof pavingNames]:'原铺装'
 return {spec,summary:g.pavingOnly?'仅将人行道主铺面更换为'+material+'，保留所有树木和设施':
  '街道绿化 · '+palettes[g.palette]+' · 密度 '+g.density+'% · '+material+extra.summary}
}
