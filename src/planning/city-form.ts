import {$,escapeHtml as esc} from '../api'
import {citySpec} from '../city/spec'
import {defaultRiver} from '../city/land-defaults'
import type {CityEdit,CitySpec,XZ} from '../city/types'
import {limit,type Bounds,type Project} from '../model'
import {check,field,get,input,number,pair,select} from '../ui'
import type {DistrictCandidate} from '../urban/types'
import type {planningMap} from './map'

const limits={
 hills:['北丘高度',0,64,12],trees:['树冠覆盖 %',0,100,22],
 minWidth:['最窄河宽',2,96,12],maxWidth:['最宽河宽',2,96,24],
 waterY:['水面 Y',-2048,2047,62],depth:['河床深度',1,32,4],bank:['岸带宽度',1,16,5]
} as const
const flags={walk:'滨河步道',required:'数量必须达标',beach:'内弯沙滩',biomes:'按区域设群系'}
const names={waterBiome:'水面',hillBiome:'北丘',bankBiome:'岸带'}
const n=(k:keyof typeof limits)=>{
 const [label,min,max,v]=limits[k]
 return field(label,number('city.'+k,v,min,max),true)
}
const grades={L1:'L1',L2:'L2',L3:'L3',L4:'L4',L5:'L5',L6:'L6',L7:'L7'}
const flag=(k:keyof typeof flags)=>'<label>'+check('city.'+k,true)+flags[k]+'</label>'
const choices={off:'仅街区',new:'新建河道',existing:'沿用现有河流',none:'不安排水系'}
export function cityFields(){
 return `<section class="planGroup" id="cityControls">
  <div class="planRow"><b>地貌与城市</b>${select('city.water','off',choices)}</div>
  <div id="citySettings" hidden>
   <div id="cityChannel">
    ${pair(n('minWidth'),n('maxWidth'))}${pair(n('waterY'),n('depth'))}
    <div class="planRow"><b>河道控制点</b><button type="button" id="resetRiver">恢复默认线</button></div>
    <select id="riverPoint" aria-label="河道控制点"></select>
    ${pair(field('X',number('riverX',0)),field('Z',number('riverZ',0)))}
    <p>拖动蓝点可调河岸走向。首尾沿西、东边界移动。</p>
   </div>
   ${pair(n('hills'),n('trees'))}
   ${pair(n('bank'),field('大道',select('city.boulevard','L2',{L2:'L2',L3:'L3'}),true),
    field('街道',select('city.street','L4',{L3:'L3',L4:'L4',L5:'L5'}),true))}
   <div class="cityFlags">${flag('beach')}${flag('biomes')}${flag('walk')}${flag('required')}</div>
   <details id="cityBiome"><summary>群系与地层来源</summary>
    ${Object.entries(names).map(([k,label])=>field(label,input('city.'+k,''))).join('')}
    <p id="citySource"></p>
   </details>
   <div id="cityChange" hidden>
    <div class="planRow"><b>锁定设计</b><button type="button" id="cityLock"></button></div>
    <select id="cityObject" aria-label="锁定水系、地貌、道路或建筑"></select>
    <div id="cityGrade" hidden>${field('调整等级',select('changeGrade','',{'':'沿用',...grades}))}</div>
    <p id="cityImpact"></p>
   </div>
  </div>
 </section>`
}

