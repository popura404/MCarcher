import {$,escapeHtml as esc,invoke,errorText} from './api'
import {adapterWarnings,installAdapters,type Adapter} from '../world/adapters.cjs'
import {setPacks,type Pack,type Manifest} from '../world/packs.cjs'
import {eraNames} from './estate/spec'
import {blockIndex} from './registry'
import {check,dialog,fail,icon,input,modal,select,field,pair} from './ui'
import {parseSkill,blankSkill,referencedSkills,categories,categoryLabel,modLabel,modTitle,tagSkill,type SkillDoc} from './skills'
import {districtCard,isPreset,presets,presetNames} from './skill-presets'
import {templateScope} from './template-scope'
import {builtInPacks} from './skill-sources'
import {labelFilter,matchesSkill,parseEnabled,refSize} from './skill-access'
import type {Project} from './model'
import type {City} from './districts/projects'

type Shelf=Pack & {docs:SkillDoc[]}
type Snapshot={packs:Pack[],adapters:Adapter[],warnings:string[]}
type ImportResult={source:string,text:string}|{token:string,manifest:Manifest,names:string[],digest?:string,
 replace?:{version:string,digest:string,rollback:boolean}}
const origins={builtin:'随附',external:'外部目录',local:'本机安装',legacy:'旧版规则'}
const builtIn=presets[0]
let groups:Shelf[]=[],personal:SkillDoc[]=[],docs:SkillDoc[]=[],loading:Promise<void>|undefined
let current=builtIn.name,selectedPack=''
const prefKey='map-studio.manually-enabled-presets.v1'
const enabled=new Set<string>(),shared=new Set<string>()
function preferred(){
 try{return parseEnabled(localStorage.getItem(prefKey),presetNames)}
 catch{return new Set<string>()}
}
const published=preferred()
const isShared=(d:SkillDoc)=>(isPreset(d)?published:shared).has(d.name)
function setShared(doc:SkillDoc,state:boolean){
 const target=isPreset(doc)?published:shared
 if(state)target.add(doc.name);else target.delete(doc.name)
 if(isPreset(doc))try{localStorage.setItem(prefKey,JSON.stringify([...published]))}
 catch{fail('本机偏好存储不可用，本次启用状态将在退出后重置。')}
}
export function sharingCounts(){return {presets:published.size,personal:shared.size}}
export function resetSharedSkills(){shared.clear()}
export function resetAssistantSkills(){enabled.clear()}
export const activeSkills=(prompt='')=>referencedSkills(docs,enabled,prompt)
function asCopy(d:SkillDoc,taken:Set<string>){
 let id='',i=0
 do{id=d.name.slice(0,52).replace(/-+$/,'')+'-local'+(++i===1?'':'-'+i)}while(taken.has(id))
 return parseSkill(d.text.replace(/^name:[^\n]*/m,'name: '+id))
}

