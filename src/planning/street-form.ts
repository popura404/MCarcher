import {sidewalkProfiles} from '../../engine/index.ts'
import {listGenerators} from '../../world/packs.cjs'
import {$} from '../api'
import type {Bounds,Project} from '../model'
import {landscapeNames,landscapeSpec,palettes,pavingNames,profileClear,streetRecord,streetRepair,streetSpec,streetscapes} from '../streets/spec'
import type {LandscapeSpec,StreetInput} from '../streets/types'
import {treeName,treeSpecies} from '../streets/tree'
import type {DistrictSpec} from '../urban/types'
import {isWaterfront} from '../streets/waterfront'
import {check,field,get,input,number,pair,select} from '../ui'

const v=(key:string)=>get('street.'+key)
const n=(key:string,title:string,value:number,lo:number,hi:number)=>field(title,number('street.'+key,value,lo,hi),true)
const optional=(key:string,title:string,lo:number,hi:number)=>field(title,input('street.'+key,'','number',
 'min="'+lo+'" max="'+hi+'" step="1" placeholder="沿用"'),true)
export function streetFields(){
 return `<div class="planGroup"><label class="planRow">${check('street.enabled',false)}城市绿化与人行道</label>
  <div id="streetSettings" hidden>
   ${field('绿化分区',select('street.kind','street',{street:'行道树与相连院落',...landscapeNames}),true)}
   ${field('既有普通道路',select('street.roadId','',{}),true)}
   <div id="landscapeSettings" hidden>
    ${field('绿化方案',select('street.record','',{}),true)}
    <div id="landscapeNew">${field('新方案编号',input('street.key','','text','maxlength="128"'),true)}</div>
    <button id="landscapeRegion" class="bordered" type="button" hidden>恢复原规划范围</button>
   </div>
   <p id="streetHint"></p>
   <div id="treeChoice" hidden>
    <label class="planRow">${check('street.one',false)}单棵换种</label>
    <div id="treeSettings" hidden>
     ${field('目标乔木',select('street.tree','',{}),true)}
     ${field('换成',select('street.species','',treeName),true)}
     <p>沿用原规划范围，只替换所选树种。保留树形、位置与树池。整片重种会保留这棵树，换回原种后恢复自动管理。</p>
    </div>
   </div>
   <div id="greenSettings">
   <div id="streetSurface">
    ${field('人行道主铺面',select('street.paving','',{'':'沿用原铺装',...pavingNames}),true)}
    <label class="planRow">${check('street.pavingOnly',false)}只换铺装，保留全部树木和设施</label>
   </div>
   <div id="streetWidth">${n('clearWidth','连续净宽下限',2,1,64)}</div>
   <div id="streetPlants">
    ${field('绿化与街具包',select('street.pack','',{'':'手动设置'}),true)}
    ${field('树种',select('street.palette','mixed',palettes),true)}
    ${pair(n('density','种植密度 %',65,0,100),n('spacing','株距',9,7,14),n('setback','路口退让',5,5,16))}
    ${pair(n('minimumTrees','最低树数',0,0,512),n('seed','随机种子',1997,0,2147483647))}
    <label id="streetYard" class="planRow">${check('street.yard',true)}包含相连小区的院落</label>
    <label id="streetFurniture" class="planRow">${check('street.furniture',true)}<span id="furnitureLabel"></span></label>
    <div id="streetFacilities">${field('沿街构筑物',select('street.streetscape','none',streetscapes),true)}
      <small>自动模式按骑楼、滨河、商业及主干路铺装布置柱廊、栏杆或候车棚。</small></div>
    <label id="shoreRailing" class="planRow">${check('street.railing',false)}沿岸加设栏杆，保留步行带</label>
    <label id="shorePromenade" class="planRow">${check('street.promenade',false)}在原岸线工程外新建一段连续等高步道</label>
    <details><summary>树形、退让与覆盖</summary>
     ${pair(optional('crownRadius','冠半径上限',1,5),optional('minTree','最低树高',5,14),optional('maxTree','最高树高',5,14))}
     ${field('窗前退让',select('street.avoidWindows','',{'':'沿用原设置',yes:'整栋外扩 3 格',sight:'逐窗同高退让 3 格',no:'仅避让建筑和入口'}),true)}
     <div id="streetShade">${field('树冠跨步道',select('street.allowCanopyOverWalk','',{'':'沿用原设置',yes:'保留净高后允许',no:'禁止'}),true)}</div>
     ${optional('coveragePercent','面状树冠覆盖上限 %',0,100)}
     <small>树高以地面以上格数计，请同时填写上下限。覆盖按叶片投影去重，街道模式仅统计院内。</small>
    </details>
   </div>
   <p>按上方范围重种。保留跨界、锁定和手改的物件。</p>
   </div>
  </div></div>`
}
const prompt={
 median:'只在两侧有车道的中央绿带上种植。窄带改种灌木，路口与桥隧留空。',
 park:'将场地一侧贴近公共人行道。试算会检查园路、入口和活动场的通行。',
 waterfront:'沿实际水岸留出退距，避开水面、堤岸、步道与桥墩。'
}
const source={street:'既有普通道路',median:'带中央绿带的分级路',park:'入口连接的普通道路',waterfront:'既有水体或岸线'}
type Kind=keyof typeof source
const rename=(key:string,label:string)=>{v(key).closest('label')!.querySelector('span')!.textContent=label}

