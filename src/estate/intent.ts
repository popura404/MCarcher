import {bounds} from '../model'
import type {Site} from '../urban/intent-site'
import {normalize} from '../urban/intent-words'
import {districtRevision,districtSpec} from '../urban/spec'
import {suggestBoundary} from './spec'

const sides={东:'east',西:'west',南:'south',北:'north'} as const
const sideName=(s:string)=>Object.keys(sides).find(k=>sides[k as keyof typeof sides]===s)
const number=(text:string,pattern:RegExp,fallback:number)=>{
 const values=[...text.matchAll(pattern)].map(m=>Number(m[1]))
 if(new Set(values).size>1)throw Error('小区有多个不同数值，请指定统一的栋数、楼高和台基高度')
 return values[0]??fallback
}

export function wantsEstate(site:Site){
 return !!site.spec.estate||!!site.previous?.spec.estate||/小区|共院|家属院/.test(site.prompt)
}

export function estateIntent(site:Site){
 const {project,previous}=site,s=site.spec,base=s.estate,p=previous?.spec.estate
 const text=normalize(site.prompt)
 if(/(?:不要|不建|取消|不设|没有|去掉|无)(?:实体|新建)?(?:院墙|围墙|小区|住宅)|绿篱|开放式/.test(text))
  throw Error('目前仅支持封闭砖墙小区，不能按开放边界或绿篱要求生成')
 if(/(?:商铺|商住|仓库|厂房|店铺|河流|开河|别墅|地库|砍树|树池|换砖|铺砖|门槛|号楼)/.test(text.replace(/(?:不要|不建|不设)(?:商铺|仓库)/g,'')))
  throw Error('当前小区只支持普通住宅、实心台基、砖墙与步道。指定单楼请在建筑属性中调整')
 if(/\d+(?:到|至|[-~—])\d+(?:栋|幢|层|格)|[.-]\d+(?:栋|幢|层|格)/.test(text))
  throw Error('请指定精确整数，住宅栋数为 1–32')
 if(/挪|移动|移到|移门|平移/.test(text)){
  if(!p||!previous)throw Error('请先试算住宅小区或重新勘测已确认小区，再移动院门')
  const match=text.match(/([东南西北]|主|院)门(?:向|往|朝)([东南西北])(?:挪|移动|移|平移)(\d+)格/)
  if(!match||/不要|禁止|别[挪移]/.test(text))throw Error('请明确院门和移动方向，例如「只把主门往东挪 8 格」')
  const gate=p.gates[0],side=sides[match[1] as keyof typeof sides]
  if(side&&side!==gate.side||p.gates.length>1&&match[1]!=='主')throw Error('院门不明确，请在局部重算中选择门位')
  const axis=gate.side==='north'||gate.side==='south'?'东西':'南北'
  if(!axis.includes(match[2]))throw Error('此门只能沿院墙向'+axis+'方向移动')
  const offset=gate.offset+(axis[0]===match[2]?1:-1)*Number(match[3])
  const {edit}=districtRevision(project,previous,{estate:{gateKey:gate.key,gateOffset:offset}})
  return {edit,summary:'保留所有楼位，主门偏移 '+gate.offset+' → '+offset+' 格，重验全院通路'}
 }
 if(previous?.spec.revisit||s.revisit)throw Error('已确认小区只支持原位移门，请保留楼位或另选空地新建')
 if(s.city||s.shaded)throw Error('住宅小区请选无水系平地并关闭沿街商住模式')
 const count=number(text,/(\d+)(?:栋|幢)/g,base?s.counts.residential:6)
 const floors=number(text,/(\d+)层/g,base?.building.floors??6)
 const plinthHeight=number(text,/(?:地基|台基)(?:高|抬高|高度|为)?(\d+)格/g,base?.building.plinthHeight??2)
 const directions=[...text.matchAll(/([东南西北])(?:侧|面|边)?(?:开|开个|设置)?(?:主|院)?门/g)].map(m=>m[1])
 if(new Set(directions).size>1)throw Error('当前仅支持同侧院门，请指定一侧')
 const side=sides[directions[0] as keyof typeof sides]??base?.gates[0].side??'south'
 const roads=site.objects.filter(o=>o.kind==='road'&&!o.network&&o.sidewalk)
 const named=roads.filter(o=>site.prompt.includes(o.id)||o.name&&site.prompt.includes(o.name)&&o.name!=='道路')
 const roadId=base?.gates[0].targetRoadIds[0]??(named.length===1?named[0].id:roads.length===1?roads[0].id:undefined)
 if(!roadId)throw Error('请选定一条已有的普通道路，需带公共人行道')
 const road=roads.find(o=>o.id===roadId)
 const boundary=base?.boundary??suggestBoundary(s.area,side,road&&bounds(road))
 const change=/挤|紧凑/.test(text)?15:/稀疏|宽松|疏一点/.test(text)?-15:0
 const crowding=number(text,/拥挤度(?:为)?(\d+)/g,Math.min(100,Math.max(0,(base?.crowding??45)+change)))
 const gates=base?.gates??[{side,targetRoadIds:[roadId]}]
 if(gates.some(g=>g.side!==side))throw Error('请在表单中确认新的院门方向和公共道路')
 const spec=districtSpec(project,{area:s.area,counts:{residential:count},noBuild:s.noBuild,keepIds:s.keepIds,seed:s.seed,
  estate:{...base,boundary,gates,crowding,building:{...base?.building,floors,plinthHeight},
   layout:/错列/.test(text)?'staggered':base?.layout}})
 return {spec,summary:'普通住宅小区 · '+count+' 栋，每栋 '+floors+' 层，台基 '+plinthHeight+' 格，'+sideName(side)+'侧开门，拥挤度 '+crowding}
}