function reserved(){
 return new Set([...presetNames,...groups.flatMap(g=>g.docs.map(d=>d.name))])
}
function reindex(){
 docs=[...groups.filter(g=>g.enabled).flatMap(g=>g.docs),...personal]
}
export function applyPacks(data:Snapshot){
 const {adapters,packs,warnings}=structuredClone(data)
 installAdapters(adapters,warnings)
 setPacks(packs)
 const old=new Map(docs.map(d=>[d.name,d]))
 groups=packs.map(pack=>({...pack,docs:Object.entries(pack.files).map(([file,text])=>{
  const doc=parseSkill(text)
  const original=presets.find(d=>d.name===doc.name)
  const builtin=pack.origin==='builtin'&&builtInPacks.find(p=>p.manifest.id===pack.manifest.id)
  if(builtin&&Object.hasOwn(builtin.files,file)&&original?.text===doc.text&&file===doc.name+'.md'){
   original.packId=pack.manifest.id
   return original
  }
  doc.packId=pack.manifest.id
  const previous=old.get(doc.name)
  return previous&&!isPreset(previous)&&previous.packId===doc.packId&&previous.text===doc.text?previous:doc
 })}))
 reindex()
 // A modified, disabled, or reinstalled document must never inherit a grant.
 for(const set of [shared,enabled])for(const name of set)if(!docs.some(d=>d===old.get(name)))set.delete(name)
 const previous=published.size
 for(const name of published)if(!docs.some(d=>d.name===name&&isPreset(d)))published.delete(name)
 if(previous!==published.size)try{localStorage.setItem(prefKey,JSON.stringify([...published]))}catch{fail('未能更新本机分享偏好')}
}
export function ensureSkills(){
 if(!loading)loading=invoke<string[]>('skillList').then(texts=>{
  const imported=texts.map(parseSkill),owned=reserved(),ids=new Set([...owned,...imported.map(d=>d.name)])
  if(new Set(imported.map(d=>d.name)).size!==imported.length)throw Error('本机有重名的设计文档')
  personal=imported.map(d=>{
   if(!owned.has(d.name))return d
   const copy=asCopy(d,ids);ids.add(copy.name);return copy
  })
  reindex()
 }).catch(e=>{loading=undefined;throw e})
 return loading
}
type Actions={project:Project,refresh:()=>void,openCity:(key:City)=>Promise<void>,preview:(d:SkillDoc,variant?:string)=>void,assistant:()=>void}
function button(action:string,label:string,ic='',cls=''){
 return '<button type="button" data-skill="'+action+'" class="'+cls+'">'+(ic?icon(ic):'')+esc(label)+'</button>'
}
function templatePicker(doc:SkillDoc){
 if(!doc.variants||!doc.example)return ''
 const entries=Object.entries({'':doc.example,...doc.variants}).map(([id,text])=>{
  const name=districtCard(doc,id)?.title??JSON.parse(text).operations[0].name
  const key=id||'默认'
  return [id,typeof name==='string'&&name.trim()?name.trim().slice(0,24)+' · '+key:key]
 })
 return field('模板',select('skillVariant','',Object.fromEntries(entries)))
}
function gallery(doc:SkillDoc,variant:string){
 const card=districtCard(doc,variant)
 if(!card)return ''
 const {id,era,buildings,roads}=card,title=esc(card.title)
 const count=buildings+' 栋'+(id==='mill'?'及 4 间高跨车间':'')
 const photo=(tail:string,alt:string)=>'<button type="button" data-photo aria-pressed="'+(!tail)+'" title="查看'+alt+'">'+
  '<img src="districts/'+id+tail+'.jpg" width="1620" height="1080" alt="'+title+alt+'"></button>'
 return '<figure class="districtPhotos">'+
  '<figcaption aria-live="polite"><strong>'+title+' · '+era+'</strong><span>'+count+'　'+roads+' 条道路</span></figcaption>'+
  photo('','鸟瞰')+photo('-near','近景')+photo('-street','街景')+'</figure>'
}
function setActive(doc:SkillDoc,state:boolean){
 if(!state){enabled.delete(doc.name);return}
 const next=new Set(enabled).add(doc.name)
 referencedSkills(docs,next,'')
 enabled.add(doc.name)
}
let saving=false
async function save(list:SkillDoc[]){
 if(saving)throw Error('正在保存设计文档')
 saving=true
 try{
  await invoke('saveSkills',{items:list.map(d=>d.text)})
  personal=list;reindex()
 }finally{saving=false}
}

