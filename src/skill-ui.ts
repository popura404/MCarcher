import {$,escapeHtml as esc,invoke,errorText} from './api'
import {adapterWarnings,getAdapter} from '../world/adapters.cjs'
import {blockIndex} from './registry'
import {check,dialog,fail,icon,input,modal,select,field,pair} from './ui'
import {parseSkill,blankSkill,referencedSkills,categories,categoryLabel,modLabel,modTitle,tagSkill,type SkillDoc} from './skills'
import {lessonMarkup,streetPlan} from './skill-markup'
import {architectureLesson,districtCard,isPreset,presets,presetNames,sampleScene,roadExercise} from './skill-presets'
import {labelFilter,matchesSkill,parseEnabled,refSize} from './skill-access'
import type {Project} from './model'
import type {City} from './districts/projects'
import {checkRoadLesson} from './road-lesson'
import {auditBuilding} from './building-audit'

const builtIn=presets[0]
let docs=[...presets],loading:Promise<void>|undefined
let current=builtIn.name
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
export function ensureSkills(){
 if(!loading)loading=invoke<string[]>('skillList').then(texts=>{
  const imported=texts.map(parseSkill),ids=new Set([...presetNames,...imported.map(d=>d.name)])
  if(new Set(imported.map(d=>d.name)).size!==imported.length)throw Error('本机技能库中有重名的文档')
  docs=[...presets,...imported.map(d=>{
   if(!presetNames.has(d.name))return d
   // Preserve local copies if an upgrade adds a preset by the same name.
   const copy=asCopy(d,ids);ids.add(copy.name);return copy
  })]
 }).catch(e=>{loading=undefined;throw e})
 return loading
}
function button(action:string,label:string,ic='',cls=''){
 return '<button type="button" data-skill="'+action+'" class="'+cls+'">'+(ic?icon(ic):'')+esc(label)+'</button>'
}
type Actions={project:Project,selected:string,hasExample:boolean|((doc:SkillDoc)=>boolean),practice:(d:SkillDoc,variant?:string)=>Promise<void>,openCity:(key:City)=>Promise<void>,preview:(d:SkillDoc,variant?:string)=>void,assistant:()=>void}
function templatePicker(doc:SkillDoc){
 if(!doc.variants||!doc.example)return ''
 const entries=Object.entries({'':doc.example,...doc.variants}).map(([id,text])=>{
  const name=districtCard(doc,id)?.title??JSON.parse(text).operations[0].name
  const key=id||'默认'
  return [id,typeof name==='string'&&name.trim()?name.trim().slice(0,24)+' · '+key:key]
 })
 return field('模板',select('skillVariant','',Object.fromEntries(entries)))
}
function lessonArticle(doc:SkillDoc,variant:string){
 const guide=lessonMarkup(doc.body,variant)
 const card=districtCard(doc,variant)
 if(!card)return guide
 const {id,era,buildings,roads}=card,title=esc(card.title)
 const count=buildings+' 栋'+(id==='mill'?'及 4 间高跨车间':'')
 const photo=(tail:string,alt:string)=>'<button type="button" data-photo aria-pressed="'+(!tail)+'" title="查看'+alt+'">'+
  '<img src="districts/'+id+tail+'.jpg" width="1620" height="1080" alt="'+title+alt+'"></button>'
 return '<figure class="districtPhotos">'+
  '<figcaption aria-live="polite"><strong>'+title+' · '+era+'</strong><span>'+count+'　'+roads+' 条道路</span></figcaption>'+
  photo('','鸟瞰')+photo('-near','近景')+photo('-street','街景')+'</figure>'+guide
}
function setActive(doc:SkillDoc,state:boolean){
 if(!state){enabled.delete(doc.name);return}
 const next=new Set(enabled).add(doc.name)
 referencedSkills(docs,next,'')
 enabled.add(doc.name)
}
let saving=false
async function save(list:SkillDoc[]){
 if(saving)throw Error('正在保存技能库')
 saving=true
 try{
  await invoke('saveSkills',{items:list.filter(d=>!isPreset(d)).map(d=>d.text)})
  docs=list
 }finally{saving=false}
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
 const tags=doc.mods.map(ns=>esc(ns)+' · '+(getAdapter(ns)?'已加载适配包':'通用规则'))
 const warnings=adapterWarnings()
 return '<section class="skInspect"><h4>当前工程</h4>'+
  (tags.length?'<p>'+tags.join('　')+'</p>':'')+
  (rows.length?'<details><summary>查看引用的方块 ID　'+count+' / '+rows.length+' 项在目录中且无方块实体</summary>'+
   rows.sort((a,b)=>Number(a.ok)-Number(b.ok)).map(r=>'<div><code>'+esc(r.id)+'</code><span>'+r.status+'</span></div>').join('')+'</details>':
   '<p>技能说明中未列出具体方块。</p>')+
  '<small>分享后，AI 工具可以读取本技能。提交的设计仍需你在地图上复核。</small>'+
  (warnings.length?'<details><summary>适配包提示 · '+warnings.length+'</summary>'+warnings.map(w=>'<p>'+esc(w)+'</p>').join('')+'</details>':'')+
  '</section>'
}

