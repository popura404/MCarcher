import {escapeHtml as esc,errorText} from '../api'
import type {Project} from '../model'
import {inspectModel} from '../model-view'
import {materialIndex,namespaceTitle,propertyOptions} from '../material-search'
import {blockIndex} from '../registry'
import {badge,check,field,icon,input,materials,select} from '../ui'
import {materialResolver} from '../terrain/properties'
import {key} from '../terrain/spec-helpers'
import {compileRecipe,conditionDefinitions,copyRecipe,exportRecipe,mapRecipe,parseRecipe,pickMaterial,reviseRecipe,
 type Conditions,type Interval,type LayerRole,type MaterialChoice,type MaterialMix,type Recipe,type RecipeLayer,type RulePoint,
 type Thickness} from '../terrain/recipes'

const roleNames:Record<LayerRole,string>={
 surface:'表层',soil:'土层',rock:'岩层',deep:'深层',cover:'覆盖物',water:'水体',bed:'河床',bank:'岸带'
}
const properties:Record<string,string>={axis:'轴向',facing:'朝向',snowy:'积雪',half:'半部',waterlogged:'含水',
 persistent:'持久',lit:'点亮',type:'类型',layers:'层数',distance:'距离',level:'等级',north:'北',east:'东',south:'南',west:'西'}
const terms:Record<string,string>={true:'是',false:'否',up:'上',down:'下',north:'北',east:'东',south:'南',west:'西'}
const rangeDefaults={
 elevation:[-64,319],slope:[0,90],aspect:[0,360],depth:[0,4],distance:[0,6],weight:[0,1]
} satisfies Record<string,Interval>
type Numeric=keyof typeof rangeDefaults
const conditionNames:Record<keyof Conditions,string>={elevation:'地表 Y',slope:'坡度 °',aspect:'坡向 °',depth:'水深',
 distance:'距水格数',weight:'遮罩权重',original:'原方块',biome:'群系 ID',zone:'分区编号',noise:'噪声',extensions:'扩展条件'}
const layersLabel=(t:Thickness)=>t==='base'?'到底界':typeof t==='number'?t+' 格':Array.isArray(t)?t.join('–')+' 格':'至 Y '+t.toY
const nameOf=(s:string)=>{
 const id=s.split('[',1)[0]
 return materials[id]??id.split(':').at(-1)??id
}
const button=(act:string,label:string,symbol='',cls='',extra='',tip=label)=>
 '<button type="button" data-recipe="'+esc(act)+'" class="'+cls+'" title="'+esc(tip)+'" aria-label="'+esc(tip)+'" '+extra+'>'+icon(symbol)+esc(label)+'</button>'
const small=(act:string,symbol:string,tip:string,off=false)=>
 button(act,'',symbol,'reSmall',off?'disabled':'',tip)
const num=(field:string,n:number,min=-4096,max=4096,step='1')=>
 input(field,n,'number','required min="'+min+'" max="'+max+'" step="'+step+'"')
const checked=(field:string,label:string,on:boolean)=>'<label class="reCheck">'+check(field,on)+esc(label)+'</label>'
const unique=(prefix:string,used:Set<string>)=>{
 let i=1
 const root=prefix.slice(0,84)
 while(used.has(root+'-'+i))i++
 return root+'-'+i
}
const firstMix=(state:string):MaterialMix=>[{state,weight:1}]
function children(data:Recipe){
 return [...data.layers.flatMap(l=>[l.material,...(l.rules??[]).map(r=>r.material)]),...Object.values(data.groups??{}),
  ...(data.fallback?[data.fallback]:[])]
}
function dereference(data:Recipe,value:MaterialChoice):MaterialMix{
 const seen=new Set<string>()
 while(!Array.isArray(value)){
  if(seen.has(value.ref)||!data.groups?.[value.ref])throw Error('材料组缺失或循环引用 '+value.ref)
  seen.add(value.ref)
  value=data.groups[value.ref]
 }
 return value
}
function thicknessFields(t:Thickness){
 const mode=t==='base'?'base':typeof t==='number'?'fixed':Array.isArray(t)?'range':'toY'
 return '<div class="reThickness">'+field('厚度',select('size',mode,{fixed:'固定层数',range:'厚度区间',toY:'延伸至 Y',base:'至填充底界'}))+
  (t==='base'?'':typeof t==='number'?num('thickness',t,1,8192):
   Array.isArray(t)?num('tMin',t[0],1,8192)+'<span>至</span>'+num('tMax',t[1],1,8192):num('toY',t.toY))+'</div>'
}

