import {bounds} from '../model'
import {facades} from '../architecture'
import type {Site} from '../urban/intent-site'
import {normalize} from '../urban/intent-words'
import {districtRevision,districtSpec} from '../urban/spec'
import {eraDefaults,eraNames,suggestBoundary,type EstateEra} from './spec'

const sides={东:'east',西:'west',南:'south',北:'north'} as const
const sideName=(s:string)=>Object.keys(sides).find(k=>sides[k as keyof typeof sides]===s)
const number=(text:string,pattern:RegExp,fallback:number)=>{
 const values=[...text.matchAll(pattern)].map(m=>Number(m[1]))
 if(new Set(values).size>1)throw Error('小区有多个不同数值，请指定统一的栋数、楼高和台基高度')
 return values[0]??fallback
}

const periods:Record<EstateEra,RegExp>={
 factory:/厂区家属院|单位院|职工家属院/,nineties:/(?:19)?90年代(?:的)?(?:商住|住宅|小区)/,
 garden:/普通商品房|花园小区/,tower:/新区高层|高层社区|高层小区/,renewal:/旧城更新|老城更新/
}
function choice<T extends string>(text:string,patterns:Record<T,RegExp>){
 const keys=(Object.keys(patterns) as T[]).filter(k=>patterns[k].test(text))
 if(keys.length>1)throw Error('识别到多种互斥风格，请明确要使用的一种')
 return keys[0]
}

export function wantsEstate(site:Site){
 if(site.spec.estate||site.previous?.spec.estate||/小区|共院|家属院/.test(site.prompt))return true
 const prompt=normalize(site.prompt)
 return Object.values(periods).some(r=>r.test(prompt))
}

export function estateIntent(site:Site){
 const {project,previous}=site,s=site.spec,base=s.estate,p=previous?.spec.estate
 const raw=normalize(site.prompt)
 const text=raw.replace(/(?:不要改|不改|保留)(?:小区)?年代|年代(?:不变|不改)/g,'')
 const era=choice(text,periods)
 const style=choice(text,{brick:/砖墙|砖砌围墙/,rail:/栏杆|铁栅/,hedge:/绿篱|树篱/})
 const surface=choice(text,{plain:/平滑石|素面步道/,stone:/石板|石材铺装/,brick:/砖铺|铺砖|地砖|砖步道/})
 const home=text.match(/(\d+)号楼/)
 if(/(?:不要|不建|取消|不设|没有|去掉|无)(?:实体|新建)?(?:院墙|围墙|小区|住宅|绿篱|砖墙|栏杆)|开放式/.test(text))
  throw Error('共院住宅须保留封闭边界，请指定砖墙、栏杆或绿篱')
 const remaining=(era==='nineties'?text.replace(/商住街?/,''):text).replace(/(?:不要|不建|不设)(?:商铺|仓库)/g,'')
 if(era&&raw!==text||(era||style||surface)&&/(?:不要|不选|不建|不用|禁止|别用|取消)/.test(remaining))
  throw Error('请直接指定要使用的年代、围墙或铺装')
 if(/(?:商铺|商住|仓库|厂房|店铺|河流|开河|别墅|地库|砍树|树池|门槛)/.test(remaining))
  throw Error('共院按住宅栋数排布，独立商铺和其他用途请另行规划')
 if(/\d+(?:到|至|[-~—])\d+(?:栋|幢|层|格)|[.-]\d+(?:栋|幢|层|格)/.test(text))
  throw Error('请指定精确整数，住宅栋数为 1–32')
 if(/挪|移动|移到|移门|平移/.test(text)){
  if(era||home||style||surface)throw Error('请分开调整院门与风格')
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
 if(home){
  const facade=choice(text,{classic:/经典立面|原有样式/,frame:/明框|柱网/,ribbon:/带窗/,masonry:/砖砌|拱窗/,loggia:/外廊|花台/})
  if(!previous||!p||!facade||era||style||surface||/不改|不要|禁止|\d+层/.test(text)||text.match(/号楼/g)?.length!==1)
   throw Error('请先试算小区，再单独指定楼号和立面，如「2 号楼改成砖砌拱窗」')
  const {edit}=districtRevision(project,previous,{estate:{home:Number(home[1]),facade}})
  return {edit,summary:'仅调整 '+home[1]+' 号楼为'+facades[facade]+'，保留小区年代与楼位'}
 }
 if(previous&&p&&(era||style||surface)){
  if(era&&(style||surface)||/\d+(?:栋|幢|层|格)|不改|不要|禁止|保留楼位/.test(text))
   throw Error('请分开重选年代和调整局部样式、尺度')
  const {edit}=districtRevision(project,previous,{estate:era?{era}:
   {...(style?{wall:{style}}:{}),...(surface?{walk:{surface}}:{})}})
  return {edit,summary:era?'按'+eraNames[era]+'重新排布全院，保留院界与门位':'只更新指定围墙或院路样式，保留楼位和院门'}
 }
 if(previous?.spec.revisit||s.revisit)throw Error('已确认小区可调整院门、年代、围墙、铺装或单楼立面')
 if(s.city||s.shaded)throw Error('住宅小区请选无水系平地并关闭沿街商住模式')
 const count=number(text,/(\d+)(?:栋|幢)/g,base?s.counts.residential:6)
 const defaults=era?eraDefaults[era]:base
 const floors=number(text,/(\d+)层/g,defaults?.building.floors??6)
 const plinthHeight=number(text,/(?:地基|台基)(?:高|抬高|高度|为)?(\d+)格/g,defaults?.building.plinthHeight??2)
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
 const crowding=number(text,/拥挤度(?:为)?(\d+)/g,Math.min(100,Math.max(0,(defaults?.crowding??45)+change)))
 const gates=base?.gates??[{side,targetRoadIds:[roadId]}]
 if(gates.some(g=>g.side!==side))throw Error('请在表单中确认新的院门方向和公共道路')
 const spec=districtSpec(project,{area:s.area,counts:{residential:count},noBuild:s.noBuild,keepIds:s.keepIds,seed:s.seed,
  estate:{...base,...(era?{...eraDefaults[era],era}:{}),boundary,gates,crowding,
   building:{...defaults?.building,floors,plinthHeight},...(style?{wall:{...defaults?.wall,style}}:{}),
   ...(surface?{walk:{...defaults?.walk,surface}}:{}),layout:/错列/.test(text)?'staggered':defaults?.layout}})
 const label=spec.estate?.era?eraNames[spec.estate.era]:'普通住宅小区'
 return {spec,summary:label+' · '+count+' 栋，每栋 '+floors+' 层，台基 '+plinthHeight+' 格，'+sideName(side)+'侧开门，拥挤度 '+crowding}
}
