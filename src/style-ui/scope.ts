import {$,escapeHtml as esc} from '../api'
import {bounds,touches,type Bounds,type Item} from '../model'
import type {StylePreset,StylePreview,StyleRequest} from '../styles/types'
import {GRADES} from '../../engine/road-types.ts'
import {preset} from '../../engine/graded.ts'
import {icon} from '../ui'
import type {Viewport} from '../viewport'
import {difference,kindIcon,materialWarnings,reference,styleKind} from './palette'

const pageSize=32
const statusRank={error:0,warning:1,info:2}
const title=(o:Item)=>o.name+' · '+styleKind(o)+(o.kind==='road'?' '+(o.network?.grade??'未分级'):'')+(o.hidden?' · 隐藏':o.locked?' · 锁定':'')

export function styleScope(vp:Viewport,selection:Bounds|undefined,id:string,changed:()=>void){
 const items=vp.project.objects,byId=new Map(items.map(o=>[o.id,o]))
 let multi=!!selection,high=false,target=byId.get(id),offset=0
 const excluded=new Set<string>()
 let inArea:Item[]|undefined,grade:StyleRequest['grade']
 const hasGrades=items.some(o=>o.kind==='road'&&o.network)
 function area(){
  if(!selection)throw Error('请先在地图中框选范围')
  return high?{...selection,minY:vp.world?.minY??-64,maxY:vp.world?.maxY??319}:selection
 }
 function subjects():Item[]{
  if(!multi)return target?[target]:[]
  const b=area()
  return inArea??=vp.index.query(b).filter(o=>touches(bounds(o),b)&&
   (!grade||o.kind==='road'&&(o.network?.grade??'old')===grade))
 }
 function row(o:Item,skip:string|undefined,after:Item|undefined,opened:boolean,failure:string){
  const out=excluded.has(o.id)
  const status=out?'本次已排除':skip||failure||(after?'将变更':'待检查')
  const control=multi?'<input type="checkbox" data-style-include="'+esc(o.id)+'" '+(out||skip?'':'checked')+
   ' aria-label="套用到 '+esc(o.name)+'"'+(skip&&!out?' disabled':'')+'>':''
  const detail=after&&!out&&!skip?difference(o,after):''
  const summary=icon(kindIcon(o))+'<span title="'+esc(title(o))+'">'+esc(o.name)+'</span>'
  return '<div data-style-object="'+esc(o.id)+'" class="styleObject">'+control+
   (detail?'<details '+(opened?'open':'')+'><summary>'+summary+icon('ChevronDown')+'</summary>'+detail+'</details>':
    '<div class="styleReason"><div>'+summary+'</div><small>'+esc(status)+'</small></div>')+'</div>'
 }
 function report(result?:StylePreview){
  const rows=subjects(),body=$('styleResults')
  const notice=$('styleReviewIssues')
  const skips=new Map(result?.skipped.map(o=>[o.id,o.reason])),changes=new Map(result?.changes.map(o=>[o.id,o]))
  const issues=result?[...result.issues].sort((a,b)=>statusRank[a.level]-statusRank[b.level]):[]
  notice.innerHTML=materialWarnings(result?.materials??[])+
   issues.map(i=>'<p class="'+(i.level==='info'?'':'warn')+'">'+esc(i.message)+'</p>').join('')
  const stats=$('styleStats')
  stats.innerHTML=(result?'<b>影响 '+result.affected.length+' 项</b>　跳过 '+result.skipped.length+' 项':
    '范围内 '+rows.length+' 项')+(multi&&excluded.size?'（已排除 '+excluded.size+' 项）':'')
  $('styleRestore').hidden=!excluded.size
  if(rows.length>4096){
   body.innerHTML='<p class="warn">选区涉及超过 4096 个对象，请缩小范围。</p>'
   return
  }
  if(!rows.length){
   body.innerHTML='<p>'+(multi?'选区内没有对象。':'请选择一个对象。关闭窗口后在地图框选，可以一次给多个对象套用风格。')+'</p>'
   return
  }
  const subject=multi?rows.slice(offset,offset+pageSize):rows
  let expanded=false
  body.innerHTML=subject.map(o=>{
   const after=changes.get(o.id),first=!expanded&&!!after
   expanded||=!!after
   const failure=result?.materials.length?'材料未通过检查':issues.find(i=>i.level==='error'&&i.id===o.id)?.message??''
   return row(o,skips.get(o.id),after,first,failure)
  }).join('')
  const pages=$('stylePages')
  pages.hidden=rows.length<=pageSize
  if(!pages.hidden){
   $('stylePage').textContent=1+Math.floor(offset/pageSize)+' / '+Math.ceil(rows.length/pageSize)
   $<HTMLButtonElement>('stylePrevious').disabled=!offset
   $<HTMLButtonElement>('styleFollowing').disabled=offset+pageSize>=rows.length
   const turn=(delta:number)=>{offset+=delta;report(result);body.scrollTop=0}
   $('stylePrevious').onclick=()=>turn(-pageSize)
   $('styleFollowing').onclick=()=>turn(pageSize)
  }
 }
 function mount(){
  $('styleRight').innerHTML=`
   <div class="styleTargets">
    <div class="styleScopeTabs">
     <b>套用范围</b><button type="button" id="styleSingle">单个对象</button>
     <button type="button" id="styleArea" ${selection?'':'disabled title="请先在地图中框选范围"'}>当前选区</button>
    </div>
    <div id="styleOneFields">
     <input id="styleFind" type="search" aria-label="搜索对象" placeholder="搜索对象名称或类型" ${items.length<=64?'hidden':''}>
     <select id="styleOne" aria-label="选择试用或提取风格的对象"></select>
    </div>
    <div id="styleRegion">
     <div id="styleRange"></div>
     <select id="styleGrade" aria-label="仅套用到指定等级的道路" ${hasGrades?'':'hidden'}>
      <option value="">全部适用对象</option>
      ${GRADES.map(g=>'<option value="'+g+'">'+g+' · '+preset(g).name+'</option>').join('')}
      <option value="old">未分级道路</option>
     </select>
     <label><input id="styleFullHeight" type="checkbox" ${high?'checked':''}>扩展至世界全高</label>
     <p>只修改完整位于范围内的对象，取消勾选可排除个别对象。</p>
    </div>
    <div class="styleScopeStats"><span id="styleStats"></span><button type="button" id="styleRestore" hidden>清除排除</button></div>
   </div>
   <div id="styleReviewIssues" role="alert"></div>
   <div id="styleResults" class="scroll"></div>
   <div id="stylePages" hidden><button type="button" id="stylePrevious">上一页</button><span id="stylePage"></span><button type="button" id="styleFollowing">下一页</button></div>
  `
  const select=$<HTMLSelectElement>('styleOne'),find=$<HTMLInputElement>('styleFind')
  function options(){
   const search=find.value.toLowerCase().trim()
   const list:Item[]=[]
   if(target)list.push(target)
   for(const o of items){
    if(o===target||search&&!title(o).toLowerCase().includes(search)&&!o.id.includes(search))continue
    list.push(o)
    if(list.length>=100)break
   }
   select.innerHTML='<option value="">请选择对象'+(items.length>100?' · 可先搜索':'')+'</option>'+
    list.map(o=>'<option value="'+esc(o.id)+'">'+esc(title(o))+'</option>').join('')
   select.value=target?.id??''
  }
  function draw(){
   $('styleOneFields').hidden=multi
   $('styleRegion').hidden=!multi
   $('styleSingle').classList.toggle('on',!multi)
   $('styleArea').classList.toggle('on',multi)
   if(multi){
    const b=area()
    $('styleRange').textContent='X '+b.minX+'…'+b.maxX+'　Y '+b.minY+'…'+b.maxY+'　Z '+b.minZ+'…'+b.maxZ
   }
  }
  function update(){
   excluded.clear();offset=0;inArea=undefined
   $('stylePages').hidden=true
   draw()
   changed()
  }
  $('styleSingle').onclick=()=>{if(multi){multi=false;update()}}
  $('styleArea').onclick=()=>{if(!multi&&selection){multi=true;update()}}
  const filter=$<HTMLSelectElement>('styleGrade')
  filter.value=grade??''
  filter.onchange=()=>{grade=filter.value as StyleRequest['grade']||undefined;update()}
  $('styleFullHeight').onchange=e=>{high=(e.target as HTMLInputElement).checked;update()}
  $('styleRestore').onclick=()=>{excluded.clear();changed()}
  select.onchange=()=>{target=byId.get(select.value);update()}
  find.oninput=options
  $('styleResults').onchange=e=>{
   const el=e.target as HTMLInputElement,id=el.dataset.styleInclude
   if(!id)return
   if(el.checked)excluded.delete(id)
   else excluded.add(id)
   changed()
  }
  options();draw()
 }
 return {
  mount,report,
  get canCheck(){const n=subjects().length;return n>0&&n<=4096},
  get source(){return !multi&&target&&(target.kind==='road'||target.kind==='building')?target:undefined},
  request(preset:StylePreset):StyleRequest{
   if(!multi&&!target)throw Error('请选择要套用风格的对象')
   return {ref:reference(preset),target:multi?{area:area()}:{id:target!.id},...(multi&&grade?{grade}:{}),excludeIds:[...excluded]}
  }
 }
}