function conditionFields(when:Conditions){
 const names=Object.keys(conditionNames) as (keyof Conditions)[]
 const keys=names.filter(k=>when[k]!==undefined)
 const defs=conditionDefinitions(),options:Record<string,string>={'':'添加条件…'}
 for(const k of names)if(!keys.includes(k)&&k!=='extensions')options[k]=conditionNames[k]
 for(const [i,d] of defs.entries())options['extension.'+i]=d.label+' v'+d.version
 const layout=keys.flatMap(k=>{
  const remove=small('remove-'+k,'X','移除'+conditionNames[k]+'条件')
  const range=(name:string,[a,b]:Interval,min=-4096,max=1e7)=>num(name+'.0',a,min,max,'any')+
   '<span>至</span>'+num(name+'.1',b,min,max,'any')
  if(k==='extensions')return (when.extensions??[]).map((ref,i)=>{
   const def=defs.find(d=>d.id===ref.id&&d.version===ref.version)!
   const values=Object.entries(def.fields).map(([name,f])=>{
    const id='ext.'+i+'.'+name,value=ref.params[name]
    return field(name,f.type==='enum'?select(id,String(value),Object.fromEntries(f.values.map(v=>[v,v]))):
     f.type==='boolean'?check(id,!!value):num(id,Number(value),f.min,f.max,f.type==='integer'?'1':'any'))
   }).join('')
   return '<div class="reExt"><div class="reRow"><b>'+esc(def.label)+'</b>'+small('remove-ext-'+i,'X','移除扩展')+'</div>'+values+'</div>'
  })
  const values=k==='noise'?num('noise.scale',when.noise!.scale,1,65536,'any')+range('noise',when.noise!.range,0,1):
   k==='zone'||k==='biome'||k==='original'?input('list.'+k,when[k]!.join('；'),'text','placeholder="多项用分号隔开" required'):
    range(k,when[k]!)
  return ['<div class="reCondition"><span>'+conditionNames[k]+'</span>'+values+remove+'</div>']
 }).join('')
 return '<div class="reRow reSub"><b>分布条件</b><small>'+(keys.length?'同时满足才生效':'所有位置')+'</small>'+
  select('addCondition','',options)+'</div><div class="reConditions">'+layout+'</div>'+
  (when.noise?'<small>噪声依次为尺度、下限和上限，取值区间 0–1。</small>':'')+
  (when.aspect?'<small>坡向从正北顺时针计。起值大于终值时跨越北向。</small>':'')
}

const blankPoint:RulePoint={x:0,z:0,elevation:64,slope:10,aspect:0,depth:0,distance:12,zone:0,
 weight:1,original:'minecraft:grass_block[snowy=false]',biome:'minecraft:plains'}
function previewColumn(recipe:Recipe,project:Project,p:RulePoint){
 const {layers}=compileRecipe(recipe,project.catalog?.blocks)
 const runs=layers(p,Math.max(-2048,p.elevation-15))
 return runs.map(({lo,hi,material,id,role})=>{
  const state=pickMaterial(material,recipe.seed,id,p.x,hi,p.z)
  return '<div class="reSampleLine" title="'+esc(state)+'">'+badge(state)+'<span>'+roleNames[role]+'</span><span>Y '+
   hi+(lo!==hi?' 至 '+lo:'')+'</span><span>'+esc(nameOf(state))+'</span><small>'+esc(id)+'</small></div>'
 }).join('')||'<p>没有命中地层，将保留原列。</p>'
}
function sampleFields(p:RulePoint){
 return '<details class="reSample"><summary>单列试算</summary><div class="reProbe">'+
  field('地表 Y',num('probe.elevation',p.elevation,-2048,2047))+
  field('坡度 °',num('probe.slope',p.slope,0,90,'any'))+field('坡向 °',num('probe.aspect',p.aspect,0,360,'any'))+
  field('水深',num('probe.depth',p.depth,0,4096))+field('距水',num('probe.distance',p.distance,0,1e7,'any'))+
  field('分区',num('probe.zone',p.zone!,0,65535))+field('权重',num('probe.weight',p.weight!,0,1,'any'))+
  field('X',num('probe.x',p.x,-29999983,29999983))+field('Z',num('probe.z',p.z,-29999983,29999983))+'</div>'+
  field('群系',input('probe.biome',p.biome))+field('原方块',input('probe.original',p.original))+
  '<div data-part="example"></div><small>按当前种子显示每个区间最上方的方块，向下检查 16 格。</small></details>'
}