export function cityForm(project:Project,area:Bounds,map:ReturnType<typeof planningMap>,dirty:()=>void){
 const water=get('city.water'),section=$('cityControls'),handle=$<HTMLSelectElement>('riverPoint')
 const object=$<HTMLSelectElement>('cityObject'),lock=$('cityLock'),grade=get('changeGrade')
 const locked=new Set<string>(),regrade=new Map<string,keyof typeof grades>()
 let line:XZ[]=[],current:DistrictCandidate|undefined,source:CitySpec['source']
 function handles(i=0){
  handle.innerHTML=line.map(({x,z},j)=>'<option>'+(j===0?'西侧入水':j===line.length-1?'东侧出水':'控制点 '+(j+1))+
   ' · '+x+', '+z+'</option>').join('')
  handle.selectedIndex=i
  if(line[i]){
   get('riverX').disabled=i===0||i===line.length-1
   get('riverX').value=String(line[i].x)
   get('riverZ').value=String(line[i].z)
  }
  map.handles(line)
 }
 function move(i:number,q:XZ){
  if(!line[i])return
  const x=i===0?area.minX:i===line.length-1?area.maxX:limit(q.x,line[i-1].x+1,line[i+1].x-1)
  line[i]={x,z:limit(q.z,area.minZ,area.maxZ)}
  handles(i);dirty()
 }
 function impact(){
  const id=object.value,o=current?.items.find(item=>item.id===id)
  lock.textContent=locked.has(id)?'解锁对象':'锁定对象'
  grade.value=regrade.get(id)??''
  $('cityGrade').hidden=o?.kind!=='road'
  const links=current?.city?.record.links??[]
  const others=links.filter(l=>l.needs.includes(id))
  const affected=others.map(l=>current?.items.find(q=>q.id===l.id)?.name??l.id)
  const details=current?.city?.routes.filter(r=>r.roads.includes(id))
  const label=$('cityImpact')
  label.textContent='已锁定 '+locked.size+' 项 · 依赖 '+others.length+' 项'+(details?.length?' · 途经 '+details.length+' 条路线':'')+
   (others.length?'。复查 '+affected.slice(0,3).join('、')+(others.length>3?'等':''):'')
  label.title=affected.join('、')
 }
 function write(city?:CitySpec){
  water.value=city?.water??'off'
  $('citySettings').hidden=!city
  $('cityChannel').hidden=city?.water!=='new'
  $('cityChange').hidden=!current
  $('planning').classList.toggle('joint',!!city)
  line=structuredClone(city?.river??[])
  handles()
  if(!city)return
  for(const [k,v] of Object.entries(city)){
   if(v===undefined||typeof v==='object')continue
   if(typeof v==='boolean')get('city.'+k).checked=v
   else get('city.'+k).value=String(v)
  }
  get('city.beach').disabled=city.water==='none'
  showSource(city.source)
 }
 function showSource(layer?:CitySpec['source']){
  source=layer
  $('citySource').textContent=source?'图层 '+source.id+' · 修订 '+source.revision+
   (source.recipeId?' · 配方 '+source.recipeId+' 第 '+source.recipeRevision+' 版':''):'读取当前可见地形'
 }
 function read(){
  if(water.value==='off')return
  const values:Record<string,unknown>={water:water.value,river:line,source}
  for(const k of Object.keys(limits))values[k]=get('city.'+k).valueAsNumber
  for(const k of Object.keys(flags))values[k]=get('city.'+k).checked
  for(const k of ['boulevard','street',...Object.keys(names)])values[k]=get('city.'+k).value.trim()
  return citySpec(project,area,values)
 }
 object.onchange=impact
 lock.onclick=()=>{
  const id=object.value
  if(locked.has(id))locked.delete(id);else locked.add(id)
  impact();dirty()
 }
 handle.onchange=()=>handles(handle.selectedIndex)
 $('resetRiver').onclick=()=>{line=defaultRiver(area);handles();dirty()}
 get('riverX').onchange=get('riverZ').onchange=()=>{
  const x=get('riverX').valueAsNumber,z=get('riverZ').valueAsNumber
  if(Number.isInteger(x)&&Number.isInteger(z))move(handle.selectedIndex,{x,z})
  else handles(handle.selectedIndex)
 }
 section.oninput=e=>{
  if(e.target===object||e.target===handle)return
  if(e.target===water){
   if(water.value==='off')write()
   else if(water.value==='new'&&area.minX===area.maxX){
    const city=citySpec(project,area,{water:'none'})
    write({...city,water:'new',river:defaultRiver(area)})
   }else write(citySpec(project,area,{water:water.value}))
  }
  if(e.target===grade){
   if(grade.value)regrade.set(object.value,grade.value as keyof typeof grades)
   else regrade.delete(object.value)
   impact()
  }
  dirty()
 }
 return {move,read,write,
  bounds(b:Bounds){
   if((Object.keys(b) as (keyof Bounds)[]).every(k=>b[k]===area[k]))return
   const origin=area
   area=b
   if(water.value==='off')return
   // Preserve tuning and normalized bends as the planning frame changes.
   // A one-column frame can be drawn temporarily while editing a number.
   if(water.value==='new'){
    const scale=(n:number,lo:number,hi:number,a:number,b:number)=>a+Math.round((n-lo)*(b-a)/Math.max(1,hi-lo))
    const moved=line.map(p=>({x:scale(p.x,origin.minX,origin.maxX,area.minX,area.maxX),
     z:scale(p.z,origin.minZ,origin.maxZ,area.minZ,area.maxZ)}))
    line=moved.length>=2&&moved.every((p,i)=>!i||p.x>moved[i-1].x)?moved:defaultRiver(area)
    handles()
   }
   const level=get('city.waterY')
   if(Number.isInteger(level.valueAsNumber))level.value=String(limit(level.valueAsNumber,area.minY,area.maxY))
   showSource(citySpec(project,area,{water:'none'}).source)
  },
  mode(c?:DistrictCandidate){
   current=c?.city?c:undefined
   section.hidden=!!c&&!current
   ;(water.querySelector('option') as HTMLOptionElement).disabled=!!current
   $('cityChange').hidden=!current
   if(!current)return
   locked.clear();regrade.clear()
   current.city!.locks.forEach(id=>locked.add(id))
   write(current.spec.city)
   object.innerHTML=current.items.filter(o=>o.kind!=='prefab').map(o=>'<option value="'+esc(o.id)+'">'+
    esc(o.name+(o.kind==='road'?' · '+o.network?.grade:''))+'</option>').join('')
   impact()
  },
  apply(edit?:CityEdit){
   const base=current?.spec.city
   if(!base||!edit)return
   if(edit.params)write(citySpec(project,area,{...base,...edit.params}))
   for(const id of edit.lockIds??[])locked.add(id)
   for(const id of edit.unlockIds??[])locked.delete(id)
   for(const q of edit.grades??[])regrade.set(q.id,q.grade)
   impact()
  },
  edit():CityEdit|undefined{
   if(!current)return
   const base=current.spec.city!,values=read()
   if(!values)throw Error('重算时请保留联合规划模式')
   const params=Object.fromEntries(Object.entries(values).filter(([k,v])=>
    JSON.stringify(v)!==JSON.stringify(base[k as keyof CitySpec])))
   const old=new Set(current.city!.locks)
   return {params,lockIds:[...locked].filter(id=>!old.has(id)),unlockIds:[...old].filter(id=>!locked.has(id)),
    grades:[...regrade].map(([id,grade])=>({id,grade}))}
  }}
}
