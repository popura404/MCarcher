import {canonicalState} from '../engine/index.ts'
import {baseBlocks,stateResolver,type BlockInfo} from './registry'
import {dialog,modal,field,select,input,icon,badge,val,get,materials} from './ui'
import {$,escapeHtml as esc} from './api'
import {inspectModel,previewState} from './model-view'

const vanilla=new Map(baseBlocks.map(x=>[x.id,x]))
const titles:Record<string,string>={minecraft:'原版',yuushya:'方块小镇',doomsday_decoration:'末日装饰'}
const labels:Record<string,string>={facing:'朝向',axis:'轴向',half:'半部',open:'打开',waterlogged:'含水',powered:'充能',north:'北',east:'东',south:'南',west:'西',lit:'点亮',hinge:'门轴',shape:'形状',type:'类型',rotation:'旋转',part:'部件',age:'生长',level:'级别',color:'颜色',pos:'位置'}
const names:Record<string,string>={north:'北',south:'南',west:'西',east:'东',up:'上',down:'下',top:'上半',bottom:'下半',lower:'下部',upper:'上部',true:'是',false:'否',left:'左',right:'右',none:'无',straight:'直线'}
function parse(s:string){
 const [id,rest]=s.split('[')
 return {id,props:Object.fromEntries(rest?rest.slice(0,-1).split(',').map(q=>q.split('=')):[])}
}
export function chooseBlock(start:string,catalog:Map<string,BlockInfo>,hints:Record<string,string>,aliases:Set<string>,apply:(s:string)=>void,brush=false,terms:Record<string,string[]>={}){
 const registry=catalog.size?catalog:vanilla,resolve=stateResolver([...catalog.values()])
 const list=Object.entries(materials).map(([id,name])=>{
  const namespace=id.split(':')[0],meta=registry.get(id)
  const state=meta?.blockEntity?'entity':meta?'valid':'unknown'
  return {id,name,namespace,state,text:(id+' '+name+' '+(titles[namespace]||'')+(namespace==='yuushya'?' 像素小镇 ':' ')+(terms[id]||[]).join(' ')).toLowerCase()}
 })
 const spaces:Record<string,string>={}
 for(const [id,n] of list.reduce((a,b)=>a.set(b.namespace,(a.get(b.namespace)||0)+1),new Map<string,number>()))spaces[id]=(titles[id]||id)+' · '+n
 const filters='<div class="blockFilters">'+select('space','',{ '':'全部来源 · '+list.length,...spaces})+select('kind','',{'':'全部状态',valid:'目录内普通方块',unknown:'未核验',entity:'含方块实体'})+'</div>'+
  input('filter','','search','placeholder="搜索中文名称、模组或方块 ID" autocomplete="off" aria-label="搜索方块"')
 const preview='<div id="localModel"><small id="modelStatus"></small></div><div class="blockDetails"><div id="blockTitle"></div>'+
  field('方块状态',input('state',start,'text','placeholder="命名空间:方块[属性=值]" spellcheck="false" autocomplete="off"'),true)+
  '<div id="properties"></div><p id="blockInfo"></p></div>'
 dialog(brush?'方块库':'选择方块','<div id="blockPicker"><section class="blockList">'+filters+
  '<div class="scroll" id="choices"></div><div class="paging"><small id="matches"></small><button type="button" id="prevBlock" title="上一页">'+icon('ChevronUp')+'</button><span id="pageNum"></span><button type="button" id="nextBlock" title="下一页">'+icon('ChevronDown')+'</button></div></section><section class="blockInspect">'+preview+'</section></div>',brush?'设为方块笔刷':'应用',()=>{
  const s=canonicalState(val('state'))
  resolve(s);apply(s)
 })
 const model=inspectModel($('localModel'),$('modelStatus'))
 modal.addEventListener('close',()=>{clearTimeout(timer);model.dispose()},{once:true})
 const choices=$('choices')
 const pages=60
 let page=0,selected='',prevState=''
 const prev=$<HTMLButtonElement>('prevBlock'),next=$<HTMLButtonElement>('nextBlock')
 function draw(reset=true){
  if(reset)page=0
  const q=val('filter').toLowerCase().split(/\s+/),space=val('space'),kind=val('kind')
  const shown=list.filter(o=>(!space||space===o.namespace)&&(!kind||kind===o.state)&&q.every(word=>o.text.includes(word)))
  const max=Math.max(1,Math.ceil(shown.length/pages))
  page=Math.max(0,Math.min(page,max-1))
  const slice=shown.slice(page*pages,(page+1)*pages)
  choices.innerHTML=slice.map(o=>'<button type="button" data-state="'+esc(o.id)+'" class="pickRow '+(o.id===selected?'active':'')+'" title="'+esc(o.id)+'">'+badge(o.id)+
    '<span><b>'+esc(o.name)+'</b><small>'+esc(o.id)+'</small></span>'+
    (o.state==='unknown'?'<em>未核验</em>':o.state==='entity'?'<em>仅预览</em>':'')+'</button>').join('')||'<p>没有匹配的方块。可在右侧直接输入方块状态。</p>'
  choices.scrollTop=0
  $('matches').textContent=shown.length.toLocaleString()+' 种方块'
  $('pageNum').textContent=(page+1)+' / '+max
  prev.disabled=!page;next.disabled=page>=max-1
 }
 function show(){
  $('dialogError').textContent=''
  let state:string
  try{state=resolve(canonicalState(val('state')))}
  catch(e){$('dialogError').textContent=(e as Error).message;return}
  const {id,props}=parse(state)
  const entry=registry.get(id)
  selected=id
  const ns=id.split(':')[0]
  $('blockTitle').innerHTML='<strong>'+esc(materials[id]||id)+'</strong><small>'+esc(titles[ns]||ns)+(aliases.has(id)?' · 搜索别名':'')+'</small>'
  const info=$('blockInfo')
  info.textContent=!entry?'尚未在当前目录核验。可以先放入草稿，施工前需导入目标 Forge 方块目录。':entry.blockEntity?'此方块含方块实体。可用于预览，施工包会拦截。':(catalog.size?'已在导入的 Forge 目录中注册。':'已核对原版 1.20.1 方块目录。')+'俯视图使用近似颜色，三维可按需加载本机模组模型。'
  info.classList.toggle('warn',!entry||!!entry?.blockEntity)
  const quarter=id.startsWith('yuushya:half_slab_')
  $('properties').innerHTML=Object.entries(entry?.properties||{}).map(([k,allowed])=>{
   const outer=quarter&&k==='type',inner=quarter&&k==='other'
   const title=outer?'外侧层':inner?'内侧层':labels[k]||k
   const values:Record<string,string>=outer||inner
    ?{none:'无',bottom:outer?'第 1 层':'第 2 层',top:outer?'第 4 层':'第 3 层',both:outer?'第 1、4 层':'第 2、3 层'}:names
   return field(title,select('prop.'+k,props[k],Object.fromEntries(allowed.map(v=>[v,values[v]?values[v]+' · '+v:v]))))
  }).join('')
  for(const b of choices.querySelectorAll<HTMLElement>('[data-state]'))b.classList.toggle('active',b.dataset.state===id)
  const request=entry?state:previewState(state,hints)
  if(prevState!==request){prevState=request;void model.show(request)}
 }
 $('properties').onchange=e=>{
  const input=e.target as HTMLSelectElement
  const {id,props}=parse(resolve(canonicalState(val('state'))))
  props[input.dataset.field!.slice(5)]=input.value
  get('state').value=id+'['+Object.entries(props).map(([k,v])=>k+'='+v).join(',')+']'
  show()
 }
 let timer=0
 get('state').oninput=()=>{clearTimeout(timer);timer=window.setTimeout(()=>{if($('blockPicker'))show()},300)}
 get('state').onchange=()=>{clearTimeout(timer);show()}
 choices.onclick=e=>{
  const s=(e.target as Element).closest<HTMLElement>('[data-state]')?.dataset.state
  if(s){get('state').value=s;show()}
 }
 get('filter').oninput=get('space').onchange=get('kind').onchange=()=>draw()
 prev.onclick=()=>{page--;draw(false)}
 next.onclick=()=>{page++;draw(false)}
 show();draw();get('filter').focus()
}
