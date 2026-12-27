import {AIR,canonicalState,makePrefab,validateTemplate,type Emit} from '../engine/index.ts'
import {isAir} from '../engine/states.ts'
import {templateVolume} from '../engine/prefabs.ts'
import {roadBudget,type SamplingContext} from './agent-sample'
import {within} from './baseline'
import {groundBlock} from './eyedropper'
import {blockIndex,stateResolver} from './registry'
import {design,dims,touches,uid,valid,type Bounds,type Item,type Point,type Template} from './model'

export type SelectionRequest={
 action:'inspect'|'copy'|'move'|'clipboard'|'paste'|'fill'|'replace'|'clear'
 area:Bounds
 target?:Point
 includeAir?:boolean
 state?:string
 match?:string
 template?:Template
}
export type SelectionResult={
 items:Item[]
 template?:Template
 summary:{
  volume:number,nonAir:number,blockEntities:number,protected:number,changed:number,overwritten:number,cleared:number,
  unregistered:number,missingIds:string[],materials:{state:string,count:number}[],warnings:string[],destination?:Bounds
 }
}

const EDGE=29_999_983,LIMIT=500_000,PROTECTED=1,ENTITY=2,LINKED=4
const labels={copy:'复制选区',move:'移动选区',fill:'填充选区',replace:'替换选区',clear:'清空选区',paste:'粘贴选区',clipboard:'选区快照',inspect:'检查选区'}
function validateBox(b:Bounds,vp:SamplingContext){
 if(!b||![b.minX,b.minY,b.minZ,b.maxX,b.maxY,b.maxZ].every(Number.isSafeInteger)||
    b.minX< -EDGE||b.maxX>EDGE||b.minZ< -EDGE||b.maxZ>EDGE||dims(b).some(n=>n<1))throw Error('选区坐标无效或超出世界边界')
 if(b.minY<(vp.world?.minY??-64)||b.maxY>(vp.world?.maxY??319))throw Error('选区超出维度高度')
 const [w,h,d]=dims(b)
 if(w*h*d>LIMIT||w>65535||d>65535)throw Error('选区最多 50 万格，单边不超过 65,535 格，请分段操作')
 if(((b.maxX>>4)-(b.minX>>4)+1)*((b.maxZ>>4)-(b.minZ>>4)+1)>512)
  throw Error('单个选区最多跨 512 个区块，请缩小范围')
}
function offset(b:Bounds,x:number,y:number,z:number){
 return ((y-b.minY)*(b.maxZ-b.minZ+1)+z-b.minZ)*(b.maxX-b.minX+1)+x-b.minX
}
function position(b:Bounds,i:number):Point{
 const w=b.maxX-b.minX+1,d=b.maxZ-b.minZ+1,row=Math.floor(i/w)
 return {x:b.minX+i%w,y:b.minY+Math.floor(row/d),z:b.minZ+row%d}
}
function grid(box:Bounds){
 const volume=dims(box).reduce((a,b)=>a*b)
 return {box,cells:new Uint32Array(volume),flags:new Uint8Array(volume)}
}
type Grid=ReturnType<typeof grid>