function directory(project:Project,sample?:string){
 const blocks=new Map(blockIndex())
 for(const [id,b] of blockIndex(project.catalog?.blocks))blocks.set(id,b)
 const names=new Set([...blocks.keys(),...Object.keys(project.catalog?.names??{})])
 const index=materialIndex()
 const spaces:Record<string,string>=Object.create(null)
 spaces['']='全部来源'
 const list=[...names].map(id=>{
  const b=blocks.get(id),name=project.catalog?.names?.[id]??materials[id]??b?.name??nameOf(id)
  const space=id.split(':')[0]
  spaces[space]=space==='minecraft'?'原版 1.20.1':namespaceTitle(space)
  const search=index.text(id,name,project.catalog?.terms?.[id])+(space==='minecraft'?'':' 模组')
  return {id,name,search,space,state:b?.defaultState??id}
 })
 const html='<div class="reBrowser"><div class="reRow"><h3>方块目录</h3>'+
  (sample?button('sample','使用吸管','Paintbrush','reLink'):'')+'</div>'+
  '<div class="reSearch">'+input('search','','search','placeholder="搜索名称、ID 或别名" aria-label="搜索方块"')+
  select('namespace','',spaces)+'</div>'+
  '<div data-part="results" class="scroll"></div><div class="reRow rePages"><small data-part="count"></small>'+
  small('prev','ChevronUp','上一页')+small('next','ChevronDown','下一页')+'</div></div>'+
  '<div class="reRegistry scroll"><div data-part="model"><small data-part="modelStatus"></small></div>'+
  '<div class="reState">'+field('状态',input('blockState','','text','spellcheck="false" autocomplete="off"'))+
  '<div data-part="properties"></div><div data-part="facts"></div></div></div>'+
  '<div class="reRow reWrite">'+button('append','加入混合','Plus','bordered')+button('replace','替换选中项','Check','bordered')+'</div>'
 function connect(dialog:HTMLDialogElement){
  const part=(name:string)=>dialog.querySelector<HTMLElement>('[data-part="'+name+'"]')!
  const get=(name:string)=>dialog.querySelector<HTMLInputElement>('[data-field="'+name+'"]')!
  const browse=part('results'),resolver=materialResolver(project.catalog?.blocks)
  const model=inspectModel(part('model'),part('modelStatus'))
  let active='',page=0,lastState='',timer=0
  const perPage=48
  function draw(reset=true){
   if(reset)page=0
   const space=get('namespace').value,keywords=get('search').value.toLowerCase().trim().split(/\s+/)
   const found=list.filter(b=>(!space||space===b.space)&&index.matches(b.space,b.search,keywords))
   const pages=Math.max(1,Math.ceil(found.length/perPage))
   page=Math.max(0,Math.min(page,pages-1))
   const shown=found.slice(page*perPage,(page+1)*perPage)
   browse.innerHTML=shown.map(({id,name})=>'<button type="button" data-block="'+esc(id)+'" title="'+esc(id)+
    '" class="'+(active===id?'on':'')+'">'+badge(id)+'<span>'+esc(name)+
    (!blocks.has(id)?'<em>未注册</em>':blocks.get(id)?.blockEntity?'<em>方块实体</em>':'')+
    '</span><small>'+esc(id)+'</small></button>').join('')||'<p>未找到匹配的方块。</p>'
   browse.scrollTop=0
   part('count').textContent=found.length+' 种 · '+(page+1)+' / '+pages
   dialog.querySelector<HTMLButtonElement>('[data-recipe="prev"]')!.disabled=page===0
   dialog.querySelector<HTMLButtonElement>('[data-recipe="next"]')!.disabled=page>=pages-1
  }
  function show(raw:string,typing=false){
   if(!typing)get('blockState').value=raw
   const facts=part('facts'),props=part('properties')
   try{
    const m=resolver(raw)
    active=m.id
    const block=blocks.get(m.id),fields=m.state.split('[')[1]
    const values=Object.fromEntries(fields?fields.slice(0,-1).split(',').map(s=>s.split('=')):[])
    if(!typing)get('blockState').value=m.state
    props.innerHTML=Object.entries(block?.properties??{}).map(([k,allowed])=>{
     const {title,options}=propertyOptions(m.id,k,allowed,properties,terms)
     return field(title,select('prop.'+k,values[k],options))
    }).join('')
    const statuses:[string,boolean|undefined][]=[
     ['绘制',m.paintable],['承重',m.support],['可替换',m.replaceable],['可通行',m.walkThrough],
     ['重力',m.gravity],['流体',m.fluid],['依附',m.attached],['方块实体',m.blockEntity]]
    facts.innerHTML='<div class="reOrigin"><b>'+esc(nameOf(m.state))+'</b><small>'+
     esc(m.verified?'Forge 状态验证':m.id.startsWith('minecraft:')?'原版目录':m.id.split(':')[0])+'</small></div>'+
     (!m.registered?'<p class="warn">未注册。请加载目标 Forge 目录。</p>':
      '<div class="reFacts">'+statuses.map(([k,v])=>'<span>'+k+' <b class="'+(v===undefined?'warn':v?'ok':'')+
       '">'+(v===undefined?'未知':v?'是':'否')+'</b></span>').join('')+'</div>'+
      (m.blockEntity?'<p class="warn">需要方块实体，不能用于地形。</p>':!m.paintable?'<p class="warn">此状态禁止绘制。</p>':''))
    if(lastState!==m.state){lastState=m.state;void model.show(m.state,m.registered?undefined:project.catalog?.hints)}
   }catch(e){
    props.innerHTML=''
    facts.innerHTML='<p class="warn">'+esc(errorText(e))+'</p>'
   }
   for(const el of browse.querySelectorAll<HTMLElement>('[data-block]'))el.classList.toggle('on',el.dataset.block===active)
  }

  function state(){
   const m=resolver(get('blockState').value)
   if(!m.registered)throw Error('目标目录缺少 '+m.id)
   if(m.blockEntity||!m.paintable)throw Error('当前方块不能用于地层 '+m.id)
   return m.state
  }
  function changeProperty(name:string,value:string){
   const m=resolver(get('blockState').value)
   const all=Object.fromEntries(m.state.split('[')[1].slice(0,-1).split(',').map(s=>s.split('=')))
   all[name]=value
   show(m.id+'['+Object.entries(all).map(([k,v])=>k+'='+v).join(',')+']')
  }
  get('namespace').onchange=()=>draw()
  get('search').oninput=()=>{
   clearTimeout(timer)
   timer=window.setTimeout(()=>draw(),75)
  }
  get('blockState').oninput=()=>show(get('blockState').value,true)
  browse.onclick=e=>{
   const id=(e.target as Element).closest<HTMLElement>('[data-block]')?.dataset.block
   if(id)show(blocks.get(id)?.defaultState??id)
  }
  draw()
  return {show,state,changeProperty,page:(step:number)=>{page+=step;draw(false)},
   dispose:()=>{clearTimeout(timer);model.dispose()}}
 }
 return {html,connect}
}

