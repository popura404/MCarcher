import {bounds,touches,type Bounds,type Item,type Project} from './model'
import {proposal,filterProposal} from './planner'
import {changedItems} from './assembly'
import {fileFeatures} from './assembly-data'
import {templateScope} from './template-scope'
import {checkLinkedPlacement,linked} from './editor-assembly'
import {dialog,check,get,materials,modal,icon,fail} from './ui'
import type {Viewport} from './viewport'
import {previewProposal} from './proposal-preview'
import {districtPanel} from './district-ui'
import {needsDraftReview,reviewDraft,reviewedDraft} from './estate/draft'
import {roadReviewError} from './estate/road-review'
import {districtCandidate} from './district-candidate'
import {$,escapeHtml as esc} from './api'

type Model=ReturnType<typeof proposal>
function planMap(project:Project,model:Model){
 const edits=changedItems(project.objects,model.objects)
 const changed=new Set(edits.map(o=>o.id))
 const extents=edits.map(bounds)
 const previous=project.objects.filter(o=>changed.has(o.id)&&linked(o))
 const frames=extents.concat(previous.map(bounds))
 const x0=Math.min(...frames.map(b=>b.minX)),x1=Math.max(...frames.map(b=>b.maxX))+1
 const z0=Math.min(...frames.map(b=>b.minZ)),z1=Math.max(...frames.map(b=>b.maxZ))+1
 const k=Math.min(434/Math.max(1,x1-x0),188/Math.max(1,z1-z0))
 const x=(a:number)=>Math.round(250+(a-(x0+x1)/2)*k)
 const z=(a:number)=>Math.round(117+(a-(z0+z1)/2)*k)
 const rect=(b:Bounds,color:string,opacity:number)=>'<rect x="'+x(b.minX)+'" y="'+z(b.minZ)+'" width="'+Math.max(1,x(b.maxX+1)-x(b.minX))+'" height="'+Math.max(1,z(b.maxZ+1)-z(b.minZ))+'" stroke="'+color+'" fill="'+color+'" fill-opacity="'+opacity+'"/>'
 function draw(o:Item,c:string,opacity:number){
  if(o.kind!=='road')return rect(bounds(o),c,opacity)
  const step=Math.max(1,Math.ceil(o.points.length/500))
  const pts=o.points.filter((a,i)=>i%step===0||i===o.points.length-1).map(q=>x(q.x+.5)+','+z(q.z+.5)).join(' ')
  return '<polyline points="'+pts+'" stroke-linejoin="round" stroke-linecap="round" stroke="'+c+'" stroke-opacity="'+Math.min(1,opacity*1.3)+'" stroke-width="'+Math.max(2,k*(o.width+o.sidewalk*2))+'" fill="none"/>'
 }
 const range={minX:x0-260/k,maxX:x1+260/k,minZ:z0-140/k,maxZ:z1+140/k,minY:-4096,maxY:4096}
 let body='',n=0,overlap=false
 for(const o of project.objects)if(!o.hidden){
  const b=bounds(o)
  if(!touches(b,range))continue
  if(o.kind!=='terrain'&&!changed.has(o.id)&&extents.some(t=>touches(b,t)))overlap=true
  if(n++<180)body+=draw(o,'#748994',.24)
 }
 for(const b of project.zones)if(touches(b,range))body+=rect(b,'#ff9791',.25)
 for(const o of edits)body+=draw(o,o.kind==='road'?'#6eddd4':'#ffbd5d',.60)
 return '<svg viewBox="0 0 500 234" role="img" aria-label="提案俯视范围">'+body+'<text x="15" y="20" fill="#bed0d6" font-size="12">↑ 北</text></svg>'+
 '<small>改动范围 '+(x1-x0)+' × '+(z1-z0)+' 格　灰色为当前设计，彩色为提案</small>'+
 (overlap?'<p class="warn">部分范围与现有设计相交。应用后请检查交接位置。</p>':'')
}
export function reviewProposal(vp:Viewport,text:string,p:Project,area:Bounds|undefined,accept:(chosen:Model,selectedText:string,next:Project)=>void|Promise<void>,title='复核 AI 提案',prepared?:Model,templateOps?:readonly unknown[]){
 const world=vp.world
 function prepare(input:string){
  const model=proposal(input,p,area,materials)
  checkLinkedPlacement(p,changedItems(p.objects,model.objects),world)
  return model
 }
 const first=prepared??prepare(text)
 const rows=first.notes.map((s,i)=>'<label>'+check('op'+i,true)+'<span>'+esc(s)+'</span></label>').join('')
 const pick=()=>first.notes.map((_,i)=>i).filter(i=>get('op'+i).checked)
 const selectedText=()=>{
  const indices=pick()
  return indices.length===first.notes.length?text:filterProposal(text,indices)
 }
 // Replaying a filtered proposal assigns fresh IDs. Share one immutable
 // candidate between the map, the preview and the final acceptance.
 let cached={input:text,model:first}
 const chosen=(input=selectedText())=>{
  if(vp.project!==p||vp.world!==world)throw Error('工程已变化，请重新复核')
  if(cached.input!==input)cached={input,model:input===text?first:prepare(input)}
  return cached.model
 }
 function notice(model:Model,ops=templateOps){
  const scope=ops?templateScope(ops):''
  const saveAs=!fileFeatures(p).shop&&fileFeatures({...p,objects:model.objects}).shop?'商住楼联动需要新版客户端。首次保存时请另存新文件。':
   model.objects.some(linked)&&!p.objects.some(linked)?'联动建筑将使用新版工程格式，旧版客户端无法打开。首次保存时请另存新文件。':''
  return (scope?'<p>'+esc(scope)+'</p>':'')+(saveAs?'<p class="warn">'+saveAs+'</p>':'')
 }
 const content='<section id="aiReview"><div id="proposalMap">'+planMap(p,first)+'</div><div class="scrollbox">'+rows+'</div></section><div id="proposalNotice">'+notice(first)+'</div><section id="districtPanel"></section><div id="estateClosure" class="warn" hidden></div><p>仅勾选的操作会加入可撤销草稿。存档保持原样。</p>'
 let requested:Model|undefined
 dialog(title,content,'应用 '+first.notes.length+' 项设计',async()=>{
  const input=selectedText()
  district.stop()
  const options=$('aiReview').querySelectorAll<HTMLInputElement>('input')
  view.disabled=true
  for(const el of options)el.disabled=true
  try{
   const candidate=chosen(input)
   let next={...p,objects:candidate.objects}
   if(needsDraftReview(p,next)){
    const panel=$('aiReview')
    const review=await reviewDraft(p,next,()=>districtCandidate(vp,next.objects))
    if(!panel.isConnected||!modal.open)return
    if(chosen()!==candidate)throw Error('提案已变化，请重新复核')
    if(review?.mayConfirmClosure&&requested!==candidate){
     const warning=$('estateClosure')
     warning.hidden=false
     warning.innerHTML='<p>'+esc(roadReviewError(review)!)+'</p><label>'+check('confirmClosure',false)+
      '<span>我确认有意封门。小区将标为待修复，移除阻挡后再复核。</span></label>'
     requested=candidate
     ok.textContent='确认封门并应用'
     warning.scrollIntoView({block:'nearest'})
     return false
    }
    if(review?.mayConfirmClosure&&!get('confirmClosure').checked)throw Error('如需保留出院通路，请取消或修改设计')
    next=reviewedDraft(next,review,requested===candidate)
   }
   await accept(candidate,input,next)
  }
  finally{view.disabled=false;for(const el of options)el.disabled=false}
 },'<button type="button" class="bordered" id="viewProposal">'+icon('Box')+'在地图预览</button>')
 const view=$<HTMLButtonElement>('viewProposal')
 const district=districtPanel(vp,$('districtPanel'),locate=>previewProposal(vp,p,chosen().objects,{locate}))
 district.preview(first.objects)
 view.onclick=()=>{try{district.stop();previewProposal(vp,p,chosen().objects)}catch(e){fail(e)}}
 const ok=modal.querySelector<HTMLButtonElement>('[data-do=accept]')!
 $('aiReview').onchange=()=>{
  requested=undefined
  $('estateClosure').replaceChildren()
  $('estateClosure').hidden=true
  try{
   ok.disabled=true;view.disabled=true
   ok.textContent='应用 '+pick().length+' 项设计'
   const next=chosen()
   $('proposalMap').innerHTML=planMap(p,next)
   $('proposalNotice').innerHTML=notice(next,templateOps&&pick().map(i=>templateOps[i]))
   district.preview(next.objects)
   $('dialogError').textContent='';ok.disabled=false;view.disabled=false
  }catch(e){
   district.preview()
   $('proposalMap').innerHTML=''
   $('proposalNotice').innerHTML=''
   $('dialogError').textContent=(e as Error).message
  }
 }
}