// Only this bounded snapshot and a small batch of detailed chunks are live.
// Both source and destination are sampled before creating any draft objects.
export async function editSelection(vp:SamplingContext,req:SelectionRequest,signal?:AbortSignal):Promise<SelectionResult>{
 const {project,world}=vp,{area,action,target}=req
 const serial=world?.serial
 const original=()=>!!(vp as SamplingContext&{original?:boolean}).original
 function check(){
  signal?.throwIfAborted()
  if(original())throw Error('当前显示原存档，请先切回设计视图')
  if(project.world&&!world)throw Error('请先重新关联存档，不能将未读取的区块视为空气')
  if(vp.project!==project||vp.world!==world||vp.world?.serial!==serial)throw Error('工程或存档已变化，请重新预览选区')
 }
 check()
 if(!Object.hasOwn(labels,action))throw Error('未知选区操作')
 validateBox(area,vp)
 const [w,h,d]=dims(area),volume=w*h*d
 const transfer=action==='copy'||action==='move'||action==='paste'
 const needState=action==='fill'||action==='replace'
 if(transfer!==!!target||!transfer&&req.includeAir!==undefined||
   needState!==(req.state!==undefined)||(action==='replace')!==(req.match!==undefined)||
   (action==='paste')!==(req.template!==undefined))throw Error('选区参数与操作不匹配')
 if(target&&![target.x,target.y,target.z].every(Number.isSafeInteger))throw Error('请输入目标最小角的整数坐标')
 const destination=target?{minX:target.x,minY:target.y,minZ:target.z,maxX:target.x+w-1,maxY:target.y+h-1,maxZ:target.z+d-1}:area
 validateBox(destination,vp)
 const source=grid(area)
 const summary:SelectionResult['summary']={volume,nonAir:0,blockEntities:0,protected:0,changed:0,overwritten:0,
  cleared:0,unregistered:0,missingIds:[],materials:[],warnings:[],...(transfer?{destination}:{})}
 const palette:string[]=[],lookup=new Map<string,number>(),entities=new Set<number>(),missing=new Map<number,string>()
 const blocks=blockIndex(project.catalog?.blocks),vanilla=blockIndex(),resolve=stateResolver(project.catalog?.blocks)
 function intern(state:string){
  const known=lookup.get(state)
  if(known!==undefined)return known
  const id=state.split('[')[0],entry=blocks.get(id)??vanilla.get(id),n=palette.length
  if(!entry)missing.set(n,id)
  if(entry?.blockEntity)entities.add(n)
  lookup.set(state,n)
  palette.push(state)
  return n
 }
 const air=intern(AIR)
 const charge=roadBudget(16_000_000)
 let slice=performance.now()
 async function yieldIfBusy(){
  if(performance.now()-slice>8){
   await new Promise(resolve=>setTimeout(resolve,0))
   check()
   slice=performance.now()
  }
 }
 async function scan({box:b,cells,flags}:Grid){
  let visits=0
  for(const zone of project.zones){
   if(!touches(zone,b))continue
   const left=Math.max(b.minX,zone.minX),right=Math.min(b.maxX,zone.maxX)
   for(let y=Math.max(b.minY,zone.minY);y<=Math.min(zone.maxY,b.maxY);y++)
    for(let z=Math.max(b.minZ,zone.minZ);z<=Math.min(zone.maxZ,b.maxZ);z++){
     if(++visits>2_000_000)throw Error('选区内保护区重叠过多，请分段操作')
     flags.fill(PROTECTED,offset(b,left,y,z),offset(b,right,y,z)+1)
    }
  }
  if(world){
   const coords:[number,number][]=[]
   for(let cz=b.minZ>>4;cz<=b.maxZ>>4;cz++)for(let cx=b.minX>>4;cx<=b.maxX>>4;cx++)coords.push([cx,cz])
   for(let i=0;i<coords.length;i+=8){
    check()
    const group=coords.slice(i,i+8),chunks=await vp.readChunks(group,true)
    check()
    for(const [j,[cx,cz]] of group.entries()){
     const c=chunks[j]
     if(!c||'error' in c||c.cx!==cx||c.cz!==cz||c.partial||!c.sections)
      throw Error('区块 '+cx+', '+cz+' 未完整生成或无法读取，操作已停止')
     vp.restore(c)
     for(const {x,y,z} of c.blockEntities)if(within(b,x,y,z))flags[offset(b,x,y,z)]|=ENTITY
     const left=Math.max(b.minX,cx*16),right=Math.min(b.maxX,cx*16+15)
     const remap=new Map<number,number>()
     for(const section of c.sections){
      const bottom=section.y*16
      for(let y=Math.max(b.minY,bottom);y<=Math.min(b.maxY,bottom+15);y++)
       for(let z=Math.max(b.minZ,cz*16);z<=Math.min(b.maxZ,cz*16+15);z++){
        let dest=offset(b,left,y,z),src=(y&15)*256+(z&15)*16+(left&15)
        for(let x=left;x<=right;x++){
         const raw=section.blocks[src++]
         let n=remap.get(raw)
         if(n===undefined){
          const state=c.palette[raw]
          if(!state)throw Error('区块调色板损坏，停止选区操作')
          n=intern(state);remap.set(raw,n)
         }
         cells[dest++]=n
        }
       }
     }
    }
    await yieldIfBusy()
   }
  }else{
   for(let y=b.minY;y<=b.maxY;y++){
    const i=(y-b.minY)*w*d
    cells.fill(intern(groundBlock(project.ground,y)),i,i+w*d)
   }
  }
  // The draft applies in render order. Protection masks the draft, not the original.
  const seen=new Map<string,number>()
  let emitted=0
  for(let z=b.minZ;z<=b.maxZ;z+=32)for(let x=b.minX;x<=b.maxX;x+=32){
   const clip={...b,minX:x,minZ:z,maxX:Math.min(x+31,b.maxX),maxZ:Math.min(z+31,b.maxZ)}
   const items=vp.index.query(clip)
   if(!items.length)continue
   charge(items,clip)
   const linked=new Set(items.filter(o=>o.kind==='building'&&o.assembly||o.kind==='prefab'&&o.binding).map(o=>o.id))
   let member=false
   const emit:Emit=(x,y,z,s)=>{
    if(++emitted>6_000_000)throw Error('选区内设计过密，请分段处理')
    const index=offset(b,x,y,z)
    if(flags[index]&PROTECTED)return
    // Warn only if a changed cell's final writer belongs to an assembly.
    if(member)flags[index]|=LINKED
    else flags[index]&=~LINKED
    let code=seen.get(s)
    if(code===undefined){code=intern(resolve(s));seen.set(s,code)}
    cells[index]=code
   }
   if(linked.size)emit.source=id=>{member=linked.has(id)}
   design(items,emit,clip)
   await yieldIfBusy()
  }
  for(let i=0;i<volume;i++)if(entities.has(cells[i]))flags[i]|=ENTITY
 }
 function failAt(g:Grid,i:number,why:string):never{
  const {x,y,z}=position(g.box,i)
  throw Error(why+'（'+[x,y,z].join(', ')+'）')
 }
 function guard(g:Grid,i:number){
  if(g.flags[i]&PROTECTED)failAt(g,i,'目标或移动源与保护区相交')
  if(g.flags[i]&ENTITY)failAt(g,i,'含容器或方块实体，无法安全保留附加数据')
 }
 if(action==='paste'){
  const t=req.template!
  validateTemplate(t)
  if(t.width!==w||t.height!==h||t.depth!==d||t.blocks.length!==volume*2)throw Error('选区快照不完整')
  const ids=t.palette.map(intern)
  for(let i=0;i<volume;i++)source.cells[i]=ids[t.blocks[2*i+1]]
 }else await scan(source)
 const counts=new Map<number,number>(),unknown=new Set<string>()
 function noteMissing(n:number){
  const id=missing.get(n)
  if(id)unknown.add(id)
 }
 for(let i=0;i<volume;i++){
  const code=source.cells[i],flags=source.flags[i]
  if(flags&PROTECTED)summary.protected++
  if(flags&ENTITY)summary.blockEntities++
  if(!isAir(palette[code]))summary.nonAir++
  if(missing.has(code)){summary.unregistered++;noteMissing(code)}
  counts.set(code,(counts.get(code)??0)+1)
 }
 summary.materials=[...counts].sort((a,b)=>b[1]-a[1]).slice(0,16).map(([n,count])=>({state:palette[n],count}))
 function finish(items:Item[],template?:Template){
  check()
  summary.missingIds=[...unknown].slice(0,16)
  if(unknown.size)summary.warnings.push(unknown.size+' 种方块未在当前注册目录中找到。保留原始状态，施工前请核对模组与 Forge 目录。')
  if(summary.blockEntities)summary.warnings.push('选区含 '+summary.blockEntities+' 格方块实体。容器、机器等附加数据不参与复制。')
  return {items,summary,template}
 }
 if(action==='inspect')return finish([])
 if(transfer||action==='clipboard'){
  const k=source.flags.findIndex(mask=>!!(mask&ENTITY))
  if(k!==-1)failAt(source,k,'选区含方块实体，复制或移动会丢失附加数据')
 }
 if(action==='clipboard'){
  const template:Template={name:labels.clipboard,width:w,height:h,depth:d,palette,blocks:[],warnings:[]}
  for(let i=0;i<volume;i++)template.blocks.push(i,source.cells[i])
  validateTemplate(template)
  return finish([],template)
 }
 const dest=transfer?grid(destination):source
 if(transfer)await scan(dest)
 check()
 const moving=action==='move'
 const box=moving?{
  minX:Math.min(area.minX,destination.minX),maxX:Math.max(area.maxX,destination.maxX),
  minY:Math.min(area.minY,destination.minY),maxY:Math.max(area.maxY,destination.maxY),
  minZ:Math.min(area.minZ,destination.minZ),maxZ:Math.max(area.maxZ,destination.maxZ)
 }:destination
 const [width,height,depth]=dims(box)
 // Keep removal and placement together in undo, hide and single-object export.
 if(moving&&(width>65535||depth>65535||width*height*depth>4194304))
  throw Error('移动的起点与终点跨度超出单个投影上限。可先远程复制，核对后再清空原选区。')
 const result=new Uint32Array(templateVolume(width,height,depth))
 const match=req.match===undefined?undefined:canonicalState(req.match)
 const exact=match?.includes('[')
 const matches=match?palette.map(s=>exact?s===match:s.split('[')[0]===match):undefined
 const fill=needState?intern(resolve(req.state!)):air
 if(entities.has(fill))throw Error('不支持在选区中创建需要附加数据的方块实体')
 const empty=palette.map(isAir)
 const place=(i:number)=>req.includeAir||!empty[source.cells[i]]
 let linkedChanges=0
 function write(g:Grid,i:number,next:number){
  const prev=g.cells[i]
  if(prev===next||empty[prev]&&empty[next])return
  guard(g,i)
  if(g.flags[i]&LINKED)linkedChanges++
  if(palette[next]==='minecraft:structure_void')failAt(g,i,'结构空位在投影中会被跳过，请改用其他方块')
  if(++summary.changed>LIMIT)throw Error('单次修改超过 50 万格，请分段操作')
  if(empty[next])summary.cleared++
  else if(!empty[prev])summary.overwritten++
  noteMissing(prev);noteMissing(next)
  const {x,y,z}=position(g.box,i)
  result[offset(box,x,y,z)]=next+1
 }
 for(let i=0;i<volume;i++){
  if(!(i%16384))await yieldIfBusy()
  const code=source.cells[i]
  if(!transfer){
   if(!matches||matches[code])write(source,i,fill)
   continue
  }
  if(moving&&!empty[code]){
   guard(source,i)
   const {x,y,z}=position(area,i)
   // When boxes overlap the final destination wins, even if it is unchanged.
   if(!within(destination,x,y,z)||!place(offset(destination,x,y,z)))write(source,i,air)
  }
  if(place(i))write(dest,i,code)
 }
 if(!summary.changed)throw Error('没有需要更改的方块，请检查选区、目标或匹配条件')
 if(linkedChanges)summary.warnings.push('手工投影将覆盖联动建筑的 '+linkedChanges+' 格。调整楼层或移动整组后，手工修改仍留在原位置。')
 const template:Template={name:labels[action],width,height,depth,blocks:[],palette:[],warnings:[]}
 const remap=new Map<number,number>()
 for(let i=0;i<result.length;i++){
  const code=result[i]-1
  if(code<0)continue
  let slot=remap.get(code)
  if(slot===undefined){
   slot=template.palette.length
   remap.set(code,slot)
   template.palette.push(palette[code])
  }
  template.blocks.push(i,slot)
 }
 // The move's entire source and destination fit exactly in this prefab's bounds.
 // Explicit false distinguishes a copy with air from an unmarked legacy move.
 const item=valid({...makePrefab(uid(),box.minX,box.minY,box.minZ,template,{includeAir:true}),manual:true,selectionMove:moving})
 return finish([item])
}
