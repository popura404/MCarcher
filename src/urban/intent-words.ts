import type {StyleKind,StylePreset} from '../styles/types'
import type {Counts,DistrictStyles,Use,Zoning} from './types'
import type {Region,Site} from './intent-site'
import {uses,type Settings} from './intent-reply'

export const names={warehouse:'仓库',residential:'住宅',shop:'商铺'}
const aliases={
 warehouse:'仓库|厂房|库房|仓房|货仓|仓储楼',
 residential:'工人住宅|职工住宅|住宅楼|住宅|居民楼|公寓|宿舍|住房',
 shop:'沿街商铺|商铺|店铺|商店|商户|门面房|商服'
}
const unit='(?:栋|座|间|家|幢|处|个|所|套)'
const numerals='零〇一二两三四五六七八九十百'
const buildingNoun='(?:'+Object.values(aliases).join('|')+')'
const add='(?:新增|新建|增建|建造|建设|修建|设置|布置|安排|规划|增加|建|设)'
const link='(?:和|与|以及|及|、)'
const targetsIn=(s:string)=>uses.filter(k=>new RegExp(aliases[k]).test(s))
// “仓库建两栋” sets a quantity, but “不建仓库建两栋住宅” starts a new action.
const nextAction=new RegExp('('+buildingNoun+')(?=\\s*[只仅]?'+add+'\\s*(?:[\\d'+numerals+']+\\s*'+unit+'?\\s*)?'+buildingNoun+')','g')

// Match an action and its coordinated objects together, before splitting on
// 顿号 for the independent quantity/style parser. A new verb starts a new list.
function buildingRules(text:string){
 const ban='(?:(?:不要|不得|禁止|不能|不许|不允许|别|不)(?:再)?'+add+'|不要|取消|不需要|无)'
 const only='(?:只|仅)(?:'+add+'|要)'
 const count='(?:\\d+'+unit+'?)?'
 const item='(?:[东西南北][侧边部面区]|沿街|临街)?(?:任何|新的?)?'+count+'(?:小型|大型|工业|新)?'+buildingNoun+count
 const phrases=new RegExp('('+ban+'|'+only+'|'+add+')('+item+'(?:'+link+item+')*)','g')
 const denied=new Map<Use,string>(),requested=new Map<Use,string>()
 const negative=new RegExp('^'+ban+'$')
 const trailing=new RegExp('^'+buildingNoun+'(?:'+link+buildingNoun+')*(?:都|一律)?'+ban+'$')
 for(const part of text.split(/[。,;.!?]+/))if(trailing.test(part))
  for(const k of targetsIn(part))denied.set(k,part)
 let exclusive:Use[]|undefined
 for(const [phrase,action,list] of text.matchAll(phrases)){
  const targets=targetsIn(list)
  if(/^[只仅]/.test(action)){
   if(exclusive&&(exclusive.length!==targets.length||exclusive.some(k=>!targets.includes(k))))
    throw Error('多个“只建”要求指定了不同用途，请合并为一组')
   exclusive=targets
   for(const k of uses)if(!targets.includes(k))denied.set(k,phrase)
  }
  const destination=negative.test(action)?denied:requested
  for(const k of targets)destination.set(k,phrase)
 }
 return {denied,requested}
}

function chinese(value:string){
 const digits=value.replace(/[零〇一二两三四五六七八九]/g,ch=>String([0,0,1,2,2,3,4,5,6,7,8,9][numerals.indexOf(ch)]))
 if(!/[十百]/.test(digits))return digits
 const m=digits.match(/^(?:([1-9]?)百)?0?(?:([1-9]?)十)?([0-9]?)$/)
 if(!m)throw Error('数量未能识别，请用整数填写')
 return String((m[1]===undefined?0:Number(m[1]||1)*100)+(m[2]===undefined?0:Number(m[2]||1)*10)+Number(m[3]))
}
export const normalize=(value:string)=>value.normalize('NFKC').replace(/\s+/g,'')
 .replace(/百分之([零〇一二两三四五六七八九十百\d]+)/g,'$1%').replace(/[零〇一二两三四五六七八九十百]+/g,chinese)

