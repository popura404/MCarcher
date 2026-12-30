import {$,escapeHtml as esc} from '../api'
import {center,type Bounds} from '../model'
import {check,field,get,icon,number,pair,select} from '../ui'
import type {DistrictCandidate,DistrictRevision,Use} from '../urban/types'
import {half} from '../urban/intent-site'
import {range} from './assistant'
import {eraNames,estatePlinth,type EstateEdit,type EstateEra,type WallStyle,type WalkSurface} from '../estate/spec'
import {wallNames,surfaceNames} from './estate-form'
import type {Facade} from '../../engine/model.ts'
import {purposes,styleKey,type planChoices} from './choices'
import {lotLabel,uses} from './diagram'
import type {planningMap} from './map'

const regions={all:'整个街区',west:'西半区',east:'东半区',north:'北半区',south:'南半区',custom:'自定范围'}
const selected=(k:Use)=>get('editUse.'+k).checked
const qty=(k:Use)=>get('editCount.'+k)
const directions=(a:Bounds)=>({all:a,west:half(a,'west'),east:half(a,'east'),north:half(a,'north'),south:half(a,'south')})
const controls=(label:string,id:string,symbol:string)=>'<button type="button" id="'+id+'">'+icon(symbol)+label+'</button>'
export function revisionFields(choices:ReturnType<typeof planChoices>){
 return `<div class="planGroup" id="estateEdit" hidden>
  ${field('本次调整',select('estateChange','gate',{gate:'移动院门',resize:'栋数与拥挤度',plinth:'单栋台基',era:'整院更换年代',finish:'围墙与铺装',facade:'单栋立面'}))}
  <div id="editEstateResize" hidden>
  ${pair(field('目标栋数',number('resizeCount',6,1,32)),field('拥挤度',number('resizeCrowding',45,0,100)))}
  <p>在原院界内重排。减少栋数会从末号楼开始撤出，请先查看移除清单。锁定或手改冲突时会停止。</p>
  </div><div id="editEstatePlinth" hidden>
  ${pair(field('楼号',number('plinthHome',1,1,32)),field('新台基高',number('newPlinth',2,0,4)))}
  <p>联动调整本栋首层、门廊、直梯及院内支路，保留其他住宅。</p>
  </div>
  <div id="editEstateGate">
  ${field('选择院门',select('editGateKey','',{}))}
  <p id="estateGateHint"></p>
  ${field('新偏移',number('newGateOffset',0,0,1023))}
  <p>保留楼位与院内主路，复核每栋住宅到公共道路的通路。</p>
  </div><div id="editEstateEra" hidden>
  ${field('年代与风格',select('newEra','garden',eraNames))}
  ${field('参数处理',select('newEraMode','',{'':'同年代沿用，换年代采用默认值',keep:'保留当前手填值',keepWall:'保留围墙，其余按年代',reset:'恢复该年代默认值'}))}
  <p>按年代重新布置楼栋和院路。试算后请核对变化清单与各楼出口。</p>
  </div><div id="editEstateFinish" hidden>
  ${field('围墙',select('newWall','',{'':'保留原围墙',...wallNames}))}
  ${field('门牌',select('newPlaques','',{'':'保留原门牌',yes:'彩色门牌',no:'取消门牌'}))}
  ${field('铺装',select('newSurface','',{'':'保留原铺装',...surfaceNames}))}
  </div><div id="editEstateFacade" hidden>
  ${field('楼号',number('editHome',1,1,32))}
  ${field('立面',select('newFacade','frame',{classic:'经典',frame:'明框柱网',ribbon:'横向带窗',masonry:'砖砌',loggia:'内廊阳台'}))}
  <p>仅改变所选住宅的立面，沿用小区年代和楼位。</p>
  </div>
 </div><div id="ordinaryEdit"><div class="planGroup">
  <div class="planRow"><b>重算范围</b>${controls('框选调整范围','drawEdit','SquareDashed')}</div>
  ${select('editRegion','all',regions)}<p id="editBounds"></p>
  <p>只调整范围内已勾选的用途，数量为整片目标，含保留建筑。</p>
  ${purposes.map(k=>'<div class="editUse"><label>'+check('editUse.'+k,true)+uses[k]+'</label>'+
    number('editCount.'+k,0,0,128)+choices.picker(k,true)+'</div>').join('')}
  ${pair(field('新楼间距',number('editGap',3,1,32),true),field('随机种子',number('editSeed',1997,0,2147483647),true))}
 </div>
 <div class="planGroup">
  <div class="planRow"><b>锁定地块</b>${controls('框选锁定区','drawLock','Lock')}</div>
  <div class="planLockByUse">${purposes.map(k=>'<button type="button" data-lock-use="'+k+'">'+uses[k]+'</button>').join('')}
   <button type="button" id="releaseLocks">全部解锁</button></div>
  <p>点击用途可锁定该类地块，点选地图上的地块可单独锁定。金色描边表示锁定。</p>
  <p id="lockStats"></p>
  <div id="editLocks"></div>
 </div>
 <div class="planGroup">
  <div class="planRow"><b>调整新路网</b></div>
  <div class="planRow"><select id="editRoad" aria-label="选择要移除的新道路"></select>
   <button type="button" id="removeNewRoad" class="bordered">移除</button></div>
  <div id="editRemoved"></div>
  <label class="editRelocate">${check('editRebuild',false)}允许重排失去接路的建筑</label>
  <p>移除后必须重新检查通行。锁定、范围外和未选用途的建筑不会移动。</p>
 </div></div>`
}

