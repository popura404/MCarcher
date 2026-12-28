'use strict'

// All rules are data. No expressions, renderer markup or executable callbacks.
// Keep this module browser-compatible: only a host can read files.
const {propertyPair,validValue}=require('./state-properties.cjs')
const format='mcarcher-adapter-1'
const key=/^[a-z0-9_]{1,64}$/
const local=/^[a-z0-9_][a-z0-9_./-]{0,191}$/
const ns=/^[a-z0-9_][a-z0-9_.-]{0,63}$/
const skill=/^[a-z0-9]+(?:-[a-z0-9]+)*$/
const own=(o,k)=>o&&Object.hasOwn(o,k)?o[k]:undefined
const safe=k=>!['__proto__','constructor','prototype'].includes(k)
const pathOK=s=>typeof s==='string'&&local.test(s)&&!s.split('/').some(p=>!p||p==='.'||p==='..')
const identifier=s=>typeof s==='string'&&ns.test(s)&&safe(s)
function check(ok,field){
 if(!ok)throw Error('适配包字段无效或重复 · '+field)
}
function record(value,name,fields){
 check(value&&typeof value==='object'&&!Array.isArray(value)&&Object.getPrototypeOf(value)===Object.prototype,name)
 for(const k of Object.keys(value))check(safe(k)&&(!fields||fields.includes(k)),name+'.'+k.slice(0,64))
}
function label(s,field){
 check(typeof s==='string'&&s.trim()===s&&s.length>0&&s.length<=100&&!/[<>\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/u.test(s),field)
}
function word(s,field){
 check(typeof s==='string'&&key.test(s)&&safe(s),field)
}
function list(values,field,max,nonempty=false){
 check(Array.isArray(values)&&values.length<=max&&(!nonempty||values.length>0),field)
 return values
}
function entries(map,field,max=64){
 record(map,field)
 const rows=Object.entries(map)
 check(rows.length>0&&rows.length<=max,field)
 return rows
}
function block(s,field){
 const p=typeof s==='string'&&s.split(':')
 check(p&&p.length===2&&identifier(p[0])&&pathOK(p[1]),field)
}
function stateKey(text){
 const keys=new Set()
 check(text.length<=512,'repairHints')
 for(const pair of text.split(',')){
  const p=propertyPair(pair)
  check(p&&safe(p[0])&&!keys.has(p[0]),'repairHints')
  keys.add(p[0])
 }
}
function namingRule(value,namespace){
 record(value,'naming',['templates','materials','templateKind','materialKind','trim','testSuffix','combinePairs','listField','kindField','idField','labelType'])
 for(const k of ['templates','materials']){
  if(k==='materials'&&value[k]===undefined)continue
  const path=value[k]
  check(pathOK(path)&&path.startsWith('data/'+namespace+'/')&&path.endsWith('.json'),'naming.'+k)
 }
 for(const field of ['templateKind','materialKind','testSuffix','listField','kindField','idField','labelType']){
  if(value[field]===undefined&&field!=='templateKind'&&field!=='materialKind')continue
  word(value[field],'naming.'+field)
 }
 if(value.trim!=='')label(value.trim,'naming.trim')
 if(value.combinePairs!==undefined)check(typeof value.combinePairs==='boolean','naming.combinePairs')
}
function variantRule(rule){
 record(rule,'variants',['prefix','defaults','repairHints','properties'])
 check(pathOK(rule.prefix)&&(rule.defaults||rule.repairHints||rule.properties),'variants.prefix')
 if(rule.defaults!==undefined)for(const [k,v] of entries(rule.defaults,'defaults',16)){
  word(k,'defaults')
  check(validValue(v,64),'defaults.'+k)
 }
 if(rule.repairHints!==undefined)for(const [from,to] of entries(rule.repairHints,'repairHints')){
  check(typeof to==='string','repairHints')
  stateKey(from)
  stateKey(to)
 }
 if(rule.properties!==undefined)for(const [k,p] of entries(rule.properties,'properties')){
  word(k,'properties')
  record(p,'properties.'+k,['label','values'])
  label(p.label,k+'.label')
  for(const [id,s] of entries(p.values,k+'.values',128)){
   check(validValue(id,64),k+'.values')
   label(s,k+'.values')
  }
 }
}
function sceneRule(rule){
 record(rule,'lessons',['name','example','requires','architecture','title'])
 const f=rule.example
 label(f,'example')
 check(!/[\\/:*?"|]/.test(f)&&/^[^\.].*\.mcs$/i.test(f)&&!(/^(con|prn|aux|nul|com\d|lpt\d)\./i.test(f)),'example')
 if(rule.title!==undefined)label(rule.title,'title')
 if(rule.architecture!==undefined)check(typeof rule.architecture==='boolean','architecture')
 for(const id of list(rule.requires,'requires',64))block(id,'requires')
}
function roadRule(rule){
 const ids=['asphalt','stripe','arrow','fence','center']
 record(rule,'roadLessons',['name',...ids,'sidewalk','position','facing','surfaceLabel','joins','directions','default'])
 for(const k of ids)block(rule[k],k)
 for(const id of list(rule.sidewalk,'sidewalk',32,true))block(id,'sidewalk')
 if(rule.default!==undefined)check(typeof rule.default==='boolean','default')
 if(rule.surfaceLabel!==undefined)label(rule.surfaceLabel,'surfaceLabel')
 word(rule.position,'position')
 word(rule.facing,'facing')
 for(const [k,keys] of [['joins',['none','left','middle','right']],['directions',['north','south','west','east']]]){
  if(rule[k]===undefined)continue
  record(rule[k],k,keys)
  for(const token of keys)check(validValue(rule[k][token],64),k+'.'+token)
  check(new Set(Object.values(rule[k])).size===keys.length,k)
 }
}
function validateAdapter(pack){
 record(pack,'adapter',['format','namespace','title','versions','aliases','keywords','suggestions','variants','naming','lessons','roadLessons'])
 check(pack.format===format,'format')
 check(identifier(pack.namespace)&&pack.namespace!=='minecraft','namespace')
 label(pack.title,'title')
 if(pack.versions!==undefined)for(const v of list(pack.versions,'versions',32,true)){
  check(typeof v==='string'&&/^[\w.+-]{1,64}$/.test(v),'versions')
 }
 if(pack.aliases!==undefined)for(const v of list(pack.aliases,'aliases',32))label(v,'aliases')
 if(pack.keywords!==undefined)for(const [id,values] of entries(pack.keywords,'keywords',4096)){
  check(pathOK(id),'keywords')
  for(const v of list(values,'keywords',16,true))label(v,'keywords')
 }
 if(pack.suggestions!==undefined)for(const [s,values] of entries(pack.suggestions,'suggestions',256)){
  label(s,'suggestions')
  for(const v of list(values,'suggestions',16,true))check(pathOK(v),'suggestions')
 }
 if(pack.naming!==undefined)namingRule(pack.naming,pack.namespace)
 for(const [field,validate] of [['variants',variantRule],['lessons',sceneRule],['roadLessons',roadRule]]){
  if(pack[field]===undefined)continue
  const seen=new Set()
  for(const rule of list(pack[field],field,64)){
   validate(rule)
   const id=field==='variants'?rule.prefix:rule.name
   if(field!=='variants')check(typeof id==='string'&&id.length<=64&&skill.test(id),'name')
   check(!seen.has(id),field+'.'+id)
   seen.add(id)
  }
 }
 return pack
}

function freeze(value){
 if(value&&typeof value==='object'){
  for(const v of Object.values(value))freeze(v)
  Object.freeze(value)
 }
 return value
}

let active
function installAdapters(input,issues=[]){
 check(Array.isArray(issues)&&issues.every(v=>typeof v==='string'),'warnings')
 const packs=list(input,'adapters',128).map(p=>structuredClone(validateAdapter(p)))
 const byNamespace=new Map(),byLesson=new Map(),scenes=new Map(),roads=new Map()
 for(const pack of packs){
  const ns=pack.namespace
  check(!byNamespace.has(ns),'namespace.'+ns)
  pack.variants?.sort((a,b)=>b.prefix.length-a.prefix.length)
  byNamespace.set(ns,pack)
  for(const [rules,target] of [[pack.lessons,scenes],[pack.roadLessons,roads]]){
   for(const rule of rules??[]){
    check(!byLesson.has(rule.name)||byLesson.get(rule.name)===pack,'name.'+rule.name)
    byLesson.set(rule.name,pack)
    target.set(rule.name,rule)
   }
  }
 }
 warnings=issues.slice()
 const defaults=[...roads.values()].filter(r=>r.default)
 if(defaults.length>1)warnings.push('多份适配包指定默认道路检查，使用 '+defaults[0].name)
 active={packs:freeze(packs),byNamespace,byLesson,scenes,roads,defaultRoad:defaults[0]??roads.values().next().value}
}
function adapterList(){return active.packs}
function getAdapter(namespace){return active.byNamespace.get(namespace)}
function lessonPack(name){return active.byLesson.get(name)}
function lessonScene(name){return active.scenes.get(name)}
function roadLesson(name){return name===undefined?active.defaultRoad:active.roads.get(name)}
function variantRuleFor(id){
 const at=id.indexOf(':')
 if(at<1)return
 const rules=getAdapter(id.slice(0,at))?.variants
 return rules?.find(rule=>id.startsWith(rule.prefix,at+1))
}
function propertyDisplay(id,key){
 return own(variantRuleFor(id)?.properties,key)
}
function previewHint(id,hint){
 if(id.includes('['))return id
 if(!hint)return id
 if(hint.startsWith(id+'[')&&hint.endsWith(']')){
  const repair=own(variantRuleFor(id)?.repairHints,hint.slice(id.length+1,-1))
  if(repair)return id+'['+repair+']'
 }
 return hint
}

// Only a complete selector present in this archive may supply missing values.
// Never merge mutually exclusive selectors, or replace an explicit property.
function variantDefaults(id,props,variants){
 if(!variants||typeof variants!=='object'||Array.isArray(variants))return
 const defaults=variantRuleFor(id)?.defaults
 if(!defaults||Object.keys(defaults).every(k=>props.has(k)))return
 const target=new Map(Object.entries(defaults))
 // A state can include e.g. waterlogged even if this model never selects it.
 for(const [k,v] of props)if(target.has(k))target.set(k,v)
 next:for(const selector of Object.keys(variants)){
  if(!selector||selector.length>1024)continue
  const parts=selector.split(',')
  if(parts.length!==target.size)continue
  const seen=new Set()
  for(const part of parts){
   const pair=propertyPair(part)
   if(!pair||seen.has(pair[0])||target.get(pair[0])!==pair[1])continue next
   seen.add(pair[0])
  }
  return Object.fromEntries(target)
 }
}

// File-backed hosts resolve packs beside this module (or beside dist/ in
// a bundled server). Sandboxed renderers only accept host-supplied data.
let warnings=[]
if(typeof MCARCHER_RENDERER!=='undefined')installAdapters([])
else if(typeof MCARCHER_SERVER!=='undefined'||typeof __dirname==='string'&&typeof process!=='undefined'&&process.versions?.node){
 const snapshot=require('./adapter-files.cjs').readAdapters(__dirname,process.env.MCARCHER_ADAPTER_DIR,validateAdapter)
 installAdapters(snapshot.packs,snapshot.warnings)
}else installAdapters(require('../adapters/index.cjs'))
function adapterWarnings(){return [...warnings]}
function adapterSummary(){
 return {namespaces:active.packs.map(p=>p.namespace),warnings:warnings.length}
}
module.exports={adapterSummary,adapterWarnings,validateAdapter,installAdapters,adapterList,getAdapter,lessonPack,lessonScene,roadLesson,
 propertyDisplay,previewHint,variantDefaults}