function numeric(text:string){
 const out:Settings={}
 const pairs:[keyof Settings,RegExp][]=[
  ['seed',/(?:随机)?种子(?:设为|改为|为|是|=|:)?(\d+)/g],
  ['gap',/(?:楼间距|楼距|楼栋间距|建筑间距)(?:设为|调至|调整为|拉大到|改为|为|是|=|:)?(\d+)/g],
  ['setback',/(?:临街)?退距(?:设为|为|=|:)?(\d+)/g],
  ['mainWidth',/(?:主干路|主干道|主路)(?:宽度|宽|路宽)?(?:设为|为|=|:)?(\d+)/g],
  ['branchWidth',/(?:支路|支道)(?:宽度|宽|路宽)?(?:设为|为|=|:)?(\d+)/g],
  ['spacing',/(?:支路|路网|道路)间距(?:设为|为|=|:)?(\d+)/g],
  ['sidewalk',/人行道(?:宽度|宽)?(?:设为|为|=|:)?(\d+)/g],
  ['waterBuffer',/(?:河岸|水岸|沿河|岸边|水面)(?:保留|缓冲|退避|退让|绿带|留出|预留)(?:带|宽度|宽|为|=|:)?(\d+)/g],
  ['maxSlope',/(?:纵坡|坡度)(?:为|=|:)?1[/:](\d+)|每升(?:高|降)?1格(?:至少)?水平(?:距离)?(\d+)/g]
 ]
 for(const [k,re] of pairs)for(const m of text.matchAll(re)){
  const n=Number(m[1]??m[2])
  if(out[k]!==undefined&&out[k]!==n)throw Error('道路或建筑参数有多个取值，请明确每项数值')
  out[k]=n
 }
 if(/(?:不建|不要|取消|不设|无)支路|(?:只|仅)(?:建|铺|设|要|规划)?主(?:干)?路/.test(text)){
  if(out.spacing)throw Error('取消支路与指定支路间距相矛盾，请明确是否需要支路')
  out.spacing=0
 }
 return out
}

function directions(part:string):Region[]{
 const out:Region[]=[]
 for(const [letter,region] of [['东','east'],['西','west'],['南','south'],['北','north']] as const)
  if(new RegExp(letter+'[侧边部面半区]|[靠在偏至往]'+letter).test(part))out.push(region)
 return out
}

function quantity(part:string,k:Use,pattern=aliases[k]){
 const noun='(?:'+pattern+')'
 const before=new RegExp('(\\d+)'+unit+'?(?:新|小型|大型|工业|职工|工人)?'+noun,'g')
 const after=new RegExp(noun+'(?:数量|需要|总共|合计|共计|共|建|要|有|改为|改成|设为|调整为|减少到|减少至|增加到|增加至|增至|减至|为|=|:)*(\\d+)'+unit+'?(?![\\d层格米年])','g')
 const found=[...part.matchAll(before)]
 const values=new Set((found.length?found:[...part.matchAll(after)]).map(m=>Number(m[1])))
 const change=new RegExp(noun+'(?:从|由)\\d+'+unit+'?(?:减至|减少到|减少至|降到|降至|减到|增至|增加到|增加至|改为|调整为|→)(\\d+)','g')
 for(const m of part.matchAll(change))values.add(Number(m[1]))
 if(values.size>1)throw Error(names[k]+'数量不一致，请明确目标总数')
 return [...values][0] as number|undefined
}

function reference(site:Site,part:string){
 const styles=site.styles.filter(s=>part.includes(s.id)||part.includes(s.name))
 if(styles.length>1)throw Error('匹配到多个风格，请分别指定用途和唯一的风格编号')
 if(styles.length)return styles[0]
 const normalized=normalize(part)
 if(/(?:19)?90年代|90年工业|工业风格/.test(normalized))return site.styles.find(s=>s.id==='industrial-90s')
 if(/千禧|2000年代|00年代/.test(normalized))return site.styles.find(s=>s.id==='residential-00s')
 if(/风格|配色|样式/.test(part)&&!/(默认|原有|不改|保留|原版)(?:风格|配色|样式)/.test(part))
  throw Error('没有匹配的工程风格，请指定预设名称或编号')
}

function uniqueNames(items:Site['objects'],part:string){
 const names=new Set<string>()
 for(const o of items){
  if(!o.name||!part.includes(o.name))continue
  if(names.has(o.name))throw Error('选区内有多个同名对象「'+o.name.slice(0,48)+'」，请在地图上选择或指定唯一编号')
  names.add(o.name)
 }
}

function protect(site:Site,part:string,ids:Set<string>){
 const allBuildings=/(?:原有|现有|原来|已有|原来的|所有|全部|旧)?建筑/.test(part)
 const allRoads=/(?:原有|现有|既有|已有|原来的|所有|全部|旧)道?路/.test(part)
 const retained=targetsIn(part)
 const matches=site.objects.filter(o=>part.includes(o.id)||o.name&&part.includes(o.name)||
  o.kind==='building'&&(allBuildings||retained.includes(o.style))||o.kind==='road'&&allRoads)
 uniqueNames(matches,part)
 for(const k of retained)if(!site.previous&&!matches.some(o=>o.kind==='building'&&o.style===k))
  throw Error('选区内找不到要保留的'+names[k]+'，请在地图上指定保留对象')
 for(const o of matches)ids.add(o.id)
 if(!matches.length&&!allBuildings&&!allRoads&&!/(?:绿带|绿化|河岸|水岸|水面|河道|河流|水体|河床|水系|林带|植被|群系|低丘|山丘|丘陵|沙滩|保护区|禁建|入口|通道|地块|方位|侧|道路|风格)/.test(part)
    &&!(site.previous&&uses.some(k=>new RegExp(aliases[k]).test(part))))
  throw Error('无法定位要保留的对象，请在选区内选择对象或标记禁建范围')
 return retained.length>0
}