export async function showSkills(actions:Actions){
 await ensureSkills()
 let query='',category='',mod='',filter=''
 function clearFilters(){query=category=mod=filter=''}
 function library(){
  const doc=docs.find(s=>s.name===current)??builtIn
  current=doc.name
  const base=isPreset(doc),road=roadExercise(doc),canCheck=road||architectureLesson(doc)
  const sample=doc.example!==undefined,active=enabled.has(doc.name)
  const practice=sample&&(sampleScene(doc)
   ?(typeof actions.hasExample==='function'?actions.hasExample(doc):actions.hasExample)
   :base&&doc.scope!=='modded')
  const facts=districtCard(doc)?
   '<div class="districtCities"><span>打开连片工程</span>'+
    button('all','八区全景','Map','bordered')+button('nineties','九十年代','','bordered')+
    button('millennium','千禧年','','bordered')+'</div>':
   '<div class="skFacts"><span>'+icon('Library')+esc(categoryLabel(doc.category))+'</span><span>'+icon('Boxes')+esc(modLabel(doc))+'</span><span title="仅统计说明和指南。启用 MCP 分享后，客户端也可以单独读取练习 JSON。">'+icon('BookOpen')+'指南 '+refSize(doc).toLocaleString('zh-CN')+' 字</span></div>'
  const lesson='<div id="skillArticle" class="scroll"><div class="skTitle"><div><small>'+(base?'内置预设':'本机导入')+'　$'+esc(doc.name)+'</small><h3>'+esc(doc.title)+'</h3></div>'+
   '<div class="row">'+button('export','导出','FileOutput')+(base?button('clone','创建副本','Copy'):button('edit','编辑','PenLine')+button('remove','移除','','danger'))+'</div></div>'+
   facts+'<p class="skDescription">'+esc(doc.description)+'</p>'+
   '<div class="skAccess"><div><label>'+check('skillMCP',isShared(doc))+'启用 MCP 分享</label><small>'+(base?'记住本机选择，跨工程生效':'断开连接或切换工程后停用')+'</small></div>'+
   '<div><label>'+check('skillActive',active)+'内置助手引用</label><small>仅附说明与指南</small></div>'+
   button('assistant','带入 AI 助手','Sparkles','bordered')+'</div>'+
   materialSummary(doc,actions.project)+
   '<div id="skillAudit" aria-live="polite"></div>'+
   '<details class="skMore"'+(districtCard(doc)?' open':'')+'><summary>'+(sample?'查看指南与示例':'查看完整指南')+'</summary>'+
   (sample||canCheck?'<div class="skBar">'+templatePicker(doc)+
    (canCheck?button('audit',road?'检查练习':'检查建筑','ShieldCheck','bordered'):'')+
    (sample?button('preview','预览到当前工程','','bordered'):'')+
    (practice?button('practice','进入练习场',road?'Route':'Building2'):'')+'</div>':'')+
   (road?streetPlan():'')+'<article>'+lessonArticle(doc,'')+'</article></details></div>'
  const tools='<div class="skCount"><strong id="skillCount"></strong>'+button('clear','全部停用')+'</div>'
  const cats=Object.fromEntries([...new Set([...Object.keys(categories),...docs.map(d=>d.category)])].map(k=>[labelFilter(k),categoryLabel(k)]))
  const tags=Object.fromEntries([...new Set(docs.flatMap(d=>d.mods))].map(k=>[labelFilter(k),modTitle(k)]))
  const choose=(key:string,value:string,items:Record<string,string>,title:string)=>
   select(key,value,items).replace('<select ','<select aria-label="'+title+'" ')
  dialog('AI 技能','<div id="skillShelf"><section class="skList">'+input('skillSearch',query,'search','placeholder="搜索技能、模组或方块" aria-label="搜索技能"')+
   pair(choose('skillCategory',category,{'':'全部分类',...cats},'设计分类'),choose('skillMod',mod,{'':'适用范围',vanilla:'通用',modded:'指定模组',...tags,unmarked:'未标注'},'作者标注的适用范围'))+
   choose('skillFilter',filter,{'':'全部状态',shared:'MCP 已启用',ai:'助手已引用',off:'均未启用',imported:'本机导入',preset:'内置预设'},'状态与来源')+
   '<div id="skillEntries" class="scroll"></div><div class="skTools">'+button('import','导入 Skill','FolderInput','bordered')+
   '<div class="row">'+button('folder','导入目录','FolderOpen')+button('new','新建','Plus')+'</div>'+
   '<small>MCP 分享与内置助手引用独立设置。</small></div></section><section class="skMain">'+lesson+tools+'</section></div>')
  const shelf=$('skillShelf'),search=shelf.querySelector<HTMLInputElement>('[data-field=skillSearch]')!
  const toggle=shelf.querySelector<HTMLInputElement>('[data-field=skillActive]')!
  const share=shelf.querySelector<HTMLInputElement>('[data-field=skillMCP]')!
  function list(){
   const entries=$('skillEntries')
   const chosen=docs.filter(d=>matchesSkill(d,query,category,mod)&&
    (filter==='ai'?enabled.has(d.name):filter==='shared'?isShared(d):filter==='off'?!enabled.has(d.name)&&!isShared(d):
     filter==='imported'?!isPreset(d):filter==='preset'?isPreset(d):true))
   const sections=new Map<string,string[]>()
   for(const d of chosen){
    const items=sections.get(d.category)??[]
    const state=[isShared(d)?'MCP':'',enabled.has(d.name)?'助手':''].filter(Boolean).join(' · ')
    items.push('<button type="button" class="skEntry '+(doc===d?'chosen':'')+'" data-doc="'+d.name+'" aria-pressed="'+(doc===d)+'"><strong>'+esc(d.title)+'</strong><small><span title="'+esc(modLabel(d))+'">'+esc(modLabel(d))+'</span><em class="'+(state?'live':'')+'">'+(state||'未启用')+'</em></small></button>')
    sections.set(d.category,items)
   }
   entries.innerHTML=Array.from(sections,([k,items])=>'<h4>'+esc(categoryLabel(k))+'<span>'+items.length+'</span></h4>'+items.join('')).join('')||
    '<p>没有符合条件的技能。</p>'+button('clearFilters','清除筛选','RefreshCw')
   entries.querySelector('.chosen')?.scrollIntoView({block:'nearest'})
   const size=docs.reduce((sum,d)=>sum+(enabled.has(d.name)?refSize(d):0),0)
   $('skillCount').textContent='MCP '+docs.filter(isShared).length+' 份　助手 '+enabled.size+' / 4 · '+size.toLocaleString('zh-CN')+' 字'
   shelf.querySelector<HTMLButtonElement>('[data-skill=clear]')!.disabled=!enabled.size&&!docs.some(isShared)
  }
  list()
  search.oninput=()=>{query=search.value;list()}
  const pick=(key:string)=>shelf.querySelector<HTMLSelectElement>('[data-field="'+key+'"]')!
  pick('skillCategory').onchange=()=>{category=pick('skillCategory').value;list()}
  pick('skillMod').onchange=()=>{mod=pick('skillMod').value;list()}
  pick('skillFilter').onchange=()=>{filter=pick('skillFilter').value;list()}
  const variant=shelf.querySelector<HTMLSelectElement>('[data-field=skillVariant]')
  if(variant)variant.onchange=()=>{
   shelf.querySelector('#skillArticle article')!.innerHTML=lessonArticle(doc,variant.value)
   if(districtCard(doc,variant.value))$('skillArticle').scrollTop=0
  }
  toggle.onchange=()=>{
   try{setActive(doc,toggle.checked);list();$('dialogError').textContent=''}
   catch(e){toggle.checked=!toggle.checked;fail(e)}
  }
  share.onchange=()=>{setShared(doc,share.checked);list()}

  async function handle(action:string){
   if((action==='all'||action==='nineties'||action==='millennium')&&districtCard(doc))return actions.openCity(action)
   if(action==='clearFilters'){clearFilters();library();return}
   if(action==='clear'){
    published.clear();shared.clear();enabled.clear()
    toggle.checked=share.checked=false
    list()
    try{localStorage.removeItem(prefKey)}catch{fail('仅清除了本次会话的启用状态')}
    return
   }
   if(action==='clone'){editor(asCopy(doc,new Set(docs.map(d=>d.name))).text,'预设副本');return}
   if(action==='assistant'){setActive(doc,true);actions.assistant();return}
   if(action==='preview'){actions.preview(doc,variant?.value||undefined);return}
   if(action==='practice'){await actions.practice(doc,variant?.value||undefined);return}
   if(action==='audit'){
    const building=actions.project.objects.find(o=>o.id===actions.selected&&!o.hidden)
    if(!road&&building?.kind!=='building')throw Error('请先在地图选择一栋可编辑的建筑'+(practice?'，或进入本课练习场':''))
    const audit=!road&&building?.kind==='building'?auditBuilding(building):undefined
    const checks=audit?.checks??checkRoadLesson(actions.project.objects,actions.selected,doc.name)
    const passed=checks.filter(c=>c.pass).length
    $('skillAudit').innerHTML='<section><strong>当前草稿 · '+passed+' / '+checks.length+' 项通过</strong><p>'+esc(audit?.scope??'仅检查东西向练习路及草稿方块，不包含存档底图。')+'</p>'+
     checks.map(c=>'<div class="'+(c.pass?'ok':'issue')+'">'+icon(c.pass?'Check':'CircleHelp')+'<span><b>'+esc(c.title)+'</b>　'+esc(c.detail)+'</span></div>').join('')+'</section>'
    $('skillAudit').scrollIntoView({block:'nearest'})
    return
   }
   if(action==='import'||action==='folder'){
    const file=await invoke<{source:string,text:string}|null>('importSkill',{folder:action==='folder'})
    if(file&&shelf.isConnected){
     let text=file.text,source=file.source
     try{
      const item=parseSkill(text)
      if(presetNames.has(item.name)){
       text=asCopy(item,new Set(docs.map(d=>d.name))).text
       source+=' · 与预设同名，已为本机副本改名'
      }
     }catch{}
     editor(text,source)
    }
    return
   }
   if(action==='export'){
    const result=await invoke('exportSkill',{name:doc.name,text:doc.text})
    if(result&&shelf.isConnected)$('dialogError').textContent='已导出 '+result
    return
   }
   if(action==='edit')editor(doc.text,doc.name,doc)
   if(action==='new')editor(blankSkill,'新建 Skill')
   if(action==='remove'&&!base)confirmRemove(doc)
  }
  shelf.onclick=e=>{
   const target=(e.target as Element).closest<HTMLButtonElement>('button')
   if(target?.hasAttribute('data-photo')){
    for(const b of shelf.querySelectorAll('[data-photo]'))b.setAttribute('aria-pressed',String(b===target))
    return
   }
   if(target?.dataset.doc){current=target.dataset.doc;library();return}
   const action=target?.dataset.skill
   if(!target||!action)return
   $('dialogError').textContent=''
   target.disabled=true
   void handle(action).catch(fail).finally(()=>{target.disabled=action==='clear'&&!enabled.size&&!docs.some(isShared)})
  }
 }
 function confirmRemove(doc:SkillDoc){
  dialog('从技能库移除','<p>移除“'+esc(doc.title)+'”的本机副本。原始导入文件和已有设计都会保留。</p>','移除',async()=>{
   await save(docs.filter(d=>d!==doc))
   enabled.delete(doc.name);shared.delete(doc.name);current=builtIn.name;clearFilters();library()
  },button('back','返回技能库'))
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
  dialog(old?'编辑 Skill':'检查并导入 Skill','<div id="skillEditor"><p>'+esc(source)+' · 保存到本机。启用分享或引用前请先检查内容。</p>'+tags+
   '<textarea aria-label="Skill 正文" data-field="skillText" spellcheck="false">'+esc(text)+'</textarea><div id="skillCheck"></div>'+
   '<label class="row" id="overwriteSkill" hidden>'+check('replaceSkill',false)+'更新同名技能，原文将被替换</label></div>',
   old?'保存修订':'保存到技能库',async()=>{
    const item=parseSkill(contents()),same=docs.find(d=>d.name===item.name)
    if(presetNames.has(item.name))throw Error('内置教程名称已保留。请更改 name 后再导入。')
    if(old&&same&&same!==old)throw Error('该名称已有其他技能，请更换 name')
    if(!old&&same&&!replace.checked)throw Error('要替换这份同名文档，请先勾选更新')
    const prev=old||same
    await save(prev?docs.map(d=>d===prev?item:d):[...docs,item])
    if(prev){enabled.delete(prev.name);shared.delete(prev.name)}
    current=item.name;clearFilters();library()
   },button('back','返回技能库'))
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
    if(presetNames.has(item.name))throw Error('该名称用于内置预设。请为副本更改 name。')
    $('overwriteSkill').hidden=!!old||!same
    status.className='ok'
    status.textContent=categoryLabel(item.category)+' · '+modLabel(item)+' · '+item.title+' · $'+item.name+(item.example?' · 带练习':'')+' · '+item.description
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