function ruleSource(namespace:string){
 return groups.find(g=>g.rulesLoaded&&g.manifest.namespace===namespace)?.manifest.id
}
// References are hints from the document, not load requirements. Distinguish
// spelling support from actual registrations in the current project.
function materialSummary(doc:SkillDoc,project:Project){
 const catalog=blockIndex(project.catalog?.blocks)
 const rows=doc.ids.map(id=>{
  const block=catalog.get(id)
  const status=!block?'目录未收录':block.blockEntity?'含方块实体':'已收录'
  return {id,status,ok:!!block&&!block.blockEntity}
 })
 const count=rows.filter(r=>r.ok).length
 const tags=doc.mods.map(ns=>{
  const source=ruleSource(ns)
  return esc(ns)+' · '+(!source?'通用规则':source===doc.packId?'已加载材料规则':'采用 '+esc(source)+' 的材料规则')
 })
 return '<section class="skInspect"><h4>当前工程</h4>'+
  (tags.length?'<p>'+tags.join('　')+'</p>':'')+
  (rows.length?'<details><summary>查看引用的方块 ID　'+count+' / '+rows.length+' 项在目录中且无方块实体</summary>'+
   rows.sort((a,b)=>Number(a.ok)-Number(b.ok)).map(r=>'<div><code>'+esc(r.id)+'</code><span>'+r.status+'</span></div>').join('')+'</details>':
   '<p>设计文档中未列出具体方块。</p>')+
  '<small>分享仅允许读取这份文档。提交的设计仍需在地图上复核。</small>'+
  '</section>'
}

function generatorInfo(m:Manifest,digest?:string){
 if(!m.generators)return ''
 return '<section class="skInspect"><h4>参数生成器 · '+m.generators.length+'</h4>'+
  m.generators.map(({id,type,defaults:d})=>'<details><summary>'+esc(id)+' · '+esc(type)+(d.era?' · '+eraNames[d.era]:'')+
   (d.counts?.residential?' · '+d.counts.residential+' 栋':'')+'</summary><pre class="packText">'+
   esc(JSON.stringify(d,null,2))+'</pre></details>').join('')+
  '<p>在规划街区的住宅小区、城市绿化或自动填充中选用相应类型，确认前可修改参数。</p>'+
  (digest?'<small title="'+esc(digest)+'">SHA-256　'+esc(digest.slice(0,16))+'…</small>':'')+'</section>'
}

function packHeader(group:Shelf,project:Project){
 const m=group.manifest,ns=m.namespace
 const registered=ns?(project.catalog?.blocks??[]).filter(b=>b.id.startsWith(ns+':')).length:0
 const other=ns&&!group.rulesLoaded&&ruleSource(ns)
 const status=ns?(group.rulesLoaded?' · 材料规则已加载':' · 材料规则未加载'+(other?'，当前采用 '+esc(other):''))+
  ' · 目录收录 '+registered+' 种方块':''
 return '<section class="packHeader"><div><strong>'+esc(m.title)+'</strong>'+
  '<small>'+[origins[group.origin],m.id,m.version,ns!==m.id?ns:''].filter(Boolean).map(esc).join(' · ')+status+'</small></div>'+
  '<div class="row">'+(group.origin==='local'&&group.digest&&!group.conflict?
   button('upgradePack','更新')+(group.previous?button('rollbackPack','回滚至 '+group.previous.version):''):'')+
  (group.origin==='local'?button('uninstall','卸载','','danger'):'')+
  (group.conflict?'编号冲突':button('togglePack',group.enabled?'停用扩展包':'启用扩展包','',group.enabled?'bordered':'primary'))+'</div></section>'+
  (group.enabled?generatorInfo(m,group.digest):'')+
  (group.enabled&&m.riverPresets?'<section class="skInspect"><h4>河道预设 · '+m.riverPresets.length+'</h4><p>'+
   m.riverPresets.map(e=>esc(e.name)).join('、')+'</p><small>在「河流与水系」的预设库中应用到当前河段。</small></section>':'')
}

