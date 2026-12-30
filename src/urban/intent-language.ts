import {resolveStyle} from '../styles/presets'
import {estateIntent,wantsEstate} from '../estate/intent'
import {eraNames,type EstateEra} from '../estate/spec'
import {streetIntent,wantsStreet} from '../streets/intent'
import {cityIntent,type CityIntent} from '../city/intent'
import {contacts,half,labels,type Site} from './intent-site'
import {kinds,uses,type Suggestion} from './intent-reply'
import {names,normalize,readWords,type Words} from './intent-words'
import {DEFAULT_COUNTS,SHADED_COUNTS,shadedDefaults,districtRevision,districtSpec} from './spec'
import type {Counts,DistrictRevision,DistrictStyles,Zoning} from './types'

function compatible(words:Words,model:Suggestion){
 if(words.revise&&model.mode!=='revise')throw Error('你要求局部重算，模型却建议整片重建，请核对范围')
 if(words.region&&model.region&&words.region!==model.region)throw Error('模型选择的局部方位与要求不符')
 for(const k of uses){
  if(words.denied.has(k)&&model.counts[k])throw Error('模型建议新增'+names[k]+'，与“'+words.denied.get(k)+'”冲突，请核对')
  if(words.counts[k]!==undefined&&model.counts[k]!==undefined&&words.counts[k]!==model.counts[k])
   throw Error('模型给出的'+names[k]+'数量与要求不一致，请核对')
  if(words.zoning[k]&&model.zoning[k]&&words.zoning[k]!==model.zoning[k])
   throw Error('模型给出的'+names[k]+'位置与要求不一致，请核对')
  if(words.roadOnly&&model.counts[k])throw Error('仅规划道路时不能增加建筑')
 }
 for(const k of kinds){
  const a=words.styles[k],b=model.styles[k]
  if(a&&b&&(a.id!==b.id||a.revision!==b.revision))throw Error('模型选择的风格与要求不一致，请重新选择')
 }
 for(const key of Object.keys(words.settings) as (keyof Words['settings'])[])
  if(model.settings[key]!==undefined&&model.settings[key]!==words.settings[key])throw Error('模型更改了指定参数，请核对数量、道路或种子')
}

function styleNames(site:Site,styles?:DistrictStyles){
 const names=new Set<string>()
 for(const ref of Object.values(styles??{}))names.add(resolveStyle(site.project,ref).name)
 return names.size?[...names].join('、'):'工程默认外观'
}

