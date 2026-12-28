import type {CitySpec} from './types'

/** The only city values that can ever come from a model. A source
 * snapshot, its revision, control points and object locks are host data. */
export type CityParameters=Partial<Omit<CitySpec,'river'|'source'>>
export const cityKeys=['water','minWidth','maxWidth','waterY','depth','hills','bank','beach','trees',
 'biomes','waterBiome','bankBiome','hillBiome','boulevard','street','walk','required'] as const

export function cityChoice(value:unknown):CityParameters{
 if(!value||typeof value!=='object'||Array.isArray(value)||!Object.keys(value).length)
  throw Error('模型须提供非空的联合规划参数')
 const params:CityParameters={}
 for(const [key,v] of Object.entries(value)){
  if(!cityKeys.some(k=>k===key))throw Error('模型包含未授权的联合规划字段，河道坐标与地层来源只能在本地设置')
  if(['water','waterBiome','bankBiome','hillBiome','boulevard','street'].includes(key)){
   if(typeof v!=='string'||!v||v.length>128||!/^[a-z0-9_.:/-]+$/i.test(v))throw Error('模型给出的水系、群系或道路等级无效')
  }else if(['beach','biomes','walk','required'].includes(key)){
   if(typeof v!=='boolean')throw Error('模型给出的联合规划开关须为布尔值')
  }else if(!Number.isSafeInteger(v))throw Error('模型给出的联合规划数量须为整数')
  Object.assign(params,{[key]:v})
 }
 return params
}

const joint=/联合规划|联合设计|自然地貌|丘陵|山丘|低丘|滨河大道|河宽|河道宽|宽窄变化的河|水位|河深|水深|岸带|内弯|沙滩|群系|绿化率|覆盖率|绿化密度|分级路网|[Ll][1-7](?:级|道路|主路|支路)/
const retain=/(?:保留|沿用|利用|保护|维持|不动|不改动|不改变|保持)(?:原有的?|原来的?|现有的?|已有的?|既有的?|原|旧|这条)?(?:河道|河流|河床|水系|水体|水面|河(?!岸|边|畔))|(?:河道|水系|河流|河床)(?:不变|不要动|不动|照旧|维持原状|保持原貌|保持不变)/
const beside=/沿河|沿着.{0,5}河|河岸|滨河|河边|河畔|临河/
const build=/(?:开挖|新挖|挖出|新建|挖|造|开凿|开出|新增|生成|修建|创建|引入)(?:1条|一条|条)?(?:新|弯曲的?|宽窄变化的?|蜿蜒的?|人工|曲折的?){0,3}河|(?:新河道|新河流|宽窄变化的河)/
const keepDry=/(?:不要|不建|不设|无需|取消|关闭|不安排)(?:新的?|任何)?(?:河道|河流|水系|水面)/
const doNotDig=/(?:不要|不再|不得|禁止|不能|不)(?:重新|再)?(?:开挖|新挖|挖出|新建|挖|开凿|新增|修建)(?:1条|一条|条)?(?:新的?)?河(?:道|流)?/g
const flow=/(?:自|从|由)?西北?(?:侧|边|角|方)?(?:流向|流到|流往|向|至|到|往|入.{0,8}?)东南?(?:侧|边|角|方)?/
const number='(?:高度|宽度|高|宽|深度|深|值)?(?:为|是|设为|改为|改成|调整为|(?:改|调|调整|提高|抬高|降低|升|降|抬)?(?:至|到)|=|:)?'

/** Detect explicit joint planning. Existing v0.6 descriptions of an
 * industrial district along a river do not opt into any new earthworks. */
export function cityPrompt(text:string){
 const positive=text.replace(doNotDig,'')
 const explicit=build.test(positive)||/河.{0,10}西北(?:流向|流到|向|至|到|往)东南/.test(positive)
 const preserve=retain.test(text)
 const generic=/^(?:请|帮我)?(?:沿河|沿着这条河|在河边)(?:建设|规划|建造|发展)(?:街区|新区|城区)?[。!?]*$/.test(text)
 const dry=keepDry.test(text)
 return {explicit,preserve,dry,beside:beside.test(text),outlets:flow.test(text),
  active:explicit||preserve||dry||generic||joint.test(text)}
}

const biomeNames=new Map([['森林','forest'],['平原','plains'],['草甸','meadow'],['河流','river'],['河','river'],
 ['沙滩','beach'],['海滩','beach'],['针叶林','taiga'],['沼泽','swamp'],['白桦林','birch_forest'],['稀树草原','savanna']])