/** A separate modal can be opened from the nature panel without replacing
 * its input controls. Only return a validated data snapshot on acceptance. */
export async function editRecipe(project:Project,recipe:Recipe,sample?:string):Promise<Recipe|undefined>{
 const blocks=project.catalog?.blocks,resolve=materialResolver(blocks)
 const original=parseRecipe(recipe,blocks),browser=directory(project,sample)
 let data=structuredClone(original)
 const dialog=document.createElement('dialog')
 dialog.id='terrainRecipe'
 dialog.setAttribute('aria-labelledby','recipeHeading')
 dialog.innerHTML='<div class="reHead"><h2 id="recipeHeading">'+icon('Layers2')+'地层配方</h2>'+
  field('名称',input('recipeName',data.name,'text','required maxlength="128"'))+
  field('种子',num('recipeSeed',data.seed,0,4294967295))+
  '<small data-part="version"></small>'+button('json','JSON','FileJson2','bordered')+
  small('cancel','X','关闭配方编辑器')+'</div>'+
  '<div class="reBody" data-part="form"><div class="reRail scroll" data-part="rail"></div>'+
  '<div class="reEditor scroll" data-part="editor"></div><div class="rePicker">'+browser.html+'</div></div>'+
  '<div class="reJSON" data-part="json" hidden><div class="reRow"><b>编辑配方 JSON</b>'+
  '<small>校验后更新表单，保留原文件和已生成的图层。</small>'+button('resetJson','放弃文本修改','Undo2')+'</div>'+
  '<textarea aria-label="地层配方 JSON" spellcheck="false"></textarea></div>'+
  '<div class="reFoot"><div role="status" aria-live="polite" data-part="notice"></div>'+
  button('reset','还原','Undo2')+button('cancel','取消')+
  button('copy','另存为副本','Copy','bordered')+button('apply','使用配方','Check','primary')+'</div>'
 const part=(name:string)=>dialog.querySelector<HTMLElement>('[data-part="'+name+'"]')!
 const get=(name:string)=>dialog.querySelector<HTMLInputElement>('[data-field="'+name+'"]')!
 const command=(name:string)=>dialog.querySelector<HTMLButtonElement>('[data-recipe="'+name+'"]')!
 const notice=(text:string,bad=false)=>{part('notice').textContent=text;part('notice').classList.toggle('warn',bad)}
 const rail=part('rail'),body=part('editor'),json=dialog.querySelector('textarea')!
 document.body.append(dialog)
 dialog.showModal()
 const picker=browser.connect(dialog)
 const probe={...blankPoint}
 let selected=Math.max(0,data.layers.findIndex(l=>l.role==='surface')),ruleIndex=-1,group='',slot=0
 let result:Recipe|undefined
 const layer=()=>!group?data.layers[selected]:undefined
 const rule=()=>layer()?.rules?.[ruleIndex]
 const target=()=>rule()??layer()
 const choice=()=>target()?.material??(group?data.groups![group]:data.fallback!)
 const assign=(m:MaterialChoice)=>{
  const t=target()
  if(t)t.material=m
  else if(group)data.groups![group]=m
  else data.fallback=m
 }
 const mix=()=>dereference(data,choice())
 const own=()=>{
  const v=choice()
  if(Array.isArray(v))return v
  const copy=structuredClone(mix())
  assign(copy)
  return copy
 }
 const idSet=()=>new Set(data.layers.flatMap(l=>[l.id,...(l.rules??[]).map(r=>r.id)]))

 function brief(){
  part('version').textContent=data.id+' · r'+data.revision
  part('version').title=part('version').textContent
  const missing=new Set<string>(),deps=new Set<string>()
  for(const m of children(data))if(Array.isArray(m))for(const item of m){
   const p=resolve(item.state)
   deps.add(p.id)
   if(!p.paintable)missing.add(p.id)
  }
  if(missing.size)notice(missing.size+' 种材料无法绘制。请替换 '+[...missing].slice(0,3).join('、'),true)
  else notice(data.layers.filter(l=>l.enabled!==false).length+' 个启用图层 · '+deps.size+' 种材料。返回后重新预览。')
 }
 function drawRail(){
  const scroll=rail.scrollTop
  function row(action:string,selected:boolean,id:string,title:string,material:MaterialChoice,meta='',muted=false){
   const mix=dereference(data,material),first=mix[0]?.state
   const info=title+' · '+id+(meta?' · '+meta:'')
   return '<button type="button" data-recipe="'+esc(action)+'" class="reLayer'+(selected?' on':'')+(muted?' reOff':'')+
    '" title="'+esc(info)+'" aria-pressed="'+selected+'"><span class="reStrip">'+mix.slice(0,4).map(m=>badge(m.state)).join('')+
    '</span><span><b>'+esc(title)+'</b><small>'+esc(id)+'</small></span>'+
    (muted?icon('EyeOff'):'<small>'+esc(meta||(first?nameOf(first):''))+'</small>')+'</button>'
  }
  const groups=Object.entries(data.groups??{})
  rail.innerHTML='<div class="reRow"><h3>层序 · '+data.layers.length+'</h3>'+small('newLayer','Plus','添加地层')+'</div>'+
   data.layers.map((l,i)=>row('layer-'+i,layer()===l,l.id,roleNames[l.role],l.material,layersLabel(l.thickness),l.enabled===false)).join('')+
   '<div class="reRow reSub"><h3>材料组 · '+groups.length+'</h3>'+small('newGroup','Plus','新建材料组')+'</div>'+
   groups.map(([k,material],i)=>row('group-'+i,group===k,k,k,material,dereference(data,material).length+' 种')).join('')+
   (!groups.length?'<p>把常用的混合材料存为一组，供多层引用。</p>':'')+
   '<div class="reRow reSub"><h3>未覆盖处</h3>'+(data.fallback?'':small('fallback','Plus','添加兜底层'))+'</div>'+
   (data.fallback?row('fallback',!layer()&&!group,'fallback','兜底层',data.fallback):'<p>保留原方块</p>')
  rail.scrollTop=scroll
 }
 function layout(){
  const l=layer(),r=rule(),t=target()
  const item=l?'地层':group?'材料组':'兜底层'
  const header='<div class="reRow reTitle"><h3>'+item+'</h3>'+
   (l||group?field('编号',input('token',l?.id??group,'text','required maxlength="96"')):'')+
   (l?checked('active','启用',l.enabled!==false)+small('up','ChevronUp','上移地层',selected===0)+
    small('down','ChevronDown','下移地层',selected===data.layers.length-1):'')+
   (l||group?small('duplicate','Copy','复制'+item):'')+small('remove','Trash2','删除'+item,!!l&&data.layers.length===1)+'</div>'
  const rules=l?.rules??[]
  const layerInputs=l?'<div class="reSetup">'+field('用途',select('role',l.role,roleNames))+thicknessFields(l.thickness)+'</div>'+
   '<div class="reRow reRules">'+select('chooseRule',String(ruleIndex),Object.fromEntries([
    ['-1','基础材料与生效条件'],...rules.map((r,i)=>[String(i),'覆盖 '+(i+1)+' · '+r.id+(r.enabled===false?'（停用）':'')])]))+
   button('newRule','覆盖规则','Plus','bordered','','添加覆盖规则')+'</div>':''
  const controls=r?'<div class="reRule"><div class="reRow">'+
   field('规则编号',input('ruleId',r.id,'text','required maxlength="96"'))+
   checked('ruleEnabled','启用',r.enabled!==false)+small('ruleUp','ChevronUp','上移规则',ruleIndex===0)+
   small('ruleDown','ChevronDown','下移规则',ruleIndex===rules.length-1)+small('removeRule','Trash2','删除覆盖规则')+'</div>'+
   '<div class="reRuleGrid">'+field('优先级',num('priority',r.priority,-1e6,1e6))+
   field('混合',num('blend',r.blend??1,0,1,'any'))+field('过渡宽',num('transition',r.transition??0,0,65536,'any'))+
   '</div><small>优先级高的规则先匹配。同级按列表顺序，混合值为 0–1。</small></div>':''

  const m=choice(),items=mix(),ref=Array.isArray(m)?'':m.ref
  const refs=Object.fromEntries([['','独立材料'],...Object.keys(data.groups??{}).filter(id=>id!==group).map(id=>[id,'引用 · '+id])])
  const weights=items.map(({state,weight},i)=>
   '<div class="reMaterial"><button type="button" data-recipe="material-'+i+'" class="'+(i===slot?'on':'')+
   '" aria-pressed="'+(i===slot)+'" title="'+esc(state)+'">'+badge(state)+'<span><b>'+esc(nameOf(state))+'</b><small>'+
   esc(state)+'</small></span></button>'+input('weight.'+i,weight,'number','required min="0" max="1000000000" step="any" aria-label="权重 '+
   (i+1)+'" '+(ref?'readonly':''))+'<small data-share></small>'+
   small('deleteMaterial-'+i,'X','移除材料',!!ref||items.length===1)+'</div>').join('')
  body.innerHTML=header+layerInputs+controls+
   '<div class="reRow reSub"><b>材料与权重</b>'+select('reference',ref,refs)+
   (ref?button('editGroup','编辑组','PenLine','bordered'):button('saveGroup','存为组','Plus','bordered'))+'</div>'+
   (ref?'<small>编辑组将更新全部引用。向当前层加入或替换材料会创建独立副本。</small>':'')+
   '<div class="reWeights">'+weights+'</div><div class="reRow reHint"><small>选中材料后，在右侧选取方块。</small>'+
   button('replaceAll','配方内全部替换','ArrowLeftRight','reLink','','用右侧状态替换整个配方内的 '+items[slot].state)+'</div>'+
   (t?conditionFields(t.when??{}):'')+sampleFields(probe)
 }
 function evaluate(){
  try{
   const items=mix(),sum=items.reduce((n,m)=>n+m.weight,0)
   body.querySelectorAll<HTMLElement>('[data-share]').forEach((el,i)=>{
    el.textContent=sum?(100*items[i].weight/sum).toFixed(1)+'%':'—'
   })
   brief()
   part('example').innerHTML=previewColumn(data,project,probe)
  }catch(e){
   part('example').textContent='请先修正配方参数。'
   notice(errorText(e),true)
  }
 }
 function render(options:{focus?:boolean,pick?:boolean}={}){
  const top=body.scrollTop,expanded=body.querySelector('details')?.open
  slot=Math.min(slot,mix().length-1)
  get('recipeName').value=data.name
  get('recipeSeed').value=String(data.seed)
  drawRail()
  layout()
  if(expanded)body.querySelector('details')!.open=true
  evaluate()
  body.scrollTop=options.focus?0:top
  if(options.focus)rail.querySelector('.reLayer.on')?.scrollIntoView({block:'nearest'})
  if(options.pick)picker.show(mix()[slot].state)
 }
 function navigate(index:number,g='',rule=-1){
  selected=index;group=g;ruleIndex=rule;slot=0
  render({focus:true,pick:true})
 }
 function editGroup(id:string){
  const groups=data.groups!
  if(id===group)return
  if(Object.hasOwn(groups,id))throw Error('已存在同名材料组 '+id)
  for(const value of children(data))if(!Array.isArray(value)&&value.ref===group)value.ref=id
  data.groups=Object.fromEntries(Object.entries(groups).map(([k,v])=>[k===group?id:k,v]))
  group=id
 }
 function createGroup(value:MaterialChoice){
  const groups=data.groups??={}
  const id=unique('mix',new Set(Object.keys(groups)))
  groups[id]=structuredClone(value)
  return id
 }
 function addCondition(k:string){
  const t=target()!,when=t.when??={}
  if(Object.hasOwn(rangeDefaults,k))when[k as Numeric]=[...rangeDefaults[k as Numeric]]
  else if(k==='original')when.original=[picker.state()]
  else if(k==='zone')when.zone=[0]
  else if(k==='biome')when.biome=['minecraft:plains']
  else if(k==='noise')when.noise={scale:16,range:[0.5,1]}
  else if(k.startsWith('extension.')){
   const {id,version,fields}=conditionDefinitions()[Number(k.split('.')[1])]
   const params=Object.fromEntries(Object.entries(fields).map(([key,f])=>
    [key,f.type==='enum'?f.values[0]:f.type==='boolean'?false:f.min]))
   const list=when.extensions??=[]
   list.push({id,version,params})
  }
 }
 function change(el:HTMLInputElement){
  const field=el.dataset.field!
  if(field==='blockState'||field==='search'||field==='namespace')return
  const [k,index,...parts]=field.split('.')
  const text=el.value.trim(),value=Number(text),i=Number(index)
  const l=layer(),r=rule(),when=target()?.when
  if(k==='prop')return picker.changeProperty(field.slice(5),text)
  if(k==='probe'){
   const obj=probe as unknown as Record<string,string|number>
   obj[index]=el.type==='number'?value:text
  }else if(k==='weight')own()[i].weight=value
  else if(k==='recipeName')data.name=text
  else if(k==='recipeSeed')data.seed=value
  else if(k==='token'||k==='ruleId'){
   const id=key(text,'编号')
   if(group)editGroup(id)
   else{
    const t=k==='token'?l!:r!
    if(id!==t.id&&idSet().has(id))throw Error('地层与规则编号不能重复 '+id)
    t.id=id
    if(k==='ruleId')get('chooseRule').querySelector('option:checked')!.textContent='覆盖 '+(ruleIndex+1)+' · '+id
   }
   el.value=id
  }else if(k==='active')l!.enabled=el.checked
  else if(k==='role')l!.role=text as LayerRole
  else if(k==='size'){
   l!.thickness=text==='fixed'?1:text==='range'?[2,4]:text==='toY'?{toY:0}:'base'
   return render()
  }else if(k==='thickness')l!.thickness=value
  else if(k==='tMin'||k==='tMax')(l!.thickness as Interval)[k==='tMax'?1:0]=value
  else if(k==='toY')l!.thickness={toY:value}
  else if(k==='chooseRule')return navigate(selected,group,value)
  else if(k==='ruleEnabled'){
   r!.enabled=el.checked
   return render()
  }else if(k==='priority'||k==='transition'||k==='blend')r![k]=value
  else if(k==='reference'){
   const prev=choice()
   if(!text)own()
   else assign({ref:text})
   try{mix()}catch(e){assign(prev);render();throw e}
   slot=0
   return render({pick:true})
  }else if(k==='addCondition'){
   el.value=''
   if(!text)return
   addCondition(text)
   return render()
  }else if(k==='list'){
   const ids=text.split(/[;；]/).map(v=>v.trim()).filter(Boolean)
   if(index==='zone')when!.zone=ids.map(Number)
   if(index==='original'||index==='biome')when![index]=ids
  }else if(k==='noise'){
   if(index==='scale')when!.noise!.scale=value
   else when!.noise!.range[i]=value
  }else if(k==='ext')when!.extensions![i].params[parts.join('.')]=el.type==='checkbox'?el.checked:el.type==='number'?value:text
  else if(Object.hasOwn(rangeDefaults,k))when![k as Numeric]![i]=value
  if(k==='role'||k==='token'||k==='active')drawRail()
  if(k==='thickness'||k==='toY'||k==='tMin'||k==='tMax'){
   const detail=rail.querySelector<HTMLElement>('.reLayer.on > small')
   if(detail)detail.textContent=layersLabel(l!.thickness)
  }
  evaluate()
 }

 function toggleJson(open:boolean){
  part('json').hidden=!open
  part('form').hidden=open
  get('recipeName').disabled=get('recipeSeed').disabled=open
  command('json').innerHTML=icon(open?'Check':'FileJson2')+(open?'校验并返回':'JSON')
  command('json').setAttribute('aria-label',open?'校验并返回':'JSON')
  if(open)json.focus()
 }
 function snapshot(){
  const value=parseRecipe(part('json').hidden?data:json.value,blocks)
  if(value.id!==original.id||value.revision!==original.revision)
   throw Error('配方编号和修订号由编辑器维护。请还原这两个值，或使用另存为副本。')
  return value
 }
 function separate(){
  const candidate=parseRecipe(part('json').hidden?data:json.value,blocks)
  const used=new Set([original.id])
  for(const item of project.objects)if(item.kind==='terrain'&&item.nature){
   const id=(item.nature.parameters.recipe as Recipe|undefined)?.id
   if(id)used.add(id)
  }
  const id=used.has(candidate.id)?unique(candidate.id,used):candidate.id
  return copyRecipe(candidate,id,candidate.name.slice(0,123)+' · 副本',blocks)
 }
 function dispatch(action:string){
  if(action==='cancel'){dialog.close();return}
  if(action==='reset'){
   data=structuredClone(original)
   toggleJson(false)
   return navigate(Math.max(0,data.layers.findIndex(l=>l.role==='surface')))
  }
  if(action==='resetJson'){toggleJson(false);render();return}
  if(part('json').hidden){
   const invalid=dialog.querySelector<HTMLInputElement>(':invalid')
   if(invalid){
    invalid.reportValidity()
    return notice(invalid.validationMessage,true)
   }
  }
  if(action==='apply'||action==='copy'){
   if(action==='copy')result=separate()
   else{
    const current=snapshot()
    result=JSON.stringify(current)===JSON.stringify(original)?original:reviseRecipe(current,{},blocks)
   }
   dialog.close()
   return
  }
  if(action==='json'){
   if(part('json').hidden){
    json.value=exportRecipe(data,blocks)
    toggleJson(true)
    notice('保留编号和修订号。保存修改时自动生成新修订。')
   }else{
    data=snapshot()
    toggleJson(false)
    navigate(Math.min(Math.max(selected,0),data.layers.length-1))
   }
   return
  }
  const l=layer(),r=rule(),items=mix(),ix=Number(action.split('-').at(-1))
  if(action==='prev'||action==='next')return picker.page(action==='next'?1:-1)
  if(action==='sample')return picker.show(sample!)
  if(action.startsWith('layer-'))return navigate(ix)
  if(action.startsWith('group-'))return navigate(-1,Object.keys(data.groups!)[ix])
  if(action==='fallback'){
   if(!data.fallback)data.fallback=firstMix(picker.state())
   return navigate(-1)
  }
  if(action==='newLayer'){
   const next:RecipeLayer={id:unique('layer',idSet()),role:'soil',thickness:1,material:firstMix(picker.state())}
   const i=selected<0?data.layers.length:selected+1
   data.layers.splice(i,0,next)
   return navigate(i)
  }
  if(action==='newGroup')return navigate(-1,createGroup(firstMix(picker.state())))
  if(action==='saveGroup'){
   const id=createGroup(choice())
   assign({ref:id})
   return render()
  }
  if(action==='editGroup'){
   const m=choice()
   if(!Array.isArray(m))return navigate(-1,m.ref)
  }
  if(action==='duplicate'){
   if(group)return navigate(-1,createGroup(choice()))
   const copy=structuredClone(l!),ids=idSet()
   copy.id=unique(l!.id,ids)
   ids.add(copy.id)
   for(const rule of copy.rules??[]){
    rule.id=unique(rule.id,ids)
    ids.add(rule.id)
   }
   data.layers.splice(selected+1,0,copy)
   return navigate(selected+1)
  }
  if(action==='remove'){
   if(l)data.layers.splice(selected,1)
   else if(group){
    if(children(data).some(m=>!Array.isArray(m)&&m.ref===group))throw Error('材料组 '+group+' 仍有引用。请先改为独立材料。')
    delete data.groups![group]
   }else delete data.fallback
   return navigate(Math.min(Math.max(selected,0),data.layers.length-1))
  }
  if(action==='up'||action==='down'){
   const i=selected+(action==='up'?-1:1)
   data.layers.splice(selected,1)
   data.layers.splice(i,0,l!)
   return navigate(i,'',ruleIndex)
  }
  if(action==='newRule'){
   const list=l!.rules??=[]
   list.push({id:unique('rule',idSet()),priority:10,when:{},material:structuredClone(l!.material)})
   return navigate(selected,'',list.length-1)
  }
  if(action==='ruleUp'||action==='ruleDown'||action==='removeRule'){
   const rules=l!.rules!
   rules.splice(ruleIndex,1)
   if(action==='removeRule')return navigate(selected)
   const i=ruleIndex+(action==='ruleUp'?-1:1)
   rules.splice(i,0,r!)
   return navigate(selected,'',i)
  }
  if(action.startsWith('material-')){
   slot=ix
   return render({pick:true})
  }
  if(action.startsWith('deleteMaterial-')){
   own().splice(ix,1)
   slot=Math.max(0,slot-(slot>=ix?1:0))
   return render({pick:true})
  }
  if(action==='append'||action==='replace'){
   const state=picker.state(),m=own()
   if(action==='append'){slot=m.length;m.push({state,weight:1})}
   else m[slot].state=state
   render()
   body.querySelector('.reMaterial button.on')?.scrollIntoView({block:'nearest'})
   return
  }
  if(action==='replaceAll'){
   const replacement=picker.state(),state=items[slot].state
   const mapped=mapRecipe(data,{[state]:replacement},blocks)
   mapped.revision=data.revision
   data=mapped
   render()
   notice('配方内已替换 '+state+' → '+replacement+'。返回后请重新预览。')
   return
  }
  if(action.startsWith('remove-')){
   const when=target()!.when!
   if(action.startsWith('remove-ext-')){
    when.extensions!.splice(ix,1)
    if(!when.extensions?.length)delete when.extensions
   }else delete when[action.slice(7) as keyof Conditions]
   return render()
  }
 }
 // Keep shortcuts such as Delete, Space, wheel zoom and Enter scoped to this
 // nested dialog. The parent form and the map remain untouched until apply.
 for(const name of ['keydown','keyup','pointerdown','pointermove','pointerup','pointercancel','wheel','dblclick','contextmenu'])
  dialog.addEventListener(name,e=>e.stopPropagation())
 dialog.oninput=e=>{
  e.stopPropagation()
  const el=e.target as HTMLInputElement
  el.setCustomValidity?.('')
 }
 dialog.onchange=e=>{
  e.stopPropagation()
  const el=e.target as HTMLInputElement
  if(!el.dataset.field||!el.checkValidity())return
  try{change(el)}catch(err){
   if(el.type==='text')el.setCustomValidity(errorText(err))
   notice(errorText(err),true)
  }
 }
 dialog.onclick=e=>{
  e.stopPropagation()
  const action=(e.target as Element).closest<HTMLButtonElement>('[data-recipe]')?.dataset.recipe
  if(action)try{dispatch(action)}catch(err){notice(errorText(err),true)}
 }
 try{
  render({pick:true,focus:true})
  return await new Promise<Recipe|undefined>(done=>{dialog.onclose=()=>done(result)})
 }finally{
  picker.dispose()
  dialog.remove()
 }
}
