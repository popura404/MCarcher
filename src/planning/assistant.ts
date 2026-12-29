import {$,errorText,escapeHtml as esc,invoke} from '../api'
import type {Bounds,Project} from '../model'
import {field,get,icon,input,pair,val} from '../ui'
import {districtModelRequest,interpretDistrictAt,type DistrictUnderstanding} from '../urban/intent'
import type {DistrictCandidate,DistrictSpec} from '../urban/types'
import {xyz} from './diagram'

export type PlanningAssistant={url:string,model:string,key:string,prompt?:string}
interface Actions {
 check():void
 params():{base:Partial<DistrictSpec>,previous?:DistrictCandidate}
 apply(result:DistrictUnderstanding):void
 waiting(block:boolean):void
}
export const range=(b:Bounds)=>'X '+b.minX+'…'+b.maxX+'　Z '+b.minZ+'…'+b.maxZ
export function assistantFields(){
 return `<div class="planGroup" id="planAssistant">
  <div class="planRow"><b>${icon('Sparkles')}规划需求</b><span>可选</span><button type="button" id="planExample">填入示例</button></div>
  <textarea id="planPrompt" maxlength="4096" aria-label="规划需求"></textarea>
  <div class="planAskRow">
   <button type="button" id="planLocal" class="bordered" title="在本机提取规划参数，无需模型">本地理解</button>
   <button type="button" id="planService" aria-expanded="false" aria-controls="planEndpoint">模型理解${icon('ChevronDown')}</button>
   <button type="button" id="planAskStop" hidden>停止请求</button>
  </div>
  <div id="planEndpoint" hidden>
   ${field('Chat Completions 接口',input('planUrl',''),true)}
   ${pair(field('模型名',input('planModel',''),true),field('密钥 · 仅本次会话',input('planKey','','password','autocomplete="off"'),true))}
   <p>发送指令、范围、对象和风格等摘要到上述接口。几何计算与底图复核在本机完成。</p>
   <button id="planAsk" type="button" class="bordered">${icon('Sparkles')}发送并理解</button>
  </div>
  <div id="planAnswer" hidden role="status">
   <div id="planUnderstanding"></div>
   <div class="planAskRow"><button type="button" id="planFill" class="primary">填入参数</button>
    <button type="button" id="planDismiss">收起</button></div>
  </div>
 </div>`
}
function details(project:Project,answer:DistrictUnderstanding){
 const {spec,edit}=answer,b=spec?.area??edit?.area
 const result=[answer.summary,...(answer.defaults?.length?['默认值 · '+answer.defaults.join('，')]:[])]
 if(b)result.push(range(b)+'　Y '+b.minY+'…'+b.maxY)
 if(spec){
  const {connections,mainWidth,branchWidth,spacing}=spec
  if(spec.street)result.push('净宽至少 '+spec.street.clearWidth+' 格 · '+(spec.street.pavingOnly?'保留全部绿植':'株距 '+spec.street.spacing+' 格'))
  else if(spec.landscape)result.push('株距 '+spec.landscape.spacing+' 格 · 最低树数 '+spec.landscape.minimumTrees+' 棵')
  else if(spec.estate)result.push('院门 '+spec.estate.gates.length+' 处 · 主路宽 '+(spec.estate.walk?.mainWidth??3)+' 格')
  else if(spec.fill)result.push('沿用道路 '+[spec.fill.roadId,...spec.fill.additionalRoadIds??[]].join('、')+' · 每院 '+spec.fill.homesPerEstate+' 栋')
  else if(spec.city)result.push((spec.city.water==='none'?'大道 ':'滨河大道 ')+spec.city.boulevard+' · 街道 '+spec.city.street+
   (spec.city.water==='new'?' · 水位 Y'+spec.city.waterY:spec.city.water==='existing'?' · 保留现有水位':''))
  else result.push('主干路 '+mainWidth+' 格 · '+(spacing?'支路 '+branchWidth+' 格 · 间距 '+spacing+' 格':'不建支路'))
  const names=new Map(project.objects.map(o=>[o.id,o.name]))
  for(const [i,p] of connections.entries())result.push(String.fromCharCode(65+i)+'　'+(p.roadId?names.get(p.roadId)+'　':'')+xyz(p))
  if(spec.keepIds.length)result.push('保留 '+spec.keepIds.slice(0,8).map(id=>names.get(id)).join('、')+(spec.keepIds.length>8?' 等':''))
 }
 return result.map(line=>'<p>'+esc(line)+'</p>').join('')
}

