import {$,escapeHtml as esc} from '../api'
import type {Project} from '../model'
import {listStyles} from '../styles/presets'
import type {StyleKind} from '../styles/types'
import {check,get,select} from '../ui'
import type {DistrictSpec,DistrictStyles,Use,Zoning} from '../urban/types'
import {uses} from './diagram'

export const purposes=Object.keys(uses) as Use[]
const kinds:StyleKind[]=[...purposes,'road']
const zones={any:'不限',west:'西侧',east:'东侧',north:'北侧',south:'南侧',main:'主路沿街'}
export const styleKey=(local:boolean,kind:StyleKind)=>(local?'localStyle.':'planStyle.')+kind
const zoneKey=(kind:Use)=>'planZone.'+kind
export function planChoices(project:Project){
 const presets=listStyles(project)
 function picker(k:StyleKind,local=false){
  const options=Object.fromEntries(presets.filter(p=>p.appliesTo.includes(k)).map(p=>[p.id,p.name+' · '+p.revision]))
  return select(styleKey(local,k),'',{'':local?'沿用当前风格':'默认外观',...options})
 }
 function read(selected:StyleKind[],local:boolean){
  const styles:DistrictStyles={}
  for(const k of selected){
   const id=get(styleKey(local,k)).value
   if(!id)continue
   const p=presets.find(s=>s.id===id)
   if(!p)throw Error('找不到所选风格，请重新打开规划窗口')
   styles[k]={id,revision:p.revision}
  }
  return styles
 }
 const labels={...uses,road:'道路'}
 const common=presets.filter(p=>kinds.every(k=>p.appliesTo.includes(k)))
 const fields='<div class="planGroup"><div class="planRow"><b>用途与风格</b>'+
  '<select aria-label="统一指定风格" id="planTheme"><option value="">统一风格…</option><option value=":">恢复默认</option>'+
  common.map(p=>'<option value="'+esc(p.id)+'">'+esc(p.name)+' · '+p.revision+'</option>').join('')+'</select></div>'+
  kinds.map(k=>'<div class="planUseRow"><span>'+labels[k]+'</span>'+
   (k==='road'?'<span>全部路网</span>':select(zoneKey(k),'any',zones))+picker(k)+'</div>').join('')+
  '<p>可分别选择风格，名称后为修订号。沿街优先靠近主干路。</p>'+
  '<label class="planRow">'+check('appearance',false)+'临街立面变化</label>'+
  '<p>为新建住宅和商铺生成不同立面。指定风格优先，林荫商住街不参与。</p></div>'
 return {
  fields,picker,
  init(){
   const theme=$<HTMLSelectElement>('planTheme')
   theme.onchange=()=>{
    if(!theme.value)return
    for(const kind of kinds)get(styleKey(false,kind)).value=theme.value===':'?'':theme.value
    theme.value=''
   }
  },
  write(spec:DistrictSpec){
   get('appearance').checked=spec.appearance==='frontage-v1'
   for(const k of kinds){
    if(k!=='road')get(zoneKey(k)).value=spec.zoning?.[k]??'any'
    get(styleKey(false,k)).value=spec.styles?.[k]?.id??''
   }
  },
  read(){
   const styles=read(kinds,false)
   const appearance=get('appearance')
   const zoning=Object.fromEntries(purposes.map(k=>[k,get(zoneKey(k)).value]).filter(([,d])=>d!=='any')) as Zoning
   return {...(Object.keys(styles).length?{styles}:{}),...(Object.keys(zoning).length?{zoning}:{}),
    ...(!appearance.disabled&&appearance.checked?{appearance:'frontage-v1' as const}:{})}
  },
  local:(selected:Use[])=>read(selected,true)
 }
}