function entry(doc:SkillDoc,project:Project){
 const base=isPreset(doc),editable=personal.includes(doc)
 return '<div class="skTitle"><div><small>'+esc(categoryLabel(doc.category))+'　$'+esc(doc.name)+'</small><h3>'+esc(doc.title)+'</h3></div>'+
  '<div class="row">'+button('export','导出','FileOutput')+(editable?button('edit','编辑','PenLine')+button('remove','移除','','danger'):button('clone','创建副本','Copy'))+'</div></div>'+
  '<p class="skDescription">'+esc(doc.description)+'</p>'+
  '<div class="skAccess"><div><label>'+check('skillMCP',isShared(doc))+'启用 MCP 分享</label><small>'+(base?'记住本机选择，跨工程生效':'断开连接或切换工程后停用')+'</small></div>'+
  '<div><label>'+check('skillActive',enabled.has(doc.name))+'内置助手引用</label><small>仅发送设计知识</small></div>'+
  button('assistant','带入 AI 助手','Sparkles','bordered')+'</div>'+
  (doc.example?'<div class="skBar">'+templatePicker(doc)+button('preview','预览到当前工程','Map','primary')+'</div>'+
   '<p id="templateScope" aria-live="polite">'+esc(templateScope(JSON.parse(doc.example)?.operations))+'</p>':'')+
  (districtCard(doc)?'<div class="districtCities"><span>打开示例</span>'+
   button('all','八区全景','Map','bordered')+button('nineties','九十年代','','bordered')+
   button('millennium','千禧年','','bordered')+button('shaded','榕荫路漫游','','bordered')+'</div><article>'+gallery(doc,'')+'</article>':'')+
  materialSummary(doc,project)+
  '<details><summary>设计知识 · '+refSize(doc).toLocaleString('zh-CN')+' 字</summary><div class="packText">'+esc(doc.guide)+'</div></details>'
}