function revision(site:Site,w:Words,m?:Suggestion,city?:CityIntent){
 const previous=site.previous
 if(!previous)throw Error('局部调整需要已有街区方案，请先生成整片预览')
 const prior=previous.spec.area
 if((Object.keys(prior) as (keyof typeof prior)[]).some(k=>prior[k]!==site.spec.area[k]))
  throw Error('规划范围已经改变，局部调整需以原方案范围为准')
 // A ban on new construction never selects existing lots for removal.
 const selected=(w.mentioned.size?[...w.mentioned]:m?.uses??[]).filter(k=>!w.denied.has(k))
 if(!selected.length&&!city?.edit)throw Error('请指定局部需要重算的用途，例如东侧住宅')
 if(m?.uses&&(m.uses.length!==selected.length||m.uses.some(k=>!selected.includes(k))))throw Error('模型调整的用途超出本次要求，请重新选择')
 if(w.roadIds.length||Object.keys(w.settings).some(k=>k!=='gap'&&k!=='seed'))
  throw Error('局部调整会保留现有路网与退距，如需改变道路请重新规划整片')
 const region=w.region??m?.region
 const edit:DistrictRevision={...(selected.length?{uses:selected}:{}),...(city?.edit?{city:city.edit}:{})}
 if(region)edit.area=half(previous.spec.area,region)
 if(w.locks.length)edit.lockAreas=[...(previous.lockAreas??[]).map(b=>({...b})),...w.locks.map(r=>half(prior,r))]
 const counts={...m?.counts,...w.counts},styles={...m?.styles,...w.styles}
 for(const k of w.denied.keys())delete counts[k]
 const settings={...m?.settings,...w.settings}
 for(const k of selected)if(w.sparse||w.dense){
  const before=previous.placed[k]
  counts[k]??=w.sparse?Math.round(before*.7):Math.ceil(before*1.3)
  if(w.sparse&&counts[k]>before||w.dense&&counts[k]<before)throw Error('数量调整与要求的疏密方向冲突')
 }
 if(Object.keys(counts).length)edit.counts=counts
 if(Object.keys(styles).length)edit.styles=styles
 if(settings.seed!==undefined)edit.seed=settings.seed
 const gap=previous.spec.gap
 if(settings.gap!==undefined)edit.gap=settings.gap
 else if(w.sparse)edit.gap=Math.min(32,Math.max(8,gap+2))
 else if(w.dense)edit.gap=Math.max(1,gap-2)
 if(edit.gap!==undefined&&(w.sparse&&edit.gap<gap||w.dense&&edit.gap>gap))
  throw Error('楼间距调整与要求的疏密方向冲突')
 const {spec}=districtRevision(site.project,previous,edit)
 if(!selected.length&&city)return {summary:'在原联合方案上局部调整。'+city.description,edit}
 const area=region?labels[region]:'指定用途'
 const changes=selected.map(k=>names[k]+' '+previous.placed[k]+' → '+spec.counts[k]+' 栋')
 const summary='仅重算'+area+'，'+changes.join('、')+'，楼距 '+gap+' → '+spec.gap+
  ' 格。保留道路、锁定片区和其他用途。风格为'+styleNames(site,edit.styles??spec.styles)+'，种子 '+spec.seed+'。'
 return {summary:summary+(city?.edit?city.description:''),edit}
}

function targets(site:Site,w:Words,m?:Suggestion){
 const {area,counts:base}=site.spec
 const large=(area.maxX-area.minX+1)*(area.maxZ-area.minZ+1)>=100000
 const defaults=w.industrial&&large&&uses.every(k=>base[k]===DEFAULT_COUNTS[k])?
  {warehouse:18,residential:10,shop:4}:base
 const counts:Counts={warehouse:0,residential:0,shop:0}
 if(w.roadOnly)return counts
 const requested={...m?.counts,...w.counts}
 const all=w.industrial||!w.housing&&!w.preservesBuildings&&!w.mentioned.size&&!Object.keys(requested).length
 for(const k of uses){
  if(w.denied.has(k))continue
  const target=w.mentioned.has(k)||w.housing&&k==='residential'
  const zero=site.supplied?.counts?.[k]===0
  if(zero&&m?.counts[k]&&w.counts[k]===undefined)throw Error('模型建议新增'+names[k]+'，与表单中的零数量冲突，请核对')
  const fallback=zero?0:defaults[k]||DEFAULT_COUNTS[k]
  counts[k]=requested[k]??(all||target?fallback:0)
 }
 return counts
}

