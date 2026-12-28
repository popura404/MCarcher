import {GRADES,type Band,type RoadGrade,type RoadSpan,type RoadOptions} from '../../engine/road-types.ts'
import {chainage,preset,sectionWidth} from '../../engine/graded.ts'
import {escapeHtml as esc} from '../api'
import {check,field,icon,input,number,pair,select} from '../ui'
import {center,uid,type Point} from '../model'
import {listStyles} from '../styles/presets'
import {districtEntries} from '../district-audit'
import {bands,directions,ends,fromRoad,grades,localRoads,modes,services,shapes,structures,suggest,xyz,type State} from './state'

const button=(op:string,text:string,glyph='',cls='bordered')=>'<button type="button" data-rn="'+esc(op)+'" class="'+cls+'" title="'+esc(text)+'">'+(glyph?icon(glyph):'')+esc(text)+'</button>'
const small=(op:string,title:string,glyph:string)=>'<button type="button" class="rnIcon" data-rn="'+esc(op)+'" aria-label="'+esc(title)+'" title="'+esc(title)+'">'+icon(glyph)+'</button>'
const row=(head:string,content:string)=>'<section class="rnBox"><h3>'+esc(head)+'</h3>'+content+'</section>'
const group=(id:string,head:string,content:string)=>'<details id="rn-'+esc(id)+'" class="rnBox"><summary>'+esc(head)+'</summary>'+content+'</details>'
const line=(content:string)=>'<div class="rnLine">'+content+'</div>'
const n=(path:string,v:number|undefined,min=0,max=4096)=>number(path,v??0,min,max)
const f=(label:string,k:string,v:number|undefined,min=0,max=4096)=>field(label,n(k,v,min,max))
const flag=(label:string,k:string,on:boolean)=>field(label,check(k,on))
const decimal=(label:string,k:string,v:number,min=0,max=4096)=>field(label,input(k,v,'number','step="any" min="'+min+'" max="'+max+'"'))
const text=(k:string,v='',hint='')=>input(k,v,'text','maxlength="256" placeholder="'+esc(hint)+'"')
const term=(id:string,p:Point)=>'<div class="rnXYZ">'+['x','y','z'].map(k=>
 '<label>'+k.toUpperCase()+number(id+'.'+k,p[k as keyof Point])+'</label>').join('')+'</div>'
