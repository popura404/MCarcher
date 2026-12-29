import {planFrontage,type FrontageOptions} from './frontage'
import {planShadedFrontage} from './shaded-frontage'
import {SHADED_DEFAULTS} from './urban/spec'
import {dialog,get,num,val,field,select,pair,number,styles,modal,fail,check} from './ui'
import {bounds,lengthOf,type Item,type Road,type Project} from './model'
import {$,escapeHtml as esc} from './api'
import {buildingOutline} from './building-outline'
export function showFrontage(road:Road,p:Project,commit:(items:Item[])=>void){
 const choices:Record<string,string>={residential:'住宅楼',shop:'沿街商铺',shaded:'林荫商住楼',warehouse:'工业仓库'}
 p.library.forEach((t,i)=>choices['asset'+i]='投影 · '+t.name)
 const n=(k:string,label:string,value:number,min:number,max:number)=>field(label,number(k,value,min,max))
 const text='<p>'+esc(road.name)+' · 约 '+lengthOf(road)+' 格，左右按起点到终点的方向计算。</p>'+
  pair(field('类型',select('type','residential',choices)),field('路侧',select('side','both',{both:'两侧',left:'左侧',right:'右侧'})))+
  '<div id="lotOptions"></div>'+pair(n('setback','退让',2,0,1024),n('gap','间距',3,0,1024))+
  pair(n('start','起始里程',0,0,Math.max(1,lengthOf(road))),n('count','最多栋数',12,1,100))+
  '<div id="frontagePreview"></div><div class="sub">建筑面向道路，地板标高参考邻近路段。落位前会避开保护区和已有设计。存档上的障碍物和地基请在三维视图复核。</div>'
 let items:Item[]=[]
 dialog('沿街排布',text,'添加到工程',()=>{if(!items.length)return false;commit(items)})
 const button=modal.querySelector<HTMLButtonElement>('[data-do=accept]')!
 const refresh=()=>{
  items=[];button.disabled=true;$('dialogError').textContent='';$('frontagePreview').innerHTML=''
  try{
   const type=val('type')
   const common:FrontageOptions={side:val('side') as FrontageOptions['side'],setback:num('setback'),gap:num('gap'),start:num('start'),count:num('count')}
   const shops=type==='shaded'?planShadedFrontage(road,{...common,floors:num('floors'),trees:get('trees').checked},p):undefined
   const result=shops??planFrontage(road,type.startsWith('asset')?
      {...common,style:p.library[Number(type.slice(5))],templateFront:Number(val('templateFront')) as 0|90|180|270}:
      {...common,style:type as keyof typeof styles,width:num('width'),depth:num('depth'),floors:num('floors'),alignToRoad:get('alignToRoad').checked},p)
   items=result.items
   button.disabled=!items.length
   button.textContent=items.length?'添加 '+items.length+' 个对象':'无可用地块'
   const summary=shops?shops.buildings.length+' 栋 · '+shops.buildings.length*4+' 间店铺 · '+shops.trees.length+' 棵行道树':items.length+' 栋'
   $('frontagePreview').innerHTML=footprints(road,shops?.buildings??items,shops?.trees)+
    '<p>可布置 '+summary+' · 已跳过 '+result.skipped+' 个位置</p>'+
    result.warnings.slice(0,4).map(s=>'<p class="warn">'+esc(s)+'</p>').join('')
  }catch(e){fail(e)}
 }
 let saved:{gap:string,setback:string}|undefined
 let align=true
 const setFields=()=>{
  const type=val('type')
  align=get('alignToRoad')?.checked??align
  if(type==='shaded'){
   saved={gap:val('gap'),setback:val('setback')}
   if(saved.gap==='3')get('gap').value='1'
   if(Number(saved.setback)<5)get('setback').value=String(SHADED_DEFAULTS.setback)
   $('lotOptions').innerHTML=pair(n('floors','总层数',6,5,7),field('行道树',check('trees',true)))+
    '<p class="sub">每栋 25 × 13 格，首层四铺和独立住宅入口。适用于平坦的东西或南北向普通直路，单侧人行道至少 2 格。植树时退让 5–12 格，取消植树后最少 2 格。建议楼间距 0–1 格。</p>'+
    '<p class="warn">整街采用静态组合。仅编辑主体时，门面、铺地和树木保持原位。需要联动时，请从千禧年建筑包放置单栋商住楼。</p>'
   return
  }
  if(saved){get('gap').value=saved.gap;get('setback').value=saved.setback;saved=undefined}
  const [w,d,h]=type==='residential'?[17,17,3]:type==='warehouse'?[31,21,2]:[19,15,2]
  $('lotOptions').innerHTML=type.startsWith('asset')?field('原入口朝向',select('templateFront','180',{0:'北',90:'东',180:'南',270:'西'})):
   pair(n('width','面宽',w,11,512),n('depth','进深',d,11,512),n('floors','层数',h,1,48))+
   field('沿道路方向旋转建筑',check('alignToRoad',align))
 }
 get('type').onchange=setFields
 $('frontagePreview').parentElement!.onchange=refresh
 setFields();refresh()
}
function footprints(road:Road,items:Item[],trees:{x:number,z:number}[]=[]){
 const boxes=(items.length?items:[road]).map(bounds)
 const x=Math.min(...boxes.map(b=>b.minX))-16,z=Math.min(...boxes.map(b=>b.minZ))-16
 const w=Math.max(...boxes.map(b=>b.maxX))+17-x,d=Math.max(...boxes.map(b=>b.maxZ))+17-z
 const pts=road.points.map(p=>(p.x-x+.5)+','+(p.z-z+.5)).join(' ')
 return '<svg class="frontage" viewBox="0 0 '+w+' '+d+'" role="img" aria-label="道路两侧布置示意">'+
  '<polyline points="'+pts+'" stroke-linejoin="round" stroke="#637781" stroke-width="'+(road.width+road.sidewalk*2)+'" fill="none"/>'+
  '<polyline points="'+pts+'" stroke="#ffc775" stroke-dasharray="4 4" stroke-width="1" fill="none"/>'+
  items.map((o,i)=>{
   const b=boxes[i],paint=' fill="#407469" stroke="#82e4d2"/>'
   if(o.kind==='building'){
    const points=buildingOutline(o).map(([u,v])=>(u-x)+','+(v-z)).join(' ')
    return '<polygon points="'+points+'"'+paint
   }
   return '<rect x="'+(b.minX-x)+'" y="'+(b.minZ-z)+'" width="'+(b.maxX-b.minX+1)+'" height="'+(b.maxZ-b.minZ+1)+'"'+paint
  }).join('')+
  trees.map(t=>'<circle cx="'+(t.x-x+.5)+'" cy="'+(t.z-z+.5)+'" r="1.5" fill="#b4db73"/>').join('')+'</svg>'
}