export function streetForm(p:Project,update:()=>void,restore:(b:Bounds)=>void){
 const packs=listGenerators().filter(g=>g.type==='planting'||g.type==='streetFurniture')
 const picker=v('pack') as unknown as HTMLSelectElement
 picker.onchange=()=>{
  const g=packs.find(g=>g.ref===picker.value)
  const settings=g?.defaults.planting??g?.defaults.streetFurniture
  if(!settings)return
  for(const [k,value] of Object.entries(settings)){
   if(k==='heightRange'&&Array.isArray(value)){
    v('minTree').value=String(value[0]);v('maxTree').value=String(value[1])
   }else if(k==='furniture')v(k).checked=!!value
   else if(k!=='windowSight')v(k).value=typeof value==='boolean'?(value?'yes':'no'):String(value)
  }
  if(g?.defaults.planting?.windowSight)v('avoidWindows').value='sight'
  else if(g?.defaults.planting?.windowSight===false&&v('avoidWindows').value==='sight')v('avoidWindows').value='yes'
 }
 const enabled=v('enabled'),kind=()=>v('kind').value as Kind
 const list=v('roadId') as unknown as HTMLSelectElement,records=v('record') as unknown as HTMLSelectElement
 const current=()=>p.landscapes?.find(r=>r.spec.key===records.value)
 const saved=()=>kind()==='street'?streetRecord(p,list.value):current()
 const single=v('one'),trees=v('tree') as unknown as HTMLSelectElement
 const species=v('species') as unknown as HTMLSelectElement
 const objects=new Map(p.objects.map(o=>[o.id,o]))
 function chooseTree(){
  const o=objects.get(trees.value),prior=o&&treeSpecies(o)
  for(const option of Array.from(species.options))option.disabled=option.value===prior
  if(!species.value||species.value===prior)species.value=Array.from(species.options).find(o=>!o.disabled)!.value
 }
 function treeMode(){
  $('treeSettings').hidden=!single.checked
  $('greenSettings').hidden=single.checked
  if(single.checked)chooseTree()
 }
 function treeOptions(request?:DistrictSpec['tree']){
  trees.replaceChildren()
  for(const link of saved()?.links??[]){
   if(!link.key.startsWith('tree-'))continue
   const o=objects.get(link.id)
   if(o?.kind!=='prefab'||o.hidden||!treeSpecies(o))continue
   const label=o.name+' · X '+o.x+'　Z '+o.z+(o.locked?' · 已锁定':'')
   trees.add(new Option(label,o.id))
  }
  if(request){
   trees.value=request.id
   if(trees.value!==request.id)throw Error('选中的乔木已变化，请重新核对原绿化方案')
   species.value=request.palette
   if(!species.value||treeSpecies(objects.get(trees.value)!)===request.palette)
    throw Error('换种目标必须是另一种可用的树种')
  }
  $('treeChoice').hidden=!trees.length
  single.checked=!!request
  treeMode()
 }
 trees.onchange=chooseTree
 single.onchange=()=>{
  treeMode()
  if(single.checked&&saved())restore(saved()!.area)
 }
 function hint(){
  const k=kind(),ordinary=k==='street',park=k==='park'
  const r=p.objects.find(o=>o.id===list.value),prior=current()
  rename('roadId',source[k])
  rename('clearWidth',park?'园路与入口净宽':k==='waterfront'?'岸外步行带净宽':'连续净宽下限')
  rename('setback',k==='waterfront'?'岸线退让':park?'绿植退让':'路口退让')
  v('setback').min=k==='median'||ordinary?'5':'1'
  v('clearWidth').min=ordinary?'1':'2'
  v('clearWidth').max=ordinary?'64':'4'
  $('landscapeSettings').hidden=ordinary
  $('landscapeNew').hidden=!!prior
  $('landscapeRegion').hidden=!prior
  $('streetSurface').hidden=!ordinary
  $('streetWidth').hidden=k==='median'
  $('streetYard').hidden=!ordinary
  $('streetFurniture').hidden=k==='median'
  $('streetFacilities').hidden=!ordinary
  $('shoreRailing').hidden=k!=='waterfront'
  $('shorePromenade').hidden=k!=='waterfront'
  $('streetShade').hidden=k==='median'
  $('furnitureLabel').textContent=park?'布置座椅、花箱、灯和垃圾桶':k==='waterfront'?'布置滨水长椅':'布置座椅、花箱与灯'
  $('streetPlants').hidden=ordinary&&v('pavingOnly').checked
  v('clearWidth').readOnly=ordinary&&v('pavingOnly').checked
  const registered=streetRecord(p,list.value)?.spec
  $('streetHint').textContent=!r?'请先创建'+source[k]:k!=='street'?prompt[k]+
   (prior?' 当前方案含 '+prior.links.length+' 件物件。':''):r.kind==='road'?
   (r.sidewalkProfile?sidewalkProfiles[r.sidewalkProfile].name:'自定义')+' · 单侧宽 '+r.sidewalk+
   ' 格 · 预设净宽下限 '+profileClear(r)+' 格'+(registered?' · 已有绿化记录，净宽 '+registered.clearWidth+' 格':'')+
   '。换铺装需选中整条路。'+(registered?streetRepair(p,registered)??'':''):''
 }
 function fill(s:StreetInput|LandscapeSpec){
  for(const key of ['seed','density','spacing','setback','minimumTrees','clearWidth','palette'] as const)v(key).value=String(s[key])
  v('furniture').checked=s.furniture
  v('streetscape').value='roadId' in s?s.streetscape??'none':'none'
  v('railing').checked='kind' in s&&!!s.railing
  v('promenade').checked='kind' in s&&!!s.promenade
  for(const k of ['crownRadius','coveragePercent'] as const)v(k).value=String(s[k]??'')
  for(const k of ['avoidWindows','allowCanopyOverWalk'] as const)v(k).value=s[k]===undefined?'':s[k]?'yes':'no'
  if(s.windowSight)v('avoidWindows').value='sight'
  v('minTree').value=String(s.heightRange?.[0]??'')
  v('maxTree').value=String(s.heightRange?.[1]??'')
  v('yard').checked='yard' in s&&s.yard
  v('pavingOnly').checked='pavingOnly' in s&&!!s.pavingOnly
  v('paving').value='paving' in s?s.paving??'':''
  if('key' in s)v('key').value=s.key
  treeOptions()
  hint()
 }
 function defaults(){
  const targetId=list.value,k=kind()
  if(!targetId){treeOptions();hint();return}
  if(k==='street'){
   const road=p.objects.find(o=>o.id===targetId)
   if(road?.kind!=='road')return
   const old=streetRecord(p,road.id)?.spec
   fill(old??streetSpec(p,{roadId:road.id}))
  }else{
   let i=1
   while(p.landscapes?.some(r=>r.spec.key===k+'-'+i))i++
   fill(current()?.spec??landscapeSpec(p,{targetId,kind:k,key:k+'-'+i}))
  }
 }
 function plans(request?:StreetInput|LandscapeSpec){
  picker.replaceChildren(new Option('手动设置',''))
  for(const g of packs)if(g.type==='planting'||kind()==='street')picker.add(new Option(g.ref+' · '+g.packVersion,g.ref))
  picker.closest('label')!.hidden=picker.length===1
  records.replaceChildren()
  for(const r of p.landscapes??[])if(r.spec.kind===kind()&&r.spec.targetId===list.value)
   records.add(new Option(r.spec.key+' · '+r.links.length+' 件',r.spec.key))
  records.add(new Option('新建方案',''))
  if(request){
   if('key' in request)records.value=p.landscapes?.some(r=>r.spec.key===request.key)?request.key:''
   fill(request)
  }else defaults()
 }
 function targets(request?:StreetInput|LandscapeSpec){
  const k=kind()
  list.replaceChildren()
  for(const o of p.objects){
   if(o.hidden)continue
   if(k==='waterfront'?isWaterfront(o):o.kind==='road'&&(k==='median'?!!o.network?.vehicles:!o.network&&o.sidewalk>=(k==='park'?2:1)))
    list.add(new Option(o.name+' · '+o.id,o.id))
  }
  if(!list.length)list.add(new Option('请先创建'+source[k],''))
  if(request)list.value='roadId' in request?request.roadId:request.targetId
  plans(request)
 }
 v('kind').onchange=()=>targets()
 list.onchange=()=>plans()
 records.onchange=()=>{picker.value='';defaults()}
 $('landscapeRegion').onclick=()=>{const r=current();if(r)restore(r.area)}
 enabled.onchange=()=>{if(enabled.checked)targets();update()}
 v('pavingOnly').onchange=()=>{
  if(v('pavingOnly').checked&&list.value)
   v('clearWidth').value=String(streetRecord(p,list.value)?.spec.clearWidth??streetSpec(p,{roadId:list.value}).clearWidth)
  hint()
 }
 return {
  get active(){return enabled.checked},
  display(){
   $('streetSettings').hidden=!enabled.checked
   $('districtOptions').hidden=enabled.checked
   if(enabled.checked)$('cityControls').hidden=true
  },
  write(s?:StreetInput|LandscapeSpec,tree?:DistrictSpec['tree'],pin?:DistrictSpec['parameterPack']){
   enabled.checked=!!s
   if(s){v('kind').value='kind' in s?s.kind:'street';targets(s);if(tree)treeOptions(tree)}
   picker.value=pin?.ref??''
  },
  read(){
   const k=kind()
   if(!list.value)throw Error('请先创建'+source[k])
   if(single.checked){
    const spec=saved()?.spec
    if(!spec||!trees.value)throw Error('请先选择已确认的绿化方案和乔木')
    return {...('roadId' in spec?{street:spec}:{landscape:spec}),tree:{id:trees.value,palette:species.value}}
   }
   if(k==='street'&&v('pavingOnly').checked)
    return {street:{roadId:list.value,pavingOnly:true,paving:v('paving').value||undefined}}
   const numeric=Object.fromEntries(['seed','density','spacing','setback','minimumTrees','clearWidth'].map(k=>[k,v(k).valueAsNumber]))
   for(const key of ['crownRadius','coveragePercent'])if(v(key).value)numeric[key]=v(key).valueAsNumber
   const advanced:Record<string,unknown>={}
   for(const key of ['avoidWindows','allowCanopyOverWalk'])if(v(key).value)advanced[key]=v(key).value==='yes'
   if(v('avoidWindows').value==='sight')advanced.windowSight=advanced.avoidWindows=true
   else if(v('avoidWindows').value&&(saved()?.spec.windowSight||picker.value))advanced.windowSight=false
   if(v('minTree').value||v('maxTree').value)advanced.heightRange=[v('minTree').valueAsNumber,v('maxTree').valueAsNumber]
   if(k==='street'&&(v('streetscape').value!=='none'||streetRecord(p,list.value)?.spec.streetscape||picker.value))
    advanced.streetscape=v('streetscape').value
   if(k==='waterfront'&&(v('railing').checked||current()?.spec.railing))advanced.railing=v('railing').checked
   if(k==='waterfront'&&(v('promenade').checked||current()?.spec.promenade))advanced.promenade=v('promenade').checked
   const params={...numeric,...advanced,palette:v('palette').value,furniture:v('furniture').checked}
   const pack=picker.value?{parameterPack:{ref:picker.value}}:{}
   if(k!=='street')return {...pack,landscape:{...params,kind:k,targetId:list.value,key:records.value||v('key').value.trim()}}
   return {...pack,street:{...params,roadId:list.value,yard:v('yard').checked,
    paving:v('paving').value||undefined,pavingOnly:v('pavingOnly').checked}}
  }
 }
}