export const wantsFill=(site:Site)=>!!site.spec.fill||/自动填充|填充街区|沿街补建/.test(site.prompt)
function fillIntent({spec:base,project,prompt,objects,previous}:Site){
 if(previous?.spec.revisit||base.revisit||base.city||base.street||base.landscape||base.estate||base.shaded)
  throw Error('请选择整片规划中的街区自动填充，不能与其他规划模式合用')
 const original=normalize(prompt)
 const text=original.replace(/(?:不要|关闭|不做|不带|不加|不设|不布置|取消)院[落内]绿化/g,'')
 const off=text!==original,green=/院[落内]绿化/.test(text)
 if(off&&green)throw Error('请明确是否为新院落布置绿化')
 if(/拆|移除|删除|覆盖|不要|禁止|不建|别建|取消|[.\-]\d+|\d+(?:到|至|~)\d+/.test(text))
  throw Error('填充仅使用空地。请在表单中核对保留范围和具体数量上限')
 const names:Record<EstateEra,RegExp>={factory:/老厂|单位院|家属院/,nineties:/1990|90年代|商住街/,
  garden:/商品房/,tower:/新区|高层/,renewal:/旧城|老城/}
 const eras=(Object.keys(names) as EstateEra[]).filter(k=>names[k].test(text))
 if(eras.length>1)throw Error('请为本次填充选择一个年代')
 const roads=objects.filter(o=>o.kind==='road'&&o.sidewalk&&!o.network)
 const named=roads.filter(o=>prompt.includes(o.id)||o.name&&o.name!=='道路'&&prompt.includes(o.name))
 const roadId=named[0]?.id??base.fill?.roadId??(roads.length===1?roads[0].id:undefined)
 if(!roadId)throw Error('请先选一条有公共人行道的普通道路')
 const additionalRoadIds=named.length>1?named.slice(1).map(o=>o.id):named.length?undefined:base.fill?.additionalRoadIds
 const era=eras[0]??base.fill?.era
 if(!era)throw Error('请选择要填充的年代，例如「按九十年代商住街自动填充」')
 const count=(pattern:RegExp,current?:number)=>{
  const values=[...text.matchAll(pattern)].map(m=>Number(m[1]))
  if(new Set(values).size>1)throw Error('同一项出现多个数量，请明确上限')
  return values[0]??current
 }
 const spec=districtSpec(project,{area:base.area,keepIds:base.keepIds,noBuild:base.noBuild,seed:base.seed,
  fill:{roadId,additionalRoadIds,era,planting:off?false:green||base.fill?.planting,maxEstates:count(/(\d+)个?小区/g,base.fill?.maxEstates),
   homesPerEstate:count(/每(?:院|个?小区)(\d+)栋/g,base.fill?.homesPerEstate),
   maxParks:count(/(\d+)(?:个|座)?(?:口袋)?公园/g,base.fill?.maxParks),
   maxParking:count(/(\d+)(?:个|座)?停车场/g,base.fill?.maxParking),
   maxActivity:count(/(\d+)(?:个|座)?活动场/g,base.fill?.maxActivity),
   maxFrontages:count(/沿街(?:楼|商住楼)?(?:最多)?(\d+)栋/g,base.fill?.maxFrontages)}})
 const f=spec.fill!
 return {spec,summary:eraNames[era]+' · 最多 '+f.maxEstates+' 个小区、'+f.maxFrontages+' 栋沿街楼，保留已有对象'}
}

