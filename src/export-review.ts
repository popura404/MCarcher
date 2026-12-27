import {escapeHtml as esc} from './api'
import type {HistoryPatch,World,Point} from './model'
import type {WorldReport} from './compile-worker'
import {dialog,btn,close,modal} from './ui'
type Problem=Point&{state:string,count:number}
export type Report={
 text:string;count:number;chunks:number;history:HistoryPatch[];air:number;replace:number;restored:number;skipped:number;deferred:number;problems:Problem[]
}
const count=(n:number)=>n.toLocaleString('zh-CN')
export function showReview(report:Report|WorldReport,world:World|undefined,scope:string,save:()=>Promise<boolean>,focus:(q:Point)=>void){
 const r=report
 const stats=(title:string,n:number,cls='')=>'<div class="'+cls+'"><small>'+title+'</small><b>'+count(n)+'</b></div>'
 const blocked=r.problems.length>0
 const issues=blocked?
  '<p class="warn">有 '+count(r.problems.length)+' 种方块无法施工。请导入目标 Forge 目录或更换材料。含方块实体的设备暂不支持。</p>'+
  '<div class="scrollbox issues">'+r.problems.slice(0,30).map((b,i)=>btn('locateProblem:'+i,'MapPin',b.state+' · '+b.count+' 格','定位到 '+[b.x,b.y,b.z].join(', '),'list-btn')).join('')+'</div>':''
 const statsRow=world?
  stats('新增',r.count-r.replace-r.air)+stats('替换',r.replace,r.replace?'caution':'')+stats('清空',r.air,r.air?'danger':''):
  stats('放置方块',r.count-r.air)+stats('写入空气',r.air,r.air?'danger':'')
 const msg='<div class="reviewScope"><strong>'+esc(world?.name||'平地工程')+'</strong><small>'+esc(world?.dimension||'minecraft:overworld')+'</small></div>'+
  '<p>'+esc(scope)+' · '+count(r.chunks)+' 个区块 · '+count(r.count)+' 处变更</p>'+
  '<div class="quantities">'+statsRow+'</div>'+
  (r.deferred?'<p class="warn">另有 '+count(r.deferred)+' 格由其他设计接管，本包不修改。请通过对应对象或整个工程导出。</p>':'')+
  (r.restored?'<p class="warn">其中 '+count(r.restored)+' 格将恢复到首次施工前的状态。请检查缩窄、移动或删除的对象。</p>':'')+
  (world?'<p>已核对存档原值，游戏内将再次检查。':'<p class="warn">没有关联存档，无法核实已有方块。请仅在空白测试世界使用，检查地面高度和清空范围。')+
  (r.skipped?' 保护区内跳过 '+count(r.skipped)+' 次写入。':'')+'</p>'+
  issues+
  (!blocked&&'text' in r?'<p>将文件存到目标实例的 <code>config/mapstudio/</code>。在世界备份副本上执行下方命令，若改名请替换 build。</p><div class="code">/mapstudio check build<br>/mapstudio apply build</div><small>JSON 约 '+(r.text.length/1048576).toFixed(2)+' MiB · '+(world?'保存工程可保留本次施工对照':'施工前请备份世界')+'</small>':'')
 dialog('导出施工包',msg,blocked?'关闭':'另存为 JSON',async()=>blocked||await save())
 modal.querySelectorAll<HTMLButtonElement>('[data-do^="locateProblem:"]').forEach((b,i)=>{
  b.onclick=()=>{close();focus(r.problems[i])}
 })
}
