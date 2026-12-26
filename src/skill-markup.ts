const esc=(v:unknown)=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!))

/** Small, inert Markdown subset. Links and images are text; only app-authored
 * buttons can perform actions. Escape source before introducing formatting. */
function inline(text:string){
 return text.split('\x60').map((s,i)=>i%2?'<code>'+esc(s)+'</code>':esc(s).replace(/\*\*([^*]+)\*\*/g,'<strong>$1</strong>')).join('')
}
export function lessonMarkup(body:string,variant?:string){
 let code:string[]|undefined,fence='',label='',out='',list=false
 const end=()=>{if(list)out+='</ul>';list=false}
 const block=()=>{
  const match=/^mapstudio(?:\s+([a-z0-9-]+))?$/.exec(label)
  const id=match?.[1]??''
  if(!match||variant===undefined||variant===id){
   const pre='<pre>'+esc((code??[]).join('\n'))+'</pre>'
   out+=match?'<details><summary>查看练习 JSON'+(id?' · '+esc(id):'')+'</summary>'+pre+'</details>':pre
  }
  code=undefined
 }
 for(const raw of body.split('\n')){
  const line=raw.trim()
  const f=/^([\x60]{3,}|~{3,})(.*)$/.exec(line)
  if(code){
   if(f&&f[1].startsWith(fence)&&!f[2].trim())block()
   else code.push(raw)
   continue
  }
  if(f){end();code=[];fence=f[1];label=f[2].trim().toLowerCase();continue}
  if(/^[-*+]\s/.test(line)){
   if(!list)out+='<ul>';list=true
   out+='<li>'+inline(line.slice(2))+'</li>'
   continue
  }
  end()
  if(!line||/^#\s/.test(line))continue
  if(/^#{2,6}\s/.test(line))out+='<h4>'+inline(line.replace(/^#+\s*/,''))+'</h4>'
  else out+='<p>'+inline(line)+'</p>'
 }
 if(code)block()
 end()
 return out
}

export function streetPlan(){
 const walk=(z:number)=>'<rect x="0" y="'+z+'" width="540" height="22" fill="#96a4a5"/>'+
  Array.from({length:36},(_,i)=>'<path d="M'+i*15+' '+z+'v22" stroke="#7c8b8e"/>').join('')
 const rail=(x:number,y:number)=>'<path d="M'+x+' '+y+'h72" stroke="#dce7e3" stroke-width="3"/>'+
  Array.from({length:7},(_,i)=>'<rect x="'+(x+i*12-2)+'" y="'+(y-3)+'" width="4" height="6" fill="white"/>').join('')
 return '<svg class="streetPlan" viewBox="0 0 540 146" role="img" aria-label="俯视示意，七格车道和两侧各两格人行道。北侧向西，南侧向东。护栏在过街口断开。">'+
  '<rect width="540" height="146" fill="#27353b"/>'+walk(0)+walk(100)+rail(44,17)+rail(421,105)+
  '<path d="M0 61H250M294 61H540" stroke="#ffc05a" stroke-width="3" stroke-dasharray="18 12"/>'+
  Array.from({length:5},(_,i)=>'<rect x="254" y="'+(26+16*i)+'" width="32" height="7" rx="1" fill="#f1f6f5"/>').join('')+
  '<path d="M423 41h-57m10-8-10 8 10 8M117 81h57m-10-8 10 8-10 8" fill="none" stroke="white" stroke-width="4" stroke-linejoin="round"/>'+
  '<g fill="#e6eeee" font-size="12"><text x="13" y="46">西行</text><text x="500" y="85">东行</text></g>'+
  '<g fill="#d5e2e4" font-size="12"><text x="11" y="139">↑ 北</text><text x="270" text-anchor="middle" y="139">人行道 2　＋　车道 7　＋　人行道 2</text><text x="527" text-anchor="end" y="139">全宽 11 格</text></g></svg>'
}