const opt='draft.options.'
const color=(k:string,v:string|undefined,label:string)=>field(label,text(k,v,'继承道路材质'))
function editBands(parts:Band[],key:string){
 return parts.map((b,i)=>{
  const id=key+'.'+i
  return '<div class="rnBand">'+line(select(id+'.kind',b.kind,bands)+n(id+'.width',b.width,1,255)+
   small('raise:'+id,'条带上移','ChevronUp')+small('drop:'+id,'移除条带','X'))+
   line(text(id+'.material',b.material,'继承材质 ID')+select(id+'.direction',b.direction??'both',directions))+'</div>'
 }).join('')+button('band:'+key,'添加条带','Plus')
}
function spans(s:State,list:RoadSpan[]){
 const i=Math.min(s.span,Math.max(0,list.length-1)),v=list[i],k=opt+'spans.'+i+'.'
 const selectPart=select('span',i,Object.fromEntries(list.map((q,j)=>[j,(j+1)+' · '+structures[q.kind]+'　'+q.from.toFixed(0)+'–'+q.to.toFixed(0)+' 格'])))
 return (v?line(selectPart+small('spanDelete','删除分段','Trash2'))+
  field('结构类型',select(k+'kind',v.kind,structures))+
  pair(decimal('起点',k+'from',v.from,0,100000),decimal('终点',k+'to',v.to,0,100000))+
  color(k+'material',v.material,'本段路面')+
  pair(f('灯距',k+'lampSpacing',v.lampSpacing??s.draft.options?.lampSpacing??preset(s.draft.grade).lampSpacing,4,1024),
   f('净空',k+'clearance',v.clearance??s.draft.options?.clearance??preset(s.draft.grade).clearance,2,64))+
  (v.kind==='ground'?pair(f('挖深',k+'maxCut',v.maxCut??2),f('填高',k+'maxFill',v.maxFill??2)):
   v.kind==='tunnel'?color(k+'lining',v.lining,'衬砌')+color(k+'light',v.light,'照明'):
    f('桥墩间距',k+'pierSpacing',v.pierSpacing??16,1)+flag('保留水道',k+'keepWater',v.keepWater!==false)+color(k+'rail',v.rail,'护栏'))+
  color(k+'foundation',v.foundation,'基础')+
  (v.section?editBands(v.section,k+'section')+button('inherit','恢复全路断面'):button('override','单独编辑本段断面')):'')+
  button('spanAdd','新增里程分段','Plus')+'<p>沿起点累计水平里程。各分段不能重叠，未覆盖路段沿用地面断面。</p>'
}
function draw(s:State,styles:Record<string,string>){
 const r=suggest(s),d=s.draft,o=d.options!,def=preset(d.grade),points=d.controls!
 const old=s.project.objects.find(v=>v.id===d.id),a=old?.kind==='road'?old:undefined
 const p=points[s.node],shape=o.shape??'line',loop=['loop','circle','roundabout'].includes(shape)
 const n=r?.network??a?.network
 const parts=o.section??n?.section??def.section
 const target=Object.fromEntries(localRoads(s.project,s.area).filter(v=>v.id!==d.id).map(v=>[v.id,v.name+' · '+v.id]))
 const turns=o.turns??n?.turns??[],crossings=o.crossings??n?.crossings??[]
 return row(d.replace?'编辑道路':'新建道路',field('道路名称',text('draft.options.name',o.name??a?.name??def.name))+
  field('等级',select('draft.grade',d.grade,grades))+
  field('线形',select(opt+'shape',shape,shapes))+
  (['rounded','roundabout','circle'].includes(shape)?decimal('半径',opt+'radius',o.radius??(shape==='rounded'?def.minRadius:p&&points[1]?Math.round(Math.hypot(points[1].x-points[0].x,points[1].z-points[0].z)):16),1):'')+
  pair(f('层号',opt+'layer',o.layer??0,-64,64),field('方向',select(opt+'direction',o.direction??'both',directions)))+
  flag('互通匝道',opt+'connector',o.connector==='ramp'))+
 row('控制点 · '+points.length,(p?line(select('node',s.node,Object.fromEntries(points.map((v,i)=>[i,'P'+(i+1)+'　'+xyz(v)])))+
   small('insert','插入中点','Plus')+small('erase','删除控制点','Minus'))+term('draft.controls.'+s.node,p):'')+
   line(button('clear','重新落点','PenLine')+button('reverse','反转顺序','ArrowLeftRight'))+
   '<p>'+esc(shape==='arc'?'依次放置起点、经过点和终点。':shape==='circle'||shape==='roundabout'?'拖动第一个点移动圆心，第二个点调整半径。':'点击地图增加控制点，拖动移动。按住 Alt 暂停同层吸附。')+'</p>')+
 group('section','断面 · 总宽 '+sectionWidth(parts)+' 格',editBands(parts,opt+'section')+
  pair(f('灯距',opt+'lampSpacing',o.lampSpacing??def.lampSpacing,4,1024),f('净空',opt+'clearance',o.clearance??def.clearance,2,64))+
  pair(f('半径下限',opt+'minRadius',o.minRadius??def.minRadius,1),decimal('坡度 1∶','ratio',1/(o.maxSlope||def.maxSlope),1,256))+
  pair(flag('标线',opt+'markings',o.markings??def.markings),flag('路灯',opt+'lamps',o.lamps??d.grade<'L6'))+
  flag('车辆通行',opt+'vehicles',o.vehicles??def.vehicles)+pair(flag('货运',opt+'freight',o.freight??def.freight),flag('步行',opt+'pedestrians',o.pedestrians??def.pedestrians))+
  button('reset','恢复等级预设','RefreshCw'))+
 group('segments','结构与分段 · '+(o.spans??n?.spans??[]).length,spans(s,o.spans??n?.spans??[]))+
 group('ports','接点、过街与转向',(!loop?[0,1].map(i=>pair(field(i?'终点':'起点',select('draft.ends.'+i,d.ends?.[i]??'open',ends)),
  f('层','draft.endLayers.'+i,d.endLayers?.[i]??o.layer??0,-64,64))).join(''):'')+
  crossings.map((q,i)=>line('<span>过街 '+xyz(q)+'</span>'+f('宽',opt+'crossings.'+i+'.width',q.width??2,1,64)+small('uncross:'+i,'移除','X'))).join('')+
  (d.grade!=='L1'?button('cross','地图点取过街位置','MapPin',s.tool==='cross'?'on':'bordered'):'')+
  turns.map((v,i)=>line('<span>'+esc(v.allow?'允许':'禁止')+'转入 '+esc(target[v.to]??v.to)+' · '+xyz(v.at)+'</span>'+small('unturn:'+i,'移除','X'))).join('')+
  (Object.keys(target).length?field('转入',select('pick',s.pick,{'':'选择道路',...target}))+line(button('turn','禁转位置')+button('turnAllow','允许转入')):'<p>绘制相交道路后可添加转向规则。</p>'))+
 group('paint','风格与材质',field('风格',select(opt+'style',o.style?.id??'',styles))+
  color(opt+'material',o.material??r?.material,'路面')+color(opt+'sidewalkMaterial',o.sidewalkMaterial??r?.sidewalkMaterial,'人行道')+
  color(opt+'markingMaterial',o.markingMaterial??r?.markingMaterial,'标线')+color(opt+'lampMaterial',o.lampMaterial,'灯头')+
  color(opt+'poleMaterial',o.poleMaterial,'灯杆')+color(opt+'plinthMaterial',o.plinthMaterial,'灯座')+
  '<p>风格只替换默认配色，手工条带和分段覆盖继续生效。</p>')
}
function automated(s:State,styles:Record<string,string>,buildings:Record<string,string>){
 const a=s.auto
 const actions=(key:string,title:string)=>button('pin:'+key,title,'MapPin',s.tool===key?'on':'bordered')
 return row('外部接点 · '+a.connections.length+' / 8',a.connections.map((q,i)=>line(term('auto.connections.'+i,q)+small('removeStart:'+i,'移除','X'))).join('')+
  actions('external','地图添加接点')+'<p>前两个接点决定骨干走向。坐标 Y 为铺装表面方块。</p>')+
  row('服务目标 · '+a.targets!.length,a.targets!.map((q,i)=>'<div class="rnBand">'+line(select('auto.targets.'+i+'.kind',q.kind,services)+
  small('removeEnd:'+i,'移除','X'))+term('auto.targets.'+i,q)+field('入口',select('auto.targets.'+i+'.building',q.building??'',buildings))+'</div>').join('')+
  line(actions('freight','厂门')+actions('home','住宅')+actions('park','公园'))+
  (Object.keys(buildings).length>1?button('doors','读取选区内建筑入口','Building2'):'')+
  '<p>地图点取服务位置，或选取已建对象关联真实楼门。</p>')+
  row('启用等级与间距',GRADES.map(g=>{
   const cfg=a.grades[g]
   return '<div class="rnGrade">'+line(check('enable.'+g,!!cfg)+'<span>'+esc(grades[g])+'</span>'+
    (cfg?f('间距','auto.grades.'+g+'.spacing',cfg.spacing??0,0,1024):''))+
    (cfg?select('auto.grades.'+g+'.style',cfg.style?.id??'',styles):'')+'</div>'
  }).join('')+'<p>间距为 0 时仅按需求接入，不增设等距支路。</p>')+
  row('选线条件',field('优先方案',select('auto.prefer',a.prefer??'',{'':'最低代价',direct:'直达',detour:'绕行',bridge:'架桥',tunnel:'穿山'}))+
   field('匝道方向',select('auto.rampDirection',a.rampDirection??'both',directions))+
   flag('保留水道','auto.keepWater',a.keepWater!==false)+f('规划种子','auto.seed',a.seed??1997,0,2147483647))
}
export function form(s:State){
 const {mode,area,project,route,request}=s,roads=localRoads(project,area)
 const building={'':'按地图位置',...Object.fromEntries(project.objects.filter(o=>o.kind==='building'&&!o.hidden).map(o=>[o.id,o.name+' · '+o.id]))}
 const choices={'':'自动识别',...Object.fromEntries(roads.map(r=>[r.id,r.name+' · '+r.id]))}
 const styles={'':'沿用当前配色',...Object.fromEntries(listStyles(project).filter(v=>v.appliesTo.includes('road')).map(v=>[v.id,v.name]))}
 const extent=['X','Z','Y'].map(k=>{
  const lo=('min'+k) as keyof typeof area,hi=('max'+k) as keyof typeof area
  return line('<span>'+k+'</span>'+n('area.'+lo,area[lo],-29999983,29999983)+'<span>至</span>'+n('area.'+hi,area[hi],-29999983,29999983))
 }).join('')
 if(request)return row('外部路网提案','<p>仅在当前窗口试算。核对路线、断面、影响清单后再确认。</p>'+
   (request.auto?'<p>自动布线 · '+esc(Object.keys(request.auto.grades).join('、'))+'</p>':'')+
   (request.roads??[]).map(r=>'<p>'+r.grade+' '+esc(r.id)+' · '+(r.controls?.length??0)+' 个控制点</p>').join('')+
   (request.remove??[]).map(id=>'<p class="warn">移除 '+esc(id)+'</p>').join('')+
   '<details><summary>查看全部参数</summary><pre>'+esc(JSON.stringify(request,null,2))+'</pre></details>')
 const tabs='<div class="rnTabs">'+Object.entries(modes).filter(([k])=>k!=='review').map(([k,v])=>
  button('mode:'+k,v,'',mode===k?'on':'')).join('')+'</div>'
 let body=''
 if(mode==='draw')body=draw(s,styles)
 if(mode==='auto')body=automated(s,styles,building)
 if(mode==='inspect')body=row('路线检查',flag('指定路线','testRoute',!!route)+
   (route?field('方式',select('route.mode',route.mode,{walk:'步行',vehicle:'普通车行',freight:'货运'}))+
   field('建筑',select('route.building',route.building??'',building))+
   (['from','to'] as const).map(k=>'<div class="rnBand">'+line(button('pin:'+k,k==='from'?'起点':'终点','MapPin',s.tool===k?'on':'bordered')+
    select('route.'+k+'Road',route[k==='from'?'fromRoad':'toRoad']??'',choices))+term('route.'+k,route[k])+'</div>').join('')+
   '<p>指定建筑时默认从门口出发。步行终点须在人行道、步道或过街点上。</p>':
   '<p>只读复核选区内的分层接点。先选定路线，可逐格查询支撑、净空和禁转原因。</p>'))
 if(mode==='batch')body=row('批量修改',flag('移除所选道路','remove',s.remove)+
  (s.remove?'<p class="warn">先检查受影响的地块和入口，确认后可整体撤销。</p>':field('指定等级',select('batchGrade',s.batchGrade,grades)))+
  line(button('old','选中未分级')+button('none','全部取消'))+
  roads.map((r,i)=>field((r.network?.grade??'未分级')+' · '+esc(r.name),check('choose.'+i,s.chosen.has(r.id)))).join('')+
  (!roads.length?'<p>当前范围内没有道路。</p>':''))
 const limits=s.limits
 const notice=limits&&(limits.noBuild?.length||limits.keepIds?.length)?
  '<p class="rnBox">已带入 '+(limits.noBuild?.length??0)+' 处禁建区与 '+(limits.keepIds?.length??0)+' 项保留对象</p>':''
 return tabs+notice+body+group('region','规划范围 · '+(area.maxX-area.minX+1)+' × '+(area.maxZ-area.minZ+1),extent+
  f('落点标高','base',s.base,-2048,2047)+button('fit','按范围取样','RefreshCw'))
}
