import {generate,type DetailBox,type Emit} from '../../engine/index.ts'
import {isAir} from '../../engine/states.ts'
import {roadBudget} from '../agent-sample'
import {groundBlock} from '../eyedropper'
import {bounds,design,hit,touches,type Bounds,type Project} from '../model'
import {compileBoxes} from '../structure'
import {materialResolver} from '../terrain/properties'
import {tiles} from '../terrain/store'
import {raster} from '../terrain/tool-geometry'
import type {PlanIssue} from '../urban/types'
import type {LandscapeRecord} from './types'

export const promenadePrefix='path-waterfront-'
export const hydraulicWorks=new Set(['river','lake','coast','shore'])
type Charge=(n:number)=>void
type Level=(x:number,z:number)=>number|undefined

// A node is a clear k by k square. Moving it one cardinal step at a
// time preserves the full cross-section, including at inside corners.
function route(area:Bounds,k:number,level:Level,charge:Charge,complete=false){
 const {width:w,size:n,point}=raster(area)
 const fit=new Uint8Array(n),floor=new Int16Array(n)
 for(let i=n-1;i>=0;i--){
  charge(1)
  const {x,z}=point(i),y=level(x,z)
  if(y===undefined||y<Math.max(-63,area.minY)||y>Math.min(317,area.maxY))continue
  floor[i]=y
  fit[i]=1
  if(x<area.maxX&&z<area.maxZ&&floor[i+1]===y&&floor[i+w]===y&&floor[i+w+1]===y)
   fit[i]=Math.min(k,1+Math.min(fit[i+1],fit[i+w],fit[i+w+1]))
 }
 const seen=new Uint8Array(n),queue=new Int32Array(n),parent=new Int32Array(n),steps=new Int32Array(n)
 // Sweep each connected component twice. Disconnected banks, islands and
 // different levels must never be spliced together by a straight chord.
 function far(start:number,pass:number){
  let head=0,tail=0
  queue[tail++]=start
  seen[start]=pass
  parent[start]=-1
  steps[start]=0
  while(head<tail){
   const i=queue[head++]
   charge(1)
   // k >= 2 guarantees the last column is never an anchor.
   for(const j of [i-w,i-1,i+1,i+w]){
    if(fit[j]!==k||seen[j]===pass||floor[j]!==floor[i])continue
    queue[tail++]=j
    seen[j]=pass
    parent[j]=i
    steps[j]=steps[i]+1
   }
  }
  return queue[tail-1]
 }
 let end=-1
 for(let i=0;i<n;i++)if(!seen[i]&&fit[i]===k){
  if(complete&&end>=0)return
  const j=far(far(i,1),2)
  if(end<0||steps[j]>steps[end])end=j
 }
 if(end<0||steps[end]<Math.max(4,2*k))return
 const path=new Uint8Array(n)
 function mark(i:number){
  charge(k*k)
  for(let j=i;j<i+k*w;j+=w)path.fill(1,j,j+k)
 }
 if(complete){
  for(let i=0;i<n;i++)if(seen[i])mark(i)
  if(fit.some((v,i)=>v&&!path[i]))return
 }else for(let i=end;i>=0;i=parent[i])mark(i)
 return {path,y:floor[end]}
}

export function makePromenade(id:string,area:Bounds,k:number,level:Level,charge:Charge){
 const walk=route(area,k,level,charge)
 if(!walk)throw Error('岸线工程外没有足够的等高干地新建净宽 '+k+' 格的连续滨水步道，请调整选区或退让距离')
 const {path,y}=walk,{point,width}=raster(area),rows:DetailBox[]=[]
 for(let i=0;i<path.length;i++)if(path[i]){
  const {x,z}=point(i)
  let end=i
  while((end+1)%width&&path[end+1])end++
  rows.push([x,0,z,x+end-i,0,z,'minecraft:smooth_stone'])
  i=end
 }
 return compileBoxes(id,{x:0,y,z:0},'滨水步道',rows,{cells:0,volume:0,writes:0})
}