export function understand(site:Site,m?:Suggestion){
 if(wantsFill(site)){
  if(m)throw Error('街区自动填充请使用本地理解或手动填写参数')
  return fillIntent(site)
 }
 if(wantsStreet(site)){
  if(m)throw Error('街道绿化请使用本地理解或手动填写参数')
  return streetIntent(site)
 }
 if(wantsEstate(site)){
  if(m)throw Error('住宅小区请使用本地理解或手动填写参数')
  return estateIntent(site)
 }
 const city=cityIntent(site,normalize(site.prompt),m)
 if(city){
  site={...site,spec:{...site.spec,city:city.spec}}
  if(m?.commonStyle&&m.styles.warehouse?.id==='industrial-90s')
   m={...m,styles:{warehouse:m.styles.warehouse,road:m.styles.road}}
 }
 const shaded=site.spec.shaded||/林荫商住街|榕荫路/.test(normalize(site.prompt))
 const words=readWords(shaded?{...site,prompt:site.prompt.replace(/商住楼/g,'住宅楼').replace(/(林荫商住街|榕荫路)(?:的)?风格/g,'$1')}:site)
 if(m)compatible(words,m)
 if(shaded){
  if(city||words.revise||m?.mode==='revise'||words.roadOnly||words.industrial||words.denied.has('residential')||
   /(?:不建|不要|不做|取消|不设|关闭)(?:林荫商住街|榕荫路)/.test(words.text))
   throw Error('林荫商住街适用于「仅街区」的整片新规划。请单独设置沿街住宅数量。')
  const {project,spec:base}=site
  const requested={...m?.counts,...words.counts}
  const counts={...(base.shaded?base.counts:SHADED_COUNTS),...requested}
  const keepIds=[...new Set([...words.keepIds,...(m?.keepIds??[])])]
  const roadIds=[...new Set([...words.roadIds,...(m?.roadIds??[])])]
  const draft={...base,...(base.shaded?{}:shadedDefaults(base.sidewalk,base.setback)),...m?.settings,...words.settings,
   shaded:true,counts,keepIds,zoning:{...base.zoning,...m?.zoning,...words.zoning}}
  delete draft.appearance
  const spec=districtSpec(project,{...draft,connections:contacts(site,draft,roadIds)})
  return {spec,summary:'林荫商住街 · 平直主路两侧共 '+counts.residential+' 栋商住楼，每栋含四间底商。楼距 '+
   spec.gap+' 格，临街退距 '+spec.setback+' 格，沿街栽树，避开保护区与保留对象。'}
 }
 if(words.revise||m?.mode==='revise'||city?.edit)return revision(site,words,m,city)
 const {project,spec:base}=site
 const roads=/(规划|建设|新建|铺设)(?:1条)?(?:路网|道路)|建路|修路|道路网络|铺路|主干路|主干道|支路|接入道路/.test(words.text)
 const district=/(建设|建造|规划|布置|生成).{0,10}(街区|园区|片区|城区)/.test(words.text)
 if(!city&&!m&&!words.industrial&&!words.housing&&!words.mentioned.size&&!words.roadOnly&&!roads&&
    !district)
  throw Error('请说明要规划的用途、数量或道路，例如西侧仓库、东侧住宅、沿街商铺')
 if(!city&&roads&&!district&&!words.industrial&&!words.housing&&!words.mentioned.size&&!m)words.roadOnly=true
 const counts=targets(site,words,m)
 const zoning:Zoning={
  ...(words.industrial?{warehouse:'west',residential:'east',shop:'main'} as const:{}),
  ...base.zoning,...m?.zoning,...words.zoning
 }
 const styles:DistrictStyles={...base.styles,...m?.styles,...words.styles}
 if(!Object.keys(styles).length&&(words.industrial||words.housing)){
  const preset=site.styles.find(o=>o.id===(words.industrial?'industrial-90s':'residential-00s'))!
  for(const k of preset.appliesTo)if(!city||!words.industrial||k==='warehouse'||k==='road')
   styles[k]={id:preset.id,revision:preset.revision}
 }
 const keepIds=[...new Set([...words.keepIds,...(m?.keepIds??[])])]
 const roadIds=[...new Set([...words.roadIds,...(m?.roadIds??[])])]
 const draft={...base,...m?.settings,...words.settings,counts,keepIds,
  ...(Object.keys(zoning).length?{zoning}:{}),...(Object.keys(styles).length?{styles}:{})}
 const spec=districtSpec(project,{...draft,connections:contacts(site,draft,roadIds)})
 if(city&&!spec.connections.length&&/接外部|外部公路|外部道路|对外接点/.test(words.text))
  throw Error('没有明确的外部接路点，请在选区内标出接入位置')
 const area=spec.area
 const buildings=uses.filter(k=>spec.counts[k]).map(k=>(zoning[k]?labels[zoning[k]]:'')+names[k]+' '+counts[k]+' 栋')
 const access=spec.connections.length?spec.connections.length+' 个接点':'自动选点'
 const summary=(area.maxX-area.minX+1)+' × '+(area.maxZ-area.minZ+1)+' 格，'+(buildings.join('、')||'仅规划道路')+
  '。'+styleNames(site,spec.styles)+'，'+(spec.spacing?'主干路与支路':'仅主干路')+'，'+access+
  '。保留 '+spec.keepIds.length+' 个指定或锁定对象和保护区'+(words.river&&!city?'，避开水面及河岸绿带':'')+
  '，种子 '+spec.seed+'。'
 if(city){
  const defaults=[...city.defaults]
  if(!site.supplied?.counts&&!Object.keys(words.counts).length&&!Object.keys(m?.counts??{}).length)
   defaults.unshift(buildings.join('、')||'仅规划道路')
  return {summary:summary+city.description,spec,defaults}
 }
 return {summary,spec}
}
