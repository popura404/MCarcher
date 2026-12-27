import {$,errorText,escapeHtml as esc,invoke} from './api'
import type {HistoryPatch,World,Point} from './model'
import type {WorldReport} from './compile-worker'
import type {Clashes} from './conflicts'
import type {BundleReport} from './patch-size'
import {dialog,btn,close,modal} from './ui'
type Problem=Point&{state:string,count:number}
export type Report={
 text:string;count:number;biomeCount?:number;chunks:number;history:HistoryPatch[];air:number;replace:number;restored:number;skipped:number;deferred:number;problems:Problem[]
}
const count=(n:number)=>n.toLocaleString('zh-CN')

/** A file picker may stay open indefinitely. Recompile against a fresh world
 * after it returns. Comparing complete Forge packets detects rows omitted
 * from either pass because the original already matched the target. */
type Review=Report|BundleReport
function matches(a:Review,b:Review){
 if('parts' in a)return 'parts' in b&&a.parts.length===b.parts.length&&a.parts.every((p,i)=>p.name===b.parts[i].name&&p.text===b.parts[i].text)
 return 'text' in b&&!b.problems.length&&a.text===b.text
}
export async function saveReviewedPatch(review:Review,check:()=>void,inspect?:()=>Promise<Review|{conflicts:Clashes}>){
 check()
 const button=modal.querySelector<HTMLButtonElement>('[data-do=accept]')!
 const label=button.textContent
 const active=()=>button.isConnected&&modal.open
 $('dialogError').textContent=''
 const token=await invoke<string|null>('choosePatch',{bundle:'parts' in review})
 if(!token)return
 let consumed=false
 try{
  if(!active())return
  check()
  let verified=review
  if(inspect){
   button.textContent='正在复核存档…'
   const result=await inspect().catch(e=>{throw Error('无法复核存档，请重新预检。'+errorText(e))})
   if(!active())return
   if('conflicts' in result||!matches(review,result))
    throw Error('存档中的施工范围、原值或目标值已变化，未写入文件。请关闭窗口并重新预检。')
   verified=result
  }
  check()
  // Cancellation is safe throughout the read. Once publishing starts, keep
  // the review open until the file and the corresponding history agree.
  const dismiss=modal.querySelectorAll<HTMLButtonElement>('[data-do=close]')
  const prevent=(e:Event)=>e.preventDefault()
  modal.addEventListener('cancel',prevent)
  dismiss.forEach(b=>b.disabled=true)
  button.textContent='正在写入…'
  try{
   consumed=true
   const dst=await invoke<string>('finishPatch','parts' in verified?
    {token,parts:verified.parts,instructions:verified.instructions}:{token,text:verified.text})
   return {dst,history:verified.history}
  }finally{
   dismiss.forEach(b=>b.disabled=false)
   modal.removeEventListener('cancel',prevent)
  }
 }catch(e){if(active())throw e}
 finally{
  button.textContent=label
  if(!consumed)await invoke('finishPatch',{token})
 }
}

export function showReview(report:Report|WorldReport|BundleReport,world:World|undefined,scope:string,save:()=>Promise<boolean>,focus:(q:Point)=>void){
 if('parts' in report){
  const message='<p>'+esc(world?.name)+' · '+esc(scope)+' · '+count(report.count)+' 处变更，含 '+count(report.biomeCount)+' 个群系单元。</p>'+
   '<p>单包超限，已按区块、支撑与流体依赖分为 '+count(report.parts.length)+' 包。选择父目录后将重新读取整组原值，在新目录内保存各包和顺序说明。</p>'+
   '<div class="scrollbox"><p>'+esc(report.instructions).replace(/\n/g,'<br>')+'</p></div>'
  dialog('分批施工 · 请先备份世界',message,'选择父目录',save)
  return
 }
 const r=report
 const stats=(title:string,n:number,cls='')=>'<div class="'+cls+'"><small>'+title+'</small><b>'+count(n)+'</b></div>'
 const blocked=r.problems.length>0
 const issues=blocked?
  '<p class="warn">有 '+count(r.problems.length)+' 种方块或群系无法施工。请导入目标 Forge 目录或更换材料。含方块实体的设备暂不支持。</p>'+
  '<div class="scrollbox issues">'+r.problems.slice(0,30).map((b,i)=>btn('locateProblem:'+i,'MapPin',b.state+' · '+b.count+' 格','定位到 '+[b.x,b.y,b.z].join(', '),'list-btn')).join('')+'</div>':''
 const blocks=r.count-(r.biomeCount??0)
 const statsRow=world?
  stats('新增',blocks-r.replace-r.air)+stats('替换',r.replace,r.replace?'caution':'')+stats('清空',r.air,r.air?'danger':''):
  stats('放置方块',blocks-r.air)+stats('写入空气',r.air,r.air?'danger':'')
 const msg='<div class="reviewScope"><strong>'+esc(world?.name||'平地工程')+'</strong><small>'+esc(world?.dimension||'minecraft:overworld')+'</small></div>'+
  '<p>'+esc(scope)+' · '+count(r.chunks)+' 个区块 · '+count(r.count)+' 处变更</p>'+
  '<div class="quantities">'+statsRow+'</div>'+
  (r.biomeCount?'<p>群系采样单元 '+count(r.biomeCount)+' 个 · 含群系的施工包须使用 Forge 模组 0.2.0 或更高的兼容版本。</p>':'')+
  (r.deferred?'<p class="warn">另有 '+count(r.deferred)+' 格由其他设计接管，本包不修改。请通过对应对象或整个工程导出。</p>':'')+
  (r.restored?'<p class="warn">其中 '+count(r.restored)+' 格将恢复到首次施工前的状态。请检查缩窄、移动或删除的对象。</p>':'')+
  (world?'<p>选择保存位置后将重新读取并核对存档原值。游戏内施工时会再次检查。':'<p class="warn">没有关联存档，无法核实已有方块。请仅在空白测试世界使用，检查地面高度和清空范围。')+
  (r.skipped?' 保护区内跳过 '+count(r.skipped)+' 次写入。':'')+'</p>'+
  issues+
  (!blocked&&'text' in r?'<p>将文件存到目标实例的 <code>config/mapstudio/</code>。在世界备份副本上执行下方命令，若改名请替换 build。</p><div class="code">/mapstudio check build<br>/mapstudio apply build</div><small>JSON 约 '+(r.text.length/1048576).toFixed(2)+' MiB · '+(world?'保存工程可保留本次施工对照':'施工前请备份世界')+'</small>':'')
 dialog('导出施工包',msg,blocked?'关闭':'另存为 JSON',async()=>blocked||await save())
 modal.querySelectorAll<HTMLButtonElement>('[data-do^="locateProblem:"]').forEach((b,i)=>{
  b.onclick=()=>{close();focus(r.problems[i])}
 })
}