// Inspect actual writes, including air above the paving and later writes
// of the same material. A saved drawing alone cannot prove a walk is open.
export function auditPromenade(p:Project,r:LandscapeRecord,charge:Charge):PlanIssue|undefined{
 const paths=r.links.filter(l=>l.key.startsWith(promenadePrefix)),id=paths[0]?.id
 const fail=(reason:string,point?:PlanIssue['point']):PlanIssue=>({id,point,level:'error',code:'WATERFRONT_PATH',
  message:r.spec.key+' 滨水步道'+reason+(point?' ('+[point.x,point.y,point.z].join(', ')+')':'')})
 const o=p.objects.find(v=>v.id===id)
 if(paths.length!==1||o?.kind!=='prefab'||o.hidden||o.binding)return fail('缺失、隐藏或归属不符')
 const source=p.objects.find(v=>v.id===r.spec.targetId)
 if(source?.kind!=='terrain'||!source.nature||source.hidden||!hydraulicWorks.has(source.nature.operation)||
  source.nature.parameters.fillWater===false)return fail('失去原岸线图层')
 const b=bounds(o),y=b.minY,{area}=r
 if(b.maxY!==y||y<Math.max(-63,area.minY)||y>Math.min(317,area.maxY)||
  b.minX<area.minX||b.maxX>area.maxX||b.minZ<area.minZ||b.maxZ>area.maxZ)return fail('超出选区或不再等高')
 const clip={...b,minY:y-1,maxY:y+2},{index,size,point}=raster(b)
 const mask=new Uint8Array(size),flags=new Uint8Array(size)
 const material=materialResolver(p.catalog?.blocks)
 const solid=(state:string)=>{
  const m=material(state)
  return m.support&&!m.blockEntity&&!m.fluid
 }
 if(solid(groundBlock(p.ground,y-1)))flags.fill(1)
 generate([o],(x,_,z,state)=>{if(!isAir(state))mask[index(x,z)]=1})
 // A moved walk can be solid and continuous but overwrite a dry bank
 // or cover an existing towpath. Respect the whole authored column.
 for(const v of p.objects){
  if(v.kind!=='terrain'||!v.nature||!hydraulicWorks.has(v.nature.operation))continue
  for(const t of tiles(v.nature,b)){
   charge(256)
   for(let i=0;i<256;i++){
    if(t.columns[i]===t.columns[i+1])continue
    const x=16*t.cx+(i&15),z=16*t.cz+(i>>4)
    if(hit(b,x,z)&&mask[index(x,z)])return fail('与水面或既有岸线工程重叠',{x,y,z})
   }
  }
 }
 const near=p.objects.filter(v=>!v.hidden&&touches(bounds(v),clip))
 for(const v of near)if(v.kind==='prefab')charge(v.template.blocks.length/2)
 try{roadBudget(8_000_000)(near,clip)}catch{return fail('复核超出预算，请缩小范围')}
 let owner=''
 const emit:Emit=(x,h,z,state)=>{
  charge(1)
  const i=index(x,z)
  if(!mask[i])return
  const bit=1<<(h-y+1)
  const ok=h<y?solid(state):h===y?owner===id&&solid(state):!isAir(state)
  if(ok)flags[i]|=bit
  else flags[i]&=~bit
 }
 emit.source=key=>{owner=key}
 design(near,emit,clip)
 for(let i=0;i<size;i++)if(mask[i]&&flags[i]!==3){
  const reason=!(flags[i]&1)?'底部缺少支撑':!(flags[i]&2)?'铺面被覆盖或不可通行':'两格净空受阻'
  return fail(reason,{...point(i),y:y+(!(flags[i]&1)?-1:!(flags[i]&2)?0:flags[i]&4?1:2)})
 }
 if(!route(b,r.spec.clearWidth,(x,z)=>mask[index(x,z)]?y:undefined,charge,true))
  return fail('未形成净宽 '+r.spec.clearWidth+' 格的连续步行带')
}