export async function showSkills(actions:Actions){
 await ensureSkills()
 let query='',category='',mod='',filter=''
 function clearFilters(){query=category=mod=filter=''}
 function library(){
  const group=selectedPack?groups.find(g=>g.manifest.id===selectedPack):groups.find(g=>g.docs.some(d=>d.name===current))
  const doc=group?(group.enabled?group.docs.find(d=>d.name===current)??group.docs[0]:undefined):personal.find(d=>d.name===current)??(!selectedPack?docs[0]:undefined)
  current=doc?.name??''
  const selected=group??groups.find(g=>doc&&g.docs.includes(doc))
  selectedPack=selected?.manifest.id??''
  const warnings=adapterWarnings()
  const main='<div id="skillArticle" class="scroll">'+
   (warnings.length?'<details class="warn"><summary>扩展包提示 · '+warnings.length+'</summary>'+warnings.map(w=>'<p>'+esc(w)+'</p>').join('')+'</details>':'')+
   (selected?packHeader(selected,actions.project):'')+
   (doc?entry(doc,actions.project):selected?.enabled&&(selected.manifest.riverPresets||selected.manifest.generators)?'':'<p class="skDescription">'+(selected?.enabled?'这个扩展包只提供材料规则。请在素材面板导入模组资源或 Forge 目录。':
    selected?'扩展包已停用。已保存的工程和方块状态保持不变。':'请导入扩展包，或选择一个扩展包查看详情。')+'</p>')+'</div>'
  const tools='<div class="skCount"><strong id="skillCount"></strong>'+button('clear','清除全部分享与引用')+'</div>'
  const cats=Object.fromEntries([...new Set(docs.map(d=>d.category))].map(k=>[labelFilter(k),categoryLabel(k)]))
  const tags=Object.fromEntries([...new Set(docs.flatMap(d=>d.mods))].map(k=>[labelFilter(k),modTitle(k)]))
  const choose=(key:string,value:string,items:Record<string,string>,title:string)=>
   select(key,value,items).replace('<select ','<select aria-label="'+title+'" ')
  dialog('扩展包','<div id="skillShelf"><section class="skList">'+input('skillSearch',query,'search','placeholder="搜索扩展包、文档或方块" aria-label="搜索扩展包"')+
   pair(choose('skillCategory',category,{'':'全部分类',...cats},'设计分类'),choose('skillMod',mod,{'':'适用范围',vanilla:'通用',modded:'指定模组',...tags,unmarked:'未标注'},'适用范围'))+
   choose('skillFilter',filter,{'':'全部扩展包',shared:'MCP 已分享',ai:'助手已引用',off:'未分享或引用',disabled:'已停用',imported:'本机导入',preset:'随附扩展包'},'状态与来源')+
   '<div id="skillEntries" class="scroll"></div><div class="skTools">'+button('import','导入扩展包','FolderInput','bordered')+
   '<div class="row">'+button('folder','选择文件夹','FolderOpen')+button('new','新建文档','Plus')+'</div>'+
   '<small>可拖入文件夹、ZIP 或 SKILL.md</small></div></section><section class="skMain">'+main+tools+'</section></div>')
  const shelf=$('skillShelf'),search=shelf.querySelector<HTMLInputElement>('[data-field=skillSearch]')!
  function list(){
   const entries=$('skillEntries')
   const render=(docs:SkillDoc[],group?:Shelf)=>{
    const title=group?.manifest.title??'我的设计文档',id=group?.manifest.id
    if(filter==='preset'&&group?.origin!=='builtin'||filter==='imported'&&group?.origin==='builtin'||
       filter==='disabled'&&group?.enabled!==false)return ''
    const hit=[title,id,group?.manifest.namespace,...(group?.manifest.riverPresets??[]).map(e=>e.name),
     ...(group?.manifest.generators??[]).map(g=>g.id+(g.defaults.era?' '+eraNames[g.defaults.era]:''))].join(' ').toLowerCase().includes(query.toLowerCase().trim())
    const rows=docs.filter(d=>matchesSkill(d,hit?'':query,category,mod)&&
     (filter==='ai'?enabled.has(d.name):filter==='shared'?isShared(d):filter==='off'?!enabled.has(d.name)&&!isShared(d):true))
    if(!rows.length&&(!group||!hit||category||mod||['shared','ai','off'].includes(filter)))return ''
    const status=!group?.enabled?'已停用':group.rulesLoaded===false?'规则未加载':group.rulesLoaded?'规则已加载':'已启用'
    const header=group?'<button class="packLink'+(selected===group?' chosen':'')+'" data-pack="'+esc(id)+'" type="button"><b>'+esc(title)+
     '</b><span>'+status+(docs.length?' · '+docs.length:'')+'</span></button>':'<h4>'+title+'</h4>'
    return header+rows.map(d=>{
     const state=[isShared(d)?'MCP':'',enabled.has(d.name)?'助手':''].filter(Boolean).join(' · ')
     return '<button type="button" class="skEntry '+(doc===d?'chosen':'')+'" data-doc="'+d.name+'" aria-pressed="'+(doc===d)+'"><strong>'+esc(d.title)+'</strong><small><span>'+esc(modLabel(d))+'</span><em class="'+(state?'live':'')+'">'+(state||'未分享')+'</em></small></button>'
    }).join('')
   }
   entries.innerHTML=groups.map(g=>render(g.enabled?g.docs:[],g)).join('')+render(personal)||
    '<p>没有符合条件的扩展包。</p>'+button('clearFilters','清除筛选','RefreshCw')
   const size=docs.reduce((sum,d)=>sum+(enabled.has(d.name)?refSize(d):0),0)
   $('skillCount').textContent='已启用 '+groups.filter(g=>g.enabled).length+' / '+groups.length+'　MCP '+docs.filter(isShared).length+' 份　助手 '+enabled.size+' / 4 · '+size.toLocaleString('zh-CN')+' 字'
   shelf.querySelector<HTMLButtonElement>('[data-skill=clear]')!.disabled=!enabled.size&&!docs.some(isShared)
  }
  list()
  ;(shelf.querySelector('.skEntry.chosen')??shelf.querySelector('.packLink.chosen'))?.scrollIntoView({block:'nearest'})
  search.oninput=()=>{query=search.value;list()}
  const pick=(key:string)=>shelf.querySelector<HTMLSelectElement>('[data-field="'+key+'"]')!
  pick('skillCategory').onchange=()=>{category=pick('skillCategory').value;list()}
  pick('skillMod').onchange=()=>{mod=pick('skillMod').value;list()}
  pick('skillFilter').onchange=()=>{filter=pick('skillFilter').value;list()}
  const variant=shelf.querySelector<HTMLSelectElement>('[data-field=skillVariant]')
  if(variant&&doc)variant.onchange=()=>{
   $('templateScope').textContent=templateScope(JSON.parse(doc.variants?.[variant.value]??doc.example!)?.operations)
   if(districtCard(doc))shelf.querySelector('#skillArticle article')!.innerHTML=gallery(doc,variant.value)
  }
  if(doc){
   const toggle=shelf.querySelector<HTMLInputElement>('[data-field=skillActive]')!
   const share=shelf.querySelector<HTMLInputElement>('[data-field=skillMCP]')!
   toggle.onchange=()=>{
    try{setActive(doc,toggle.checked);list();$('dialogError').textContent=''}
    catch(e){toggle.checked=!toggle.checked;fail(e)}
   }
   share.onchange=()=>{setShared(doc,share.checked);list()}
  }
  async function change(action:string,id:string,options={}){
   const state=await invoke<Snapshot>('changePack',{action,id,...options})
   applyPacks(state);actions.refresh()
   selectedPack=action==='remove'?'':id
   current=''
   clearFilters()
   if(modal.open)library()
  }
  function imported(file:ImportResult|null,error?:string){
   if(!shelf.isConnected||!modal.open)return
   if(error){fail(Error(error));return}
   if(!file)return
   if('token' in file){
    const {manifest:m,token,names,replace}=file
    const action=replace?(replace.rollback?'回滚':'更新'):'安装'
    const affected=actions.project.estates?.filter(r=>r.spec.estate.generator?.ref.startsWith(m.id+'/'))??[]
    const other=[...actions.project.streets??[],...actions.project.landscapes??[],...actions.project.fills??[]]
     .filter(r=>r.parameterPack?.ref.startsWith(m.id+'/'))
    const previous=groups.find(p=>p.manifest.id===m.id)?.manifest.generators??[]
    const changes=(m.generators??[]).flatMap(g=>{
     const old=previous.find(item=>item.id===g.id)
     return !old?['新增 '+g.id]:old.type!==g.type||JSON.stringify(old.defaults)!==JSON.stringify(g.defaults)?['修改 '+g.id]:[]
    })
    for(const g of previous)if(!m.generators?.some(item=>item.id===g.id))changes.push('移除 '+g.id)
    const impact=replace?'<p>当前版本 '+esc(replace.version)+' · '+esc(replace.digest.slice(0,12))+'… → '+
     esc(m.version??'')+' · '+esc(file.digest!.slice(0,12))+'…</p><p>'+esc(changes.join('、')||'生成器参数未变化')+
     '</p><p>当前工程引用此包的小区 '+affected.length+' 个'+
     (affected.length?' · '+affected.map(r=>esc(r.spec.estate.key)).join('、'):'')+
     '，绿化及填充记录 '+other.length+' 条'+
     '。已有建筑会保留。版本或摘要不符时，旧候选不能确认，原址重算需恢复对应版本。</p>':''
    dialog(action+'扩展包','<h3>'+esc(m.title)+'</h3><p>'+esc(m.id)+(m.version?' · '+esc(m.version):'')+'</p>'+impact+
     generatorInfo(m,file.digest)+
     (m.namespace?'<p>材料规则　'+esc(m.namespace)+'</p>':'')+
     (m.riverPresets?'<p>河道预设　'+m.riverPresets.map(e=>esc(e.name)).join('、')+'</p>':'')+
     (names.length?'<p>设计文档　'+names.map(esc).join('、')+'</p>':'')+
     (replace?'<p>保留当前启用状态和一个上次版本。独立服务重新启动后读取新清单。</p>':
      '<p>安装后启用本机副本。文档默认不向 MCP 分享，也不会自动引用。</p>'),action,()=>change(replace?'replace':'install',m.id,{token}),button('back','返回扩展包'))
    back();return
   }
   let {text,source}=file
   try{
    const item=parseSkill(text)
    if(reserved().has(item.name)){
     text=asCopy(item,new Set([...reserved(),...docs.map(d=>d.name)])).text
     source+=' · 已为本机副本改名'
    }
   }catch{}
   editor(text,source)
  }
  window.studio.listenPack(imported)
  async function handle(action:string){
   if(action==='clearFilters'){clearFilters();library();return}
   if(action==='clear'){
    published.clear();shared.clear();enabled.clear()
    try{localStorage.removeItem(prefKey)}catch{fail('仅清除了本次会话的启用状态')}
    library();return
   }
   if(action==='import'||action==='folder'){
    imported(await invoke<ImportResult|null>('importSkill',{folder:action==='folder'}));return
   }
   if(action==='new'){editor(blankSkill,'新建设计文档');return}
   if((action==='upgradePack'||action==='rollbackPack')&&selected){
    imported(await invoke<ImportResult|null>('importSkill',{replaceId:selected.manifest.id,rollback:action==='rollbackPack'}));return
   }
   if(action==='togglePack'&&selected)return change('toggle',selected.manifest.id,{enabled:!selected.enabled})
   if(action==='uninstall'&&selected?.origin==='local'){
    dialog('卸载扩展包','<p>移除“'+esc(selected.manifest.title)+'”的本机安装副本和分享设置。原始文件及已有工程保持不变。</p>',
     '卸载',()=>change('remove',selected.manifest.id),button('back','返回扩展包'))
    back();return
   }
   if(!doc)return
   if((action==='all'||action==='nineties'||action==='millennium'||action==='shaded')&&districtCard(doc))return actions.openCity(action)
   if(action==='clone'){editor(asCopy(doc,new Set([...reserved(),...docs.map(d=>d.name)])).text,'文档副本');return}
   if(action==='assistant'){setActive(doc,true);actions.assistant();return}
   if(action==='preview'){actions.preview(doc,variant?.value||undefined);return}
   if(action==='export'){
    const result=await invoke('exportSkill',{name:doc.name,text:doc.text})
    if(result&&shelf.isConnected)$('dialogError').textContent='已导出 '+result
    return
   }
   if(action==='edit'&&personal.includes(doc))editor(doc.text,doc.name,doc)
   if(action==='remove'&&personal.includes(doc))confirmRemove(doc)
  }
  shelf.onclick=e=>{
   const target=(e.target as Element).closest<HTMLButtonElement>('button')
   if(target?.hasAttribute('data-photo')){
    for(const b of shelf.querySelectorAll('[data-photo]'))b.setAttribute('aria-pressed',String(b===target))
    return
   }
   if(target?.dataset.pack){selectedPack=target.dataset.pack;current='';library();return}
   if(target?.dataset.doc){selectedPack='';current=target.dataset.doc;library();return}
   const action=target?.dataset.skill
   if(!target||!action)return
   $('dialogError').textContent=''
   target.disabled=true
   void handle(action).catch(fail).finally(()=>{target.disabled=action==='clear'&&!enabled.size&&!docs.some(isShared)})
  }
 }
 function confirmRemove(doc:SkillDoc){
  dialog('从扩展包移除','<p>移除“'+esc(doc.title)+'”的本机副本。原始导入文件和已有设计都会保留。</p>','移除',async()=>{
   await save(personal.filter(d=>d!==doc))
   enabled.delete(doc.name);shared.delete(doc.name);current=builtIn.name;selectedPack='';clearFilters();library()
  },button('back','返回扩展包'))
  back()
 }
 function back(){
  modal.querySelector<HTMLButtonElement>('[data-skill=back]')!.onclick=library
 }
 function editor(text:string,source:string,old?:SkillDoc){
  const options=(values:string[])=>Array.from(new Set(values)).map(v=>'<option value="'+esc(v)+'"></option>').join('')
  const tags=pair(field('设计分类',input('authorCategory','','text','placeholder="自定分类" maxlength="32" list="categoryHints"'),true),
    field('适用范围',input('authorMods','','text','placeholder="通用，或多个模组名用逗号分隔" list="modHints"'),true))+
   '<datalist id="categoryHints">'+options([...Object.values(categories),...docs.map(d=>categoryLabel(d.category))])+'</datalist>'+
   '<datalist id="modHints">'+options(['通用','未标注',...docs.flatMap(d=>d.mods)])+'</datalist>'+
   '<small>标签由作者指定，留空即未标注。多个模组用逗号分隔。更改标签会同步到下方文档。</small>'
  dialog(old?'编辑设计文档':'导入设计文档','<div id="skillEditor"><p>'+esc(source)+' · 保存到本机。启用分享或引用前请先检查内容。</p>'+tags+
   '<textarea aria-label="设计文档正文" data-field="skillText" spellcheck="false">'+esc(text)+'</textarea><div id="skillCheck"></div>'+
   '<label class="row" id="overwriteSkill" hidden>'+check('replaceSkill',false)+'更新同名文档，原文将被替换</label></div>',
   old?'保存修订':'保存到扩展包',async()=>{
    const item=parseSkill(contents()),same=docs.find(d=>d.name===item.name)
    if(reserved().has(item.name))throw Error('扩展包已占用此编号。请更改 name 后再导入。')
    if(old&&same&&same!==old)throw Error('该名称已有其他文档，请更换 name')
    if(!old&&same&&!replace.checked)throw Error('要替换这份同名文档，请先勾选更新')
    const prev=old||same
    await save(prev?personal.map(d=>d===prev?item:d):[...personal,item])
    if(prev){enabled.delete(prev.name);shared.delete(prev.name)}
    current=item.name;selectedPack='';clearFilters();library()
   },button('back','返回扩展包'))
  back()
  const area=modal.querySelector<HTMLTextAreaElement>('[data-field=skillText]')!
  const replace=modal.querySelector<HTMLInputElement>('[data-field=replaceSkill]')!
  const cat=modal.querySelector<HTMLInputElement>('[data-field=authorCategory]')!
  const mods=modal.querySelector<HTMLInputElement>('[data-field=authorMods]')!
  let tagging=false
  const contents=()=>tagging?tagSkill(area.value,cat.value,mods.value):area.value
  const update=()=>{
   const status=$('skillCheck')
   $('overwriteSkill').hidden=true;replace.checked=false
   $('dialogError').textContent=''
   try{
    const item=parseSkill(contents())
    if(!tagging){
     cat.value=item.category==='other'?'':categoryLabel(item.category)
     mods.value=item.scope==='general'?'通用':item.mods.join(', ')
    }
    const same=docs.find(d=>d.name===item.name)
    if(reserved().has(item.name))throw Error('该名称已被扩展包使用。请为副本更改 name。')
    $('overwriteSkill').hidden=!!old||!same
    status.className='ok'
    status.textContent=categoryLabel(item.category)+' · '+modLabel(item)+' · '+item.title+' · $'+item.name+(item.example?' · 含模板':'')+' · '+item.description
   }catch(e){status.className='warn';status.textContent=errorText(e)}
  }
  cat.oninput=mods.oninput=()=>{
   tagging=true
   try{area.value=contents()}catch{}
   update()
  }
  area.oninput=()=>{tagging=false;update()}
  update()
 }
 library()
}
export async function availableSkills(){
 await ensureSkills()
 return docs.filter(isShared)
}
