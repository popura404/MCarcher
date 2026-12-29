import {createElement,BookOpen,BookMarked,FolderOpen,Save,Undo2,Redo2,ChevronDown,ChevronRight,ChevronUp,PackageOpen,CircleHelp,Box,Boxes,Building2,House,Store,Warehouse,Map,MousePointer2,Route,Hand,Landmark,Layers2,LocateFixed,Plus,Minus,PanelLeft,Scan,Footprints,Sparkles,Eye,EyeOff,Lock,LockOpen,Bookmark,MapPin,ShieldCheck,Copy,Trash2,RotateCw,SquareDashed,Mountain,Waves,ImagePlus,FilePlus2,FileJson2,FolderInput,History,SaveAll,FileOutput,ClipboardCopy,RefreshCw,Settings2,PackagePlus,X,Library,Focus,PenLine,Blocks,PencilRuler,Download,Check,GripVertical,MapPinned,Paintbrush,Move,Scissors,ArrowLeftRight,ArrowUpDown,MoveRight,Search,Grid2X2} from 'lucide'
import {$,escapeHtml as esc,errorText} from './api'
import {colorForBlock} from '../world/colors.cjs'
import {normalizeBuildingRotation} from '../engine/index.ts'
const icons={BookOpen,BookMarked,FolderOpen,Save,Undo2,Redo2,ChevronDown,ChevronRight,ChevronUp,PackageOpen,CircleHelp,Box,Boxes,Building2,House,Store,Warehouse,Map,MousePointer2,Route,Hand,Landmark,Layers2,LocateFixed,Plus,Minus,PanelLeft,Scan,Footprints,Sparkles,Eye,EyeOff,Lock,LockOpen,Bookmark,MapPin,ShieldCheck,Copy,Trash2,RotateCw,SquareDashed,Mountain,Waves,ImagePlus,FilePlus2,FileJson2,FolderInput,History,SaveAll,FileOutput,ClipboardCopy,RefreshCw,Settings2,PackagePlus,X,Library,Focus,PenLine,Blocks,PencilRuler,Download,Check,GripVertical,MapPinned,Paintbrush,Move,Scissors,ArrowLeftRight,ArrowUpDown,MoveRight,Search,Grid2X2}
const glyphs=new globalThis.Map<string,string>()
export function icon(name:string){
 if(!name)return ''
 if(glyphs.has(name))return glyphs.get(name)!
 const node=icons[name as keyof typeof icons]
 if(!node)throw Error('缺少图标 '+name)
 const html=createElement(node,{class:'icon','aria-hidden':'true'}).outerHTML
 glyphs.set(name,html)
 return html
}
export function paint(){
 for(const i of document.querySelectorAll<HTMLElement>('i[data-i]'))i.outerHTML=icon(i.dataset.i!)
}
export const btn=(act:string,i:string,label='',title='',cls='')=>'<button type="button" data-do="'+esc(act)+'" class="'+cls+'" title="'+esc(title||label)+'">'+icon(i)+esc(label)+'</button>'
export const section=(head:string,s:string)=>'<div class="group">'+(head?'<h3>'+esc(head)+'</h3>':'')+s+'</div>'
export const field=(name:string,inner:string,stack=false)=>'<label class="field'+(stack?' stack':'')+'"><span>'+esc(name)+'</span>'+inner+'</label>'
export const input=(k:string,value:unknown,type='text',params='')=>'<input data-field="'+esc(k)+'" value="'+esc(value)+'" type="'+type+'" '+params+'>'
export const number=(k:string,n:number,lo=-29999983,hi=29999983)=>input(k,n,'number','step="1" min="'+lo+'" max="'+hi+'"')
export const check=(k:string,v:boolean)=>input(k,1,'checkbox',v?'checked':'')
export const pair=(...parts:string[])=>'<div class="pair">'+parts.join('')+'</div>'
export const select=(k:string,v:string|number,options:Record<string,string>)=>'<select data-field="'+esc(k)+'">'+Object.entries(options).map(([val,s])=>'<option value="'+esc(val)+'" '+(String(v)===val?'selected':'')+'>'+esc(s)+'</option>').join('')+'</select>'
const compass=['南','西南','西','西北','北','东北','东','东南']
export function buildingAngle(degrees:number,orthogonal=false){
 if(orthogonal)return field('朝向',select('rotation',degrees,{0:'南 · 0°',90:'西 · 90°',180:'北 · 180°',270:'东 · 270°'}))
 return '<div class="field buildingAngle"><span>朝向 °</span><div class="angleControls">'+
  '<span class="angleArrow" aria-hidden="true">↓</span>'+
  input('rotation',degrees,'number','step="any" required aria-label="建筑朝向（度）" title="正门朝南为 0°，顺时针旋转，可输入小数或负数"')+
  '<select aria-label="常用朝向"><option value="" disabled>自定</option>'+
  compass.map((s,i)=>'<option value="'+i*45+'">'+s+'</option>').join('')+'</select></div></div>'
}
export function angleValue(el:HTMLInputElement){
 const value=Number(el.value)
 if(!el.value||!el.checkValidity()||!Number.isFinite(value))throw Error('请输入有效的建筑朝向，例如 32.5°')
 return normalizeBuildingRotation(value)
}
export function bindBuildingAngle(root:HTMLElement){
 const row=root.querySelector<HTMLElement>('.buildingAngle')
 if(!row)return
 const input=row.querySelector('input')!,preset=row.querySelector('select')!,arrow=row.querySelector<HTMLElement>('.angleArrow')!
 const sync=()=>{
  const a=normalizeBuildingRotation(input.valueAsNumber||0)
  preset.value=a%45===0?String(a):''
  arrow.style.transform='rotate('+a+'deg)'
 }
 input.oninput=sync
 preset.onchange=e=>{
  e.stopPropagation();input.value=preset.value;sync()
  input.dispatchEvent(new Event('change',{bubbles:true}))
 }
 sync()
}
export const badge=(s:string)=>'<i class="swatch" style="background:#'+colorForBlock(s).toString(16).padStart(6,'0')+'"></i>'
export const modal=$<HTMLDialogElement>('dialog')
export const get=(k:string)=>modal.querySelector<HTMLInputElement>('[data-field="'+k+'"]')!
export function val(k:string){return get(k).value.trim()}
export function num(k:string){const el=get(k);if(!el.checkValidity()||!Number.isInteger(el.valueAsNumber)){el.reportValidity();throw Error('请填写有效的整数')}return el.valueAsNumber}
let timer=0
export function toast(s:string,warn=false,time=3400){
 const t=$('toast');t.hidden=false;t.classList.toggle('warn',warn);t.textContent=s
 clearTimeout(timer);timer=window.setTimeout(()=>{t.hidden=true},time)
}
export function fail(e:any){
 const text=errorText(e)
 if(modal.open&&$('dialogError'))$('dialogError').textContent=text
 else toast(text,true,6400)
}
export function close(){modal.close()}
export function dialog(title:string,body:string,label='',ok?:()=>any,extra=''){
 $('dialog-body').innerHTML='<div class="heading"><h2>'+esc(title)+'</h2>'+btn('close','X','','关闭','tiny')+'</div><div class="content">'+body+'<div role="alert" class="error" id="dialogError"></div>'+(label||extra?'<div class="actions">'+extra+btn('close','','取消')+(label?btn('accept','',label,'','primary'):'')+'</div>':'')+'</div>'
 if(!modal.open)modal.showModal()
 const button=modal.querySelector<HTMLButtonElement>('[data-do=accept]')
 if(button)button.onclick=async()=>{
  button.disabled=true
  try{const result=await ok?.();if(button.isConnected&&result!==false)close()}catch(e){fail(e)}
  finally{button.disabled=false}
 }
 modal.onkeydown=e=>{
  if(e.key==='Enter'&&button&&e.target instanceof HTMLInputElement&&!e.isComposing){e.preventDefault();button.click()}
 }
 paint()
}
export const styles={warehouse:'工业仓库',residential:'住宅楼',shop:'沿街商铺'}
export const materials:Record<string,string>={}
for(const [id,name] of Object.entries({
 light_gray_stained_glass:'淡灰色染色玻璃',ochre_froglight:'赭黄蛙明灯',polished_blackstone:'磨制黑石',
 andesite:'安山岩',red_terracotta:'红色陶瓦',polished_diorite:'磨制闪长岩',smooth_quartz:'平滑石英块'
}))materials['minecraft:'+id]=name
for(const [id,n] of Object.entries({black_concrete:'沥青黑',gray_concrete:'灰色混凝土',light_gray_concrete:'浅灰混凝土',white_concrete:'白色混凝土',yellow_concrete:'黄色混凝土',orange_concrete:'橙色混凝土',red_concrete:'红色混凝土',cyan_concrete:'青色混凝土',blue_concrete:'蓝色混凝土',orange_terracotta:'橙色陶瓦',terracotta:'陶瓦',white_terracotta:'白色陶瓦',bricks:'红砖',smooth_stone:'平滑石',stone:'石头',stone_bricks:'石砖',smooth_sandstone:'平滑砂岩',deepslate_tiles:'深板岩瓦',polished_andesite:'磨制安山岩',polished_basalt:'磨制玄武岩',glass:'玻璃',light_blue_stained_glass:'浅蓝色玻璃',oak_planks:'橡木板',spruce_planks:'云杉木板',iron_block:'铁块',grass_block:'草方块',sand:'沙子',dirt:'泥土',gravel:'砂砾',sea_lantern:'海晶灯',air:'空气'}))materials['minecraft:'+id]=n
