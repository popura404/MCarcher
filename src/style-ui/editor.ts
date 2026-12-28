import {$,escapeHtml as esc} from '../api'
import type {Project} from '../model'
import {materialIndex} from '../material-search'
import {blockIndex} from '../registry'
import {readStyleDraft} from '../styles/data'
import type {StyleDraft,StyleKind} from '../styles/types'
import {badge,check,field,get,icon,input,materials,select,val} from '../ui'
import {alternatives,buildingFields,kinds,materialName,roadFields} from './palette'

const types=Object.keys(kinds) as StyleKind[]
const kindInput=(k:StyleKind)=>'styleKind.'+k
const materialInput=(k:string)=>'style.'+k
const nameControl='presetName'
export const nameField=(name:string)=>field('风格名称',input(nameControl,name,'text','maxlength="80" autocomplete="off" placeholder="输入工程内的风格名称"'),true)
export const editedName=()=>val(nameControl)
export const focusName=()=>{const el=get(nameControl);el.focus();el.select()}

function paletteFields(label:string,kind:'building'|'road',names:Record<string,string>,values:object){
 const current=new Map(Object.entries(values))
 return '<section class="styleEditSection" id="styleEdit-'+kind+'"><h3>'+label+'</h3>'+
  Object.entries(names).map(([k,title])=>{
   const value=current.get(k)??'',options=alternatives(k),key=materialInput(k)
   if(options)return field(title,select(key,value,{'':'保持原设计',...options}))
   return '<div class="styleMaterial" data-material="'+k+'">'+field(title,input(key,value,'text','maxlength="256" placeholder="保持原设计" spellcheck="false" autocomplete="off"'))+
    '<button type="button" title="选择'+title+'材质">'+(value?badge(value):icon('Plus'))+'</button></div>'
  }).join('')+'</section>'
}
export function editorFields(draft:StyleDraft){
 return '<div id="styleEditFields">'+nameField(draft.name)+
  '<div class="styleKinds">'+types.map(k=>'<label>'+check(kindInput(k),draft.appliesTo.includes(k))+kinds[k]+'</label>').join('')+'</div>'+
  '<p>勾选要覆盖的类型。材质留空会沿用原对象设置，支持完整方块状态。</p>'+
  paletteFields('建筑外观与室内','building',buildingFields,draft.building??{})+
  paletteFields('路面与照明','road',roadFields,draft.road??{})+'</div>'
}
const selectedKinds=()=>types.filter(k=>get(kindInput(k)).checked)
export function readEditor():StyleDraft{
 const appliesTo=selectedKinds()
 const values=(names:object)=>Object.fromEntries(Object.keys(names).map(k=>[k,val(materialInput(k))]).filter(([,s])=>s))
 return readStyleDraft({
  name:editedName(),appliesTo,
  ...(appliesTo.some(k=>k!=='road')?{building:values(buildingFields)}:{}),
  ...(appliesTo.includes('road')?{road:values(roadFields)}:{})
 })
}

export const materialBrowser=`<div class="stylePickHead"><b id="stylePickLabel">选择材质</b>
 <input id="stylePickSearch" type="search" placeholder="搜索中文名称或方块 ID" aria-label="搜索方块目录">
 <small id="stylePickInfo"></small></div><div id="styleChoices" class="scroll"></div>`

/** The editor uses the same loaded Forge registry and translated names as
 * the block picker. A partial state can also be typed directly in any slot. */
export function bindEditor(project:Project){
 const fields=$('styleEditFields'),list=$('styleChoices'),search=$<HTMLInputElement>('stylePickSearch')
 const registry=blockIndex(project.catalog?.blocks),base=blockIndex(),index=materialIndex()
 const names=new Map(Object.entries({...buildingFields,...roadFields}))
 const entries=Object.keys(materials).filter(id=>{
  const block=registry.get(id)??base.get(id)
  return !block?.blockEntity&&!/^(minecraft:)?(air|cave_air|void_air)$/.test(id)
 })
 let active='',timer=0
 function slot(k:string){
  if(active)fields.querySelector('[data-material="'+active+'"]')?.classList.remove('active')
  active=k
  const box=fields.querySelector<HTMLDivElement>('[data-material="'+k+'"]')
  box?.classList.add('active')
  $('stylePickLabel').textContent=k?'选择材质 · '+names.get(k):'请先勾选适用类型'
  search.disabled=!k
  list.inert=!k
 }
 function visibility(){
  const kinds=selectedKinds()
  $('styleEdit-building').hidden=!kinds.some(k=>k!=='road')
  $('styleEdit-road').hidden=!kinds.includes('road')
  const first=fields.querySelector<HTMLElement>('section:not([hidden]) [data-material]')
  slot(first?.dataset.material??'')
 }
 function filter(){
  if(!list.isConnected)return
  const q=search.value.toLowerCase().trim().split(/\s+/)
  const visible:string[]=[]
  for(const id of entries){
   const text=index.text(id,materials[id],project.catalog?.terms?.[id])
   if(index.matches(id.split(':')[0],text,q))visible.push(id)
   if(visible.length>72)break
  }
  $('stylePickInfo').textContent=visible.length>72?'显示前 72 种，请搜索缩小范围。':'匹配 '+visible.length+' 种材质'
  list.innerHTML=visible.slice(0,72).map(id=>'<button type="button" data-material-id="'+esc(id)+'" title="'+esc(id)+'">'+badge(id)+
   '<span>'+esc(materialName(id))+'<small>'+esc(id)+'</small></span></button>').join('')||
   '<p>未找到目录内材质。可在左侧填写方块状态，套用前会再次检查。</p>'
  list.scrollTop=0
 }
 const update=(row:HTMLElement)=>{
  const value=val(materialInput(row.dataset.material!))
  row.querySelector('button')!.innerHTML=value?badge(value):icon('Plus')
 }
 fields.oninput=e=>{
  const row=(e.target as Element).closest<HTMLElement>('[data-material]')
  if(row)update(row)
  if(e.target instanceof HTMLInputElement&&e.target.type==='checkbox')visibility()
 }
 fields.addEventListener('focusin',e=>{
  const row=(e.target as Element).closest<HTMLElement>('[data-material]')
  if(row)slot(row.dataset.material!)
 })
 fields.onclick=e=>{
  const row=(e.target as Element).closest('button')?.closest<HTMLElement>('[data-material]')
  if(row){slot(row.dataset.material!);search.focus();search.select()}
 }
 list.onclick=e=>{
  const id=(e.target as Element).closest<HTMLElement>('[data-material-id]')?.dataset.materialId
  if(!id||!active)return
  const el=get(materialInput(active))
  el.value=id
  update(el.closest<HTMLElement>('[data-material]')!)
  el.focus()
 }
 search.oninput=()=>{
  clearTimeout(timer)
  timer=window.setTimeout(filter,85)
 }
 visibility();filter();focusName()
}