export function planningAssistant(ctx:import('../agent-sample').SamplingContext,actions:Actions,session:PlanningAssistant,carryPrompt:boolean){
 const {project}=ctx
 const input=$<HTMLTextAreaElement>('planPrompt'),answer=$('planAnswer'),text=$('planUnderstanding')
 const fill=$('planFill'),dismiss=$('planDismiss'),stop=$('planAskStop')
 const ask=$<HTMLButtonElement>('planAsk'),local=$<HTMLButtonElement>('planLocal')
 const drawer=$('planEndpoint'),service=$('planService'),url=get('planUrl'),key=get('planKey')
 const normal='沿河建设九十年代工业区，西侧布置 18 栋仓库，东侧建设 10 栋住宅，沿街设置 4 间商铺，保留旧厂房和河岸绿化带。'
 const channel='北边做低缓山丘。让一条宽窄变化的河从西北流向东南，内弯留沙滩。沿河修滨河大道和步道，南侧建九十年代工业区。主干道接外部公路，支路通到厂门。住宅之间留小巷和绿化，保留旧厂房与现有入口。'
 const sparse='只把东侧住宅改得更疏'
 const prompts=[carryPrompt?session.prompt??'':'','']
 let survey:AbortController|undefined
 let index=0,token:string|undefined,result:DistrictUnderstanding|undefined
 function estatePrompt(){
  return index?'只把主门往'+(['south','north'].includes(get('estate.side').value)?'东':'北')+'挪 8 格':'建一个 6 栋 7 层的小区，地基高两格'
 }
 function greenPrompt(){
  const k=get('street.kind')?.value
  return k==='median'?'中央隔离带种香樟，株距 9 格':k==='park'?'独立公园种凤凰木，密度 70%':
   k==='waterfront'?'滨水绿化用榕树，岸线退让 6 格':'只换人行道的铺砖，不能砍树'
 }
 const fillPrompt='按九十年代商住街自动填充，最多 2 个小区，每院 4 栋'
 function hint(){
  const estate=get('estate.enabled').checked,street=get('street.enabled').checked
  const auto=get('fill.enabled')?.checked
  input.placeholder='例如　'+(street?greenPrompt():auto?fillPrompt:estate?estatePrompt():index?sparse:'沿河建九十年代工业区，仓库靠西，住宅靠东')
  service.hidden=estate||street||!!auto
  if(service.hidden)expanded(false)
 }
 function mode(edit:boolean){
  clear()
  prompts[index]=input.value
  index=edit?1:0
  input.value=prompts[index]
  hint()
 }
 function expanded(open:boolean){
  drawer.hidden=!open
  service.setAttribute('aria-expanded',String(open))
  service.classList.toggle('on',open)
 }
 function lock(busy:boolean){
  stop.hidden=!busy;ask.disabled=local.disabled=busy
  ask.innerHTML=icon('Sparkles')+(busy?'等待回复…':'发送并理解')
 }
 function clear(){
  survey?.abort();survey=undefined
  if(token)void invoke('cancelAsk',{requestId:token}).catch(()=>{})
  token=undefined
  lock(false);result=undefined;answer.hidden=true;text.replaceChildren()
  actions.waiting(false)
 }
 function show(html:string,valid=false,warning=false){
  answer.hidden=false;text.innerHTML=html
  text.classList.toggle('warn',warning)
  fill.hidden=!valid
  actions.waiting(valid||warning)
 }
 function failure(e:unknown){show('<p>'+esc(errorText(e))+'</p>',false,true)}
 async function understand(remote:boolean){
  clear()
  try{
   actions.check()
   const prompt=input.value.trim()
   if(!prompt)throw Error('请先填写规划需求，或直接手动调整下方参数')
   const {base,previous}=actions.params()
   let reply:string|undefined
   if(remote){
    const url=val('planUrl'),model=val('planModel')
    if(!url||!model)throw Error('请填写模型接口与模型名')
    const apiKey=val('planKey')||(url===session.url?session.key:'')
    const data=districtModelRequest(project,prompt,base,previous)
    const requestId=token=crypto.randomUUID()
    session.url=url;session.model=model;session.key=apiKey
    lock(true);actions.waiting(true)
    try{
     reply=await invoke<string>('ask',{url,model,key:apiKey,requestId,...data})
     if(token!==requestId)return
    }catch(e){
     if(token!==requestId)return
     throw e
    }finally{
     if(token===requestId){token=undefined;lock(false)}
    }
    actions.check();expanded(false)
   }
   const controller=survey=new AbortController()
   lock(true);actions.waiting(true)
   let value:DistrictUnderstanding
   try{
    value=await interpretDistrictAt(ctx,prompt,base,previous,reply,{signal:controller.signal})
    if(controller.signal.aborted)return
   }catch(e){
    if(controller.signal.aborted)return
    throw e
   }finally{
    if(survey===controller){survey=undefined;lock(false)}
   }
   actions.check()
   const title=value.source==='local'?'本地理解':'模型建议'
   if(value.questions.length){
    show('<b>请补充要求</b>'+value.questions.map(q=>'<p>'+esc(q)+'</p>').join(''),false,true);return
   }
   if(index&&!value.edit)throw Error('请描述局部调整，或切回整片规划')
   if(!value.spec&&!(previous&&value.edit))throw Error('请先试算整片方案，再调整局部')
   result=value
   show('<b>'+title+' · 待核对</b>'+details(project,value),true)
  }catch(e){failure(e)}
 }
 const keyHint=()=>{key.placeholder=url.value.trim()===session.url&&session.key?'沿用会话密钥':'可不填'}
 url.value=session.url;get('planModel').value=session.model;keyHint()
 input.value=prompts[0]
 url.oninput=()=>{key.value='';keyHint()}
 $('planAssistant').oninput=()=>clear()
 $('planExample').onclick=()=>{
  clear()
  input.value=get('street.enabled').checked?greenPrompt():get('fill.enabled')?.checked?fillPrompt:get('estate.enabled').checked?estatePrompt():
   index?sparse:get('shaded').checked?'规划林荫商住街，沿主路建 12 栋商住楼，楼间距 1 格。':
   get('city.water').value==='new'?channel:normal
  input.focus()
 }
 service.onclick=()=>expanded(drawer.hidden)
 local.onclick=()=>void understand(false)
 ask.onclick=()=>void understand(true)
 dismiss.onclick=stop.onclick=clear
 fill.onclick=()=>{
  try{
   if(!result)return
   actions.check()
   const current=result,instruction=input.value
   clear();expanded(false)
   actions.apply(current)
   if(current.edit)input.value=instruction
   show('<p>已填入参数。可继续修改，再点击试算。</p>')
  }catch(e){failure(e)}
 }
 function external(summary:string){
  show('<b>外部规划要求 · 请核对参数</b><p>'+esc(summary)+'</p>')
 }
 return {clear,mode,external,hint}
}