type DrawMode='lock'|'edit'|''
export function planningRevision(map:ReturnType<typeof planningMap>,choices:ReturnType<typeof planChoices>,dirty:()=>void){
 const locks=new Set<string>(),boxes:Bounds[]=[],removed=new Set<string>()
 const edit=$('planRevision'),region=get('editRegion'),ask=$<HTMLSelectElement>('editRoad')
 const remove=$<HTMLButtonElement>('removeNewRoad'),list=$('editLocks')
 const drawEdit=$('drawEdit'),drawLock=$<HTMLButtonElement>('drawLock')
 let site:DistrictCandidate|undefined,area:Bounds|undefined,drawing:DrawMode=''
 function overlay(){
  map.adjust({area,locks:boxes,lotIds:locks,removed})
  map.blockMode(!!drawing,drawing==='lock'?'#f8cf6a':'#94c8ff')
  drawEdit.classList.toggle('on',drawing==='edit')
  drawLock.classList.toggle('on',drawing==='lock')
  drawEdit.innerHTML=icon('SquareDashed')+(drawing==='edit'?'取消框选':'框选调整范围')
  drawLock.innerHTML=icon('Lock')+(drawing==='lock'?'取消框选':'框选锁定区')
  drawLock.disabled=boxes.length>=64
  $('editBounds').textContent=drawing?'在图上拖动，'+(drawing==='lock'?'锁定保留地块':'指定重算范围'):range(area??site!.spec.area)
 }
 function toggles(){
  for(const k of purposes){
   qty(k).disabled=get(styleKey(true,k)).disabled=!selected(k)
   qty(k).setAttribute('aria-label',uses[k]+'目标数量')
   get(styleKey(true,k)).setAttribute('aria-label',uses[k]+'局部风格')
  }
 }
 const row=(label:string,index:number,verb:string)=>
  '<div class="planRow"><button type="button" data-locate="'+index+'">'+icon('LocateFixed')+'<span>'+esc(label)+'</span></button>'+
  '<button type="button" class="tiny" title="'+verb+'" data-drop="'+index+'">'+icon('X')+'</button></div>'
 function refresh(){
  if(!site)return
  const c=site
  $('lockStats').textContent='锁定 '+locks.size+' 块地 · '+boxes.length+' 片范围'
  list.innerHTML=boxes.map((b,i)=>row(range(b),i,'移除范围')).join('')+
   c.lots.map((l,i)=>locks.has(l.id)?row(lotLabel(i)+(l.use?' · '+uses[l.use]:''),i+boxes.length,'解锁地块'):'').join('')
  const roads=c.network.roads
  ask.innerHTML='<option value="">选择新道路…</option>'+roads.map(s=>removed.has(s.id)?'':
   '<option value="'+esc(s.id)+'">'+esc(s.road.name)+'</option>').join('')
  remove.disabled=true
  $('editRemoved').innerHTML=roads.map((s,i)=>removed.has(s.id)?row(s.road.name,i,'恢复道路'):'').join('')
  overlay();toggles()
 }
 function changed(){dirty();refresh()}
 function draw(mode:DrawMode){
  drawing=drawing===mode?'':mode
  dirty();overlay()
 }
 function setArea(box:Bounds|undefined){
  area=box
  const match=box&&Object.entries(directions(site!.spec.area)).find(([,b])=>
   (Object.keys(b) as (keyof Bounds)[]).every(key=>b[key]===box[key]))
  region.value=match?.[0]??(box?'custom':'all')
 }
 function apply(revision:DistrictRevision={}){
  if(!site)return
  drawing=''
  const {spec}=site
  $('estateEdit').hidden=!spec.estate
  $('ordinaryEdit').hidden=!!spec.estate
  if(spec.estate){
   const gates=spec.estate.gates,picker=get('editGateKey') as unknown as HTMLSelectElement
   picker.replaceChildren(...gates.map((g,i)=>new Option((i?'侧门 '+i:'主门')+' · '+g.offset+' 格',g.key)))
   const change=revision.estate,mode=get('estateChange')
   mode.value=!change||'gateOffset' in change?'gate':'era' in change?'era':'facade' in change?'facade':
    'plinthHeight' in change?'plinth':'count' in change||'crowding' in change?'resize':'finish'
   const chooseEdit=()=>{
    for(const part of ['Gate','Era','Finish','Facade','Resize','Plinth'])$('editEstate'+part).hidden=mode.value!==part.toLowerCase()
   }
   mode.onchange=chooseEdit
   chooseEdit()
   const home=get('plinthHome'),height=get('newPlinth')
   home.max=String(spec.counts.residential)
   home.value=String(change&&'plinthHeight' in change?change.home:1)
   home.oninput=()=>{height.value=String(estatePlinth(spec.estate!,home.valueAsNumber))}
   height.value=String(change&&'plinthHeight' in change?change.plinthHeight:estatePlinth(spec.estate,1))
   get('resizeCount').value=String((change&&'count' in change?change.count:undefined)??spec.counts.residential)
   get('resizeCrowding').value=String((change&&'crowding' in change?change.crowding:undefined)??spec.estate.crowding)
   get('newEra').value=change&&'era' in change?change.era:spec.estate.era??'garden'
   get('newEraMode').value=change&&'era' in change?change.eraMode??'':''
   get('newWall').value=change&&'wall' in change?change.wall?.style??'':''
   const plaques=change&&'wall' in change?change.wall?.plaques:undefined
   get('newPlaques').value=plaques===undefined?'':plaques?'yes':'no'
   get('newSurface').value=change&&'walk' in change?change.walk?.surface??'':''
   get('editHome').max=String(spec.counts.residential)
   get('editHome').value=String(change&&'home' in change?change.home:1)
   get('newFacade').value=change&&'facade' in change?change.facade:'frame'
   if(change&&'gateKey' in change&&change.gateKey)picker.value=change.gateKey
   const choose=()=>{
    const gate=gates[picker.selectedIndex],axis=gate.side==='north'||gate.side==='south'?'X，正向为东':'Z，正向为南'
    $('estateGateHint').textContent=({north:'北门',south:'南门',east:'东门',west:'西门'})[gate.side]+' → '+gate.targetRoadIds[0]+' · 当前偏移 '+gate.offset+' 格。从最小 '+axis+'。'
    get('newGateOffset').value=String(gate.offset)
   }
   choose()
   picker.onchange=choose
   if(change&&'gateOffset' in change)get('newGateOffset').value=String(change.gateOffset)
   map.adjust()
   return
  }
  setArea(revision.area)
  revision.lockLotIds?.forEach(id=>locks.add(id))
  for(const b of revision.lockAreas??[]){
   if(!boxes.some(a=>(Object.keys(b) as (keyof Bounds)[]).every(key=>a[key]===b[key])))boxes.push(b)
  }
  for(const k of purposes){
   get('editUse.'+k).checked=!revision.uses||revision.uses.includes(k)
   qty(k).value=String(revision.counts?.[k]??spec.counts[k])
   get(styleKey(true,k)).value=revision.styles?.[k]?.id??''
  }
  get('editGap').value=String(revision.gap??spec.gap)
  get('editSeed').value=String(revision.seed??spec.seed)
  get('editRebuild').checked=!!revision.rebuildAffected
  removed.clear()
  revision.removeRoadIds?.forEach(id=>removed.add(id))
  refresh()
 }
 edit.oninput=e=>{
  if(site?.spec.estate){dirty();return}
  if(e.target===ask)return
  if(e.target===region){
   const zones=directions(site!.spec.area)
   const key=region.value as keyof typeof zones
   if(!Object.hasOwn(zones,key)){draw('edit');return}
   area=key==='all'?undefined:zones[key]
   drawing=''
  }
  dirty();toggles();overlay()
 }
 drawLock.onclick=()=>draw('lock')
 drawEdit.onclick=()=>draw('edit')
 $('releaseLocks').onclick=()=>{locks.clear();boxes.length=0;changed()}
 for(const button of edit.querySelectorAll<HTMLButtonElement>('[data-lock-use]'))button.onclick=()=>{
  site?.lots.filter(l=>l.use===button.dataset.lockUse).forEach(l=>locks.add(l.id))
  changed()
 }
 ask.onchange=()=>{remove.disabled=!ask.value}
 remove.onclick=()=>{if(ask.value){removed.add(ask.value);changed()}}
 list.onclick=$('editRemoved').onclick=e=>{
  if(!site)return
  const b=(e.target as Element).closest<HTMLButtonElement>('button')
  if(!b)return
  const i=Number(b.dataset.locate??b.dataset.drop)
  if(e.currentTarget===list){
   if(i<boxes.length){
    if(b.dataset.locate)return map.locate(center(boxes[i]))
    boxes.splice(i,1)
   }else{
    const l=site.lots[i-boxes.length]
    if(b.dataset.locate)return map.locate(l.entry)
    locks.delete(l.id)
   }
  }else{
   const s=site.network.roads[i]
   if(b.dataset.locate)return map.locate(s.road.points[Math.floor(s.road.points.length/2)])
   removed.delete(s.id)
  }
  changed()
 }
 return {
  init(c:DistrictCandidate,scope?:DistrictRevision){
   site=c;locks.clear()
   c.lockLotIds?.forEach(id=>locks.add(id))
   boxes.splice(0,boxes.length,...(c.lockAreas??[]))
   apply({area:scope?.area,uses:scope?.uses,estate:scope?.estate})
  },
  close(){site=undefined;drawing='';map.adjust();map.blockMode(false)},
  apply,
  locked:(id:string)=>locks.has(id),
  lock(id:string){
   if(!site?.lots.some(l=>l.id===id))return
   if(locks.has(id))locks.delete(id)
   else locks.add(id)
   changed()
  },
  block(b:Bounds){
   if(!drawing)return
   if(drawing==='lock')boxes.push(b)
   else setArea(b)
   drawing=''
   changed()
  },
  read(excludedLotIds:string[]):DistrictRevision{
   if(site?.spec.estate){
    const mode=get('estateChange').value
    if(mode==='era'){
     const eraMode=get('newEraMode').value as import('../estate/types').EraMode|''
     return {estate:{era:get('newEra').value as EstateEra,...(eraMode?{eraMode}:{})}}
    }
    if(mode==='resize')return {estate:{count:get('resizeCount').valueAsNumber,crowding:get('resizeCrowding').valueAsNumber}}
    if(mode==='plinth')return {estate:{home:get('plinthHome').valueAsNumber,plinthHeight:get('newPlinth').valueAsNumber}}
    if(mode==='facade')return {estate:{home:get('editHome').valueAsNumber,facade:get('newFacade').value as Facade}}
    if(mode==='finish'){
     const style=get('newWall').value as WallStyle,surface=get('newSurface').value as WalkSurface
     const plaques=get('newPlaques').value
     const wall={...(style?{style}:{}),...(plaques?{plaques:plaques==='yes'}:{})}
     const estate:EstateEdit={...(style||plaques?{wall}:{}),...(surface?{walk:{surface}}:{})}
     return {estate}
    }
    return {estate:{gateKey:get('editGateKey').value,gateOffset:get('newGateOffset').valueAsNumber}}
   }
   if(drawing)throw Error('请在图上框选或取消框选')
   const uses=purposes.filter(selected)
   if(!uses.length)throw Error('请勾选本次要调整的用途')
   const counts=Object.fromEntries(uses.map(k=>[k,qty(k).valueAsNumber]))
   const styles=choices.local(uses)
   return {
    ...(area?{area}:{}),uses,counts,lockLotIds:[...locks],lockAreas:[...boxes],
    gap:get('editGap').valueAsNumber,seed:get('editSeed').valueAsNumber,excludedLotIds,
    ...(Object.keys(styles).length?{styles}:{}),removeRoadIds:[...removed],
    rebuildAffected:get('editRebuild').checked
   }
  }
 }
}