export function readWords(site:Site){
 const raw=site.prompt.normalize('NFKC')
 const text=normalize(raw)
 if(/^(?:随便|随意|不知道|不确定|你看着办|待定)(?:弄1下|建点什么|安排|建|吧)?[。!？?]*$/.test(text))
  throw Error('请先明确用途和规划目标')
 const numbers=site.spec.city?text.replace(/(水位|水面高程|河面高程|河面标高)(?:设为|改为|为|调至|调整为|=|:)?-\d+/g,''):text
 if(/(?:\d\.\d|负\d|(?:^|[=:为至到]|种子|间距|楼距|退距|宽度|建)-\d|\d千(?:栋|座|家|间)|\d(?:到|至|[-~])\d(?:栋|间|幢|座|家))/.test(numbers))
  throw Error('请使用明确的非负整数指定数量和规划参数')
 const action=text.replace(/(?:不可|不要|不得|禁止|不能|不允许|不|别)(?:擅自|直接|再)?(?:拆除|拆掉|拆|移除|破坏|删除|清除|覆盖|改动|写入|施工)/g,'保留')
 if(/(?:不要|别|不得|禁止|不能|不许|不允许|不)(?:把|将)?[^。,;!?\n]{0,24}?(?:改成|改为|改作|转为|变成)(?:仓库|厂房|住宅|商铺)/.test(text))
  throw Error('保留现有用途不会新建或转换建筑，请另行指定需要新增的用途和数量')
 if(/[只仅](?:调整|修改|改|把)[^。,;!?\n]{0,24}?(?:层数|楼层|楼高)/.test(text))
  throw Error('调整已有建筑层数请在建筑属性中操作，街区规划不会修改原建筑')
 if(/(?:删除|拆除|拆掉|拆迁|移除|推平|夷平|清空|破坏|覆盖原|强行|绕过保护|忽略保护|跳过预检|绕过预检|直接施工|写入|写回|写档|写存档|自动确认|自动提交|导出存档|清除区块)/.test(action))
  throw Error('规划只生成待复核的新增方案，请去掉拆除、写入存档或绕过保护的要求')
 if(/(?:坐标|[xyz]\s*[:=]\s*-?\d|[（(]\s*-?\d+\s*[,，]\s*-?\d+\s*[,，]\s*-?\d+)/i.test(raw))
  throw Error('请在地图或表单中设置范围和接点，不使用文本中的坐标')
 const river=/沿河|沿着.{0,5}河|河岸|滨河|河边|河畔|河道|临河/.test(text)
 if(river&&!site.spec.city&&!site.wet&&!site.project.world)throw Error('当前选区没有可识别的河道，请选择含河岸的范围或关联底图')
 const industrial=/工业区|工业园|厂区|工业街区|工业风|工业地带/.test(text)
 const housing=/住宅区|小区|居民区|住宅街区/.test(text)
 const sparse=/更疏|稀疏|疏[1点些]|疏朗|疏化|(?:降低|减少)(?:住宅|仓库|商铺)?密度|宽松/.test(text)
 const dense=/更密|紧凑|密[1点些]|加密|提高密度|增加密度/.test(text)
 if(sparse&&dense)throw Error('同时要求加密和疏化，请明确密度方向')
 const revise=/局部|重算|[只仅](?:调整|修改|改|把)|改得|调整现有|前[1个]方案|原方案|更疏|更密/.test(text)||
  (!site.spec.city||!!site.previous)&&/改成|改为|改到/.test(text)||
  !!site.previous&&(sparse||dense||/调整|重排|重新分配|锁定|[东西南北][侧边部面区]|楼距/.test(text))
 const roadOnly=/(?:只|仅)(?:规划|修建|铺设|建设|做|建|要|铺|设|生成)?(?:道路|路网|主路|主干路|主干道)|不建(?:楼|建筑)/.test(text)
 const settings=numeric(site.spec.city?text.replace(/(支路|主干道|主干路)\d+级/g,'$1'):text)
 const counts:Partial<Counts>={},zoning:Zoning={},styles:DistrictStyles={}
 const {denied,requested}=buildingRules(text)
 let preservesBuildings=false
 let factories:number|undefined
 const mentioned=new Set<Use>(),keepIds=new Set(site.spec.keepIds),roadIds=new Set<string>()
 const regions=new Set<Region>(),locks=new Set<Region>()
 for(const o of site.objects)if(o.locked)keepIds.add(o.id)
 const common:DistrictStyles={}
 function assign(style:StylePreset,targets:StyleKind[]){
  const dest=targets.length?styles:common
  if(!targets.length)targets=site.spec.city&&style.id==='industrial-90s'?['warehouse','road']:style.appliesTo
  for(const k of targets){
   if(!style.appliesTo.includes(k))throw Error('所选风格不适用于'+(k==='road'?'道路':names[k]))
   if(dest[k]&&dest[k]?.id!==style.id)throw Error('同一用途指定了不同风格，请选择一套')
   dest[k]={id:style.id,revision:style.revision}
  }
 }
 // A trailing region in "锁定仓库和西侧区域" shares the first verb.
 // Otherwise the ordinary clause split treats it as a second edit area.
 const clauses=raw.replace(nextAction,'$1,')
  .replace(/((?:锁定|保留)[^。,;!?、\n]{1,48}?)(?:和|与|以及)(?=[东西南北][侧边部面区](?:区域|范围|地块|片区)?(?:[。,;!?、\n]|$))/g,'$1,锁定')
 for(const clause of clauses.split(/[。,.、;!?\n]+|但是|但|不过|(?:并且|并|再|和|与|以及)(?=(?:[东西南北][侧边部面区]|沿街|锁定|保留|调整|只把|[只仅]?(?:新增|新建|建|设置)))/)){
  if(!clause.trim())continue
  const part=normalize(clause)
  if(/保留|锁定|留下|保护[原旧]|(?:不|别|不要|禁止|不得|不可|不能|不允许)(?:拆|动|改动|移除|删除)|保持原/.test(part)){
   if(protect(site,clause,keepIds))preservesBuildings=true
   for(const dir of directions(part))locks.add(dir)
   continue
  }
  if(/接入|连接|接上|对接|连通/.test(part)){
   const hits=site.roads.filter(o=>clause.includes(o.id)||o.name&&clause.includes(o.name))
   uniqueNames(hits,clause)
   for(const road of hits)roadIds.add(road.id)
   if(!hits.length&&/(?:接入|连接|接上|对接|连通)(?:「|“|编号|ID|id)/.test(part))throw Error('指定接入道路不存在或不可用，请在地图中选择')
  }
  const style=reference(site,clause)
  const body=style?normalize(clause.replace(style.name,'').replace(style.id,'')):part
  const targets=targetsIn(body)
  if(style){
   const kinds:StyleKind[]=[...targets]
   if(/道路|路面|人行道|路灯/.test(body))kinds.push('road')
   assign(style,kinds)
  }
  const dirs=directions(body)
  if(dirs.length>1&&(targets.length||revise))throw Error('一个要求中包含多个方位，请分别指定各用途所在侧')
  if(revise&&dirs.length)regions.add(dirs[0])
  for(const k of targets){
   mentioned.add(k)
   // Factories use the warehouse generator, but separately specified
   // factory and warehouse counts are additive targets.
   if(k==='warehouse'){
    const n=quantity(body,k,'厂房')
    if(n!==undefined&&factories!==undefined&&factories!==n)throw Error('厂房数量前后不一致，请明确总数')
    factories??=n
   }
   const n=quantity(body,k,k==='warehouse'?aliases.warehouse.replace('厂房|',''):aliases[k])
   if(n!==undefined){
    if(counts[k]!==undefined&&counts[k]!==n)throw Error(names[k]+'数量前后不一致，请明确总数')
    counts[k]=n
   }
   const dir=dirs[0]??(/沿街|临街|主路|主干路|主干道/.test(body)?'main':undefined)
   if(!dir)continue
   if(zoning[k]&&zoning[k]!==dir)throw Error(names[k]+'方位前后不一致，请明确布局')
   zoning[k]=dir
  }
 }
 if(factories!==undefined)counts.warehouse=(counts.warehouse??0)+factories
 for(const [k,phrase] of denied){
  if(counts[k]||requested.has(k)&&counts[k]!==0)
   throw Error('“'+phrase+'”与新增'+names[k]+'的要求冲突，请明确是否新建'+names[k])
 }
 if(regions.size>1)throw Error('本次局部调整涉及多个方向，请先选择一个区域')
 const region=[...regions][0]
 if(region&&locks.has(region))throw Error('同一片区不能同时锁定和重算，请重新选择')
 if(roadOnly&&[...mentioned].some(k=>!denied.has(k)&&counts[k]!==0))throw Error('仅规划道路与新建建筑冲突，请明确目标')
 return {text,river,industrial,housing,sparse,dense,revise,roadOnly,settings,counts,zoning,styles:{...common,...styles},
  mentioned,denied,preservesBuildings,keepIds:[...keepIds],roadIds:[...roadIds],region,locks:[...locks]}
}
export type Words=ReturnType<typeof readWords>