export function cityWords(text:string):CityParameters{
 const out:CityParameters={}
 function put<K extends keyof CityParameters>(key:K,v:CityParameters[K]){
  if(out[key]!==undefined&&out[key]!==v)throw Error('联合规划要求有冲突，请明确每一项参数的取值')
  out[key]=v
 }
 const {explicit,preserve,dry}=cityPrompt(text)
 if(/(?:水深|河深|河宽|岸宽|岸带|低丘|山丘|绿化率|覆盖率)(?:高|宽|设为|改为|=|:)?-\d/.test(text))
  throw Error('河宽、深度、丘陵高度与覆盖率不能为负数')
 if(explicit&&preserve||dry&&(explicit||preserve))throw Error('保留原河道、开挖新河和关闭水系相互冲突，请明确选择一项')
 if(explicit||preserve||dry)put('water',explicit?'new':preserve?'existing':'none')
 const widths='(?:河道|河流|河)宽(?:度)?(?:范围)?(?:为|从|是|设为|改为|调整为|=|:)?'
 const range=new RegExp(widths+'(\\d+)格?(?:至|到|[-~–—])(\\d+)','g')
 const rest=text.replace(range,(_match,lo,hi)=>{put('minWidth',Number(lo));put('maxWidth',Number(hi));return ''})
 for(const m of rest.matchAll(new RegExp('(?<!最[窄宽]|最小|最大)'+widths+'(\\d+)','g'))){
  put('minWidth',Number(m[1]));put('maxWidth',Number(m[1]))
 }
 for(const m of text.matchAll(/(\d+)格?(?:至|到|[-~–—])(\d+)格(?:宽的?河|河宽)/g)){
  put('minWidth',Number(m[1]));put('maxWidth',Number(m[2]))
 }
 const numeric=[
  ['minWidth','最窄河宽|最小河宽|河道最窄|河流最窄|河最窄|河宽最窄'],['maxWidth','最宽河宽|最大河宽|河道最宽|河流最宽|河最宽|河宽最宽'],
  ['waterY','水面高程|河面高程|水位|河面标高'],['depth','河深|河道深|河流深|水深'],
  ['hills','低缓山丘|山丘|低丘|丘陵|山高'],['bank','岸带|岸宽|河岸宽|沙滩宽'],
  ['trees','植被覆盖率|树冠覆盖率|绿化覆盖率|林木覆盖率|树木覆盖率|树木密度|绿化率|绿化密度']
 ] as const
 for(const [key,term] of numeric){
  const pattern='(?:'+term+')'+number+(key==='waterY'?'[Yy]?(-?\\d+)':'(\\d+)')
  for(const m of text.matchAll(new RegExp(pattern,'g')))put(key,Number(m[1]))
 }
 for(const [key,name] of [['boulevard','滨河大道|滨河主干道|滨河路|大道'],['street','支路|街道|街区道路']] as const){
  const pattern='(?:'+name+')(?:等级|级别)?'+number+'(?:[Ll](\\d+)|(\\d+)级)|[Ll](\\d+)级?(?:'+name+')'
  for(const m of text.matchAll(new RegExp(pattern,'g'))){
   const grade='L'+Number(m[1]??m[2]??m[3])
   if(grade!=='L2'&&grade!=='L3'&&grade!=='L4'&&grade!=='L5')throw Error('滨河大道应为 L2 或 L3，街道为 L3 至 L5')
   put(key,grade)
  }
 }
 for(const [key,name] of [['waterBiome','河面|水面|河流|水体|河道'],['bankBiome','岸带|河岸|岸边|滨河'],['hillBiome','山丘|丘陵|低丘|山地|北丘']] as const){
  const pattern='(?:'+name+')(?:的)?群系(?:改成|调整为|改为|设为|换成|使用|为|=|:)?([a-z0-9_.-]+:[a-z0-9_./-]+|[\\u4e00-\\u9fff]+)'
  for(const m of text.matchAll(new RegExp(pattern,'g'))){
   const biome=biomeNames.get(m[1])
   put(key,biome?'minecraft:'+biome:m[1])
   put('biomes',true)
  }
 }
 if(/(?:不做|不要|关闭|取消|不建|不造)(?:北侧|北边)?(?:低缓)?(?:丘陵|低丘|山丘)/.test(text))put('hills',0)
 if(/(?:不种|取消|关闭|不要|不做)(?:植被|绿化|种树|树木|树)/.test(text))put('trees',0)
 const switches=[['beach','沙滩|缓滩'],['walk','滨河步道|河岸步道|步道'],['biomes','群系']] as const
 for(const [key,terms] of switches){
  const off=new RegExp('(?:不要|取消|关闭|禁用|不建|不修|不画|不改|不做|不设|不留|保留原有)(?:内弯)?(?:'+terms+')','g')
  const rest=text.replace(off,()=>{put(key,false);return ''})
  if(new RegExp('(?:开启|启用|新建|改建|保留|增加|绘制|铺设|留|修|建|和|与)(?:内弯)?(?:'+terms+')').test(rest))put(key,true)
 }
 if(/必须满足|必须建足|不能少建|硬性目标/.test(text))put('required',true)
 if(/允许少建|可以少建|建议目标/.test(text))put('required',false)
 return out
}
