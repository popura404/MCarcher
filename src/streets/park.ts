import {buildingEntries,buildingRegions,generate,type DetailBox,type Emit,type Road} from '../../engine/index.ts'
import {isAir} from '../../engine/states.ts'
import {roadBudget} from '../agent-sample'
import {districtRoadAccess} from '../district-sample'
import {bounds,design,hit,touches,type Bounds,type Item,type Project} from '../model'
import {compileBoxes} from '../structure'
import {materialResolver} from '../terrain/properties'
import {variation} from '../urban/lot-appearance'
import {landscapeItem,slotKey} from './plant'
import {canopyBudget} from './canopy'
import {facing} from './slots'
import {windowGap,windowRays} from './windows'
import type {LandscapeSpec,PlantResult} from './types'

const token=(s:LandscapeSpec)=>Math.floor(variation(1997,'park-1/'+s.key)*4294967296).toString(36)
const ALL=(1<<17)-1,ROOT=1<<17
const emptyBudget=()=>({cells:0,writes:0,volume:0})
type Site=ReturnType<typeof survey>

// The sidewalk may lie just outside the editable area. Read a full strip
// there, but never include it in a park object, even with identical paving.
function survey(p:Project,s:LandscapeSpec,a:Bounds,pathId?:string,signal?:AbortSignal){
 signal?.throwIfAborted()
 const y=p.ground,k=s.clearWidth,W=a.maxX-a.minX+1,D=a.maxZ-a.minZ+1
 if(p.world||y<Math.max(-63,a.minY)||y>Math.min(317,a.maxY))throw Error('公园需要与未关联存档的平地同高，并保留两格净空')
 if(k<2||k>4||!Number.isInteger(k)||Math.min(W,D)<k+2||Math.max(W,D)>1024||W*D>393216)
  throw Error('公园选区需容纳园路和活动面，每边最多 1024 格，面积最多 393216 格')
 const target=p.objects.find(o=>o.id===s.targetId)
 if(!target||target.hidden||target.kind!=='road'||target.network||!target.sidewalk||target.points.some(q=>q.y!==y))
  throw Error('公园入口需要一条可见、同高且带人行道的普通道路')
 const x0=a.minX-k,z0=a.minZ-k,w=W+2*k,d=D+2*k,n=w*d
 const clip={minX:x0,minZ:z0,maxX:a.maxX+k,maxZ:a.maxZ+k,minY:y-1,maxY:y+16}
 const index=(x:number,z:number)=>(z-z0)*w+x-x0,X=(i:number)=>x0+i%w,Z=(i:number)=>z0+Math.floor(i/w)
 const occupied=new Uint32Array(n),path=new Uint8Array(n),walk=new Uint8Array(n),road=new Uint8Array(n)
 const roads=new Map<string,Road>(),resolve=materialResolver(p.catalog?.blocks)
 let work=0
 function charge(cost:number){
  if((work>>12)!==((work+cost)>>12))signal?.throwIfAborted()
  if((work+=cost)>8_000_000)throw Error('公园地表采样超出预算，请缩小范围')
 }
 function exclude(b:Bounds){
  if(!touches(b,clip))return
  const x=Math.max(b.minX,x0),u=Math.min(b.maxX,clip.maxX)
  for(let z=Math.max(b.minZ,z0);z<=Math.min(b.maxZ,clip.maxZ);z++){
   charge(u-x+1)
   occupied.fill(ALL,index(x,z),index(u,z)+1)
  }
 }
 p.zones.forEach(exclude)
 for(const r of p.cityPlans??[])r.spec.noBuild.forEach(exclude)
 for(const r of p.estates??[]){
  exclude({...clip,...r.spec.estate.boundary})
  r.spec.noBuild.forEach(exclude)
 }
 for(const r of p.landscapes??[])if(r.spec.kind==='park'&&r.spec.key!==s.key)exclude(r.area)
 const nearby:Item[]=[]
 for(const o of p.objects){
  const b=bounds(o)
  if(o.kind==='road'&&!o.hidden)roads.set(o.id,o)
  if(o.id===pathId&&(o.kind!=='prefab'||o.hidden||b.minY!==y||b.maxY!==y||
   !hit(a,b.minX,b.minZ)||!hit(a,b.maxX,b.maxZ)))throw Error('保留园路已隐藏、移出范围或不再与地面同高')
  if(o.kind==='building'){
   const gap=windowGap(s)
   if(s.windowSight)windowRays(o,{...clip,minY:y},charge,(x,h,z)=>{occupied[index(x,z)]|=1<<(h-y)})
   for(const q of buildingRegions(o,true))exclude({...q,minX:q.minX-gap,maxX:q.maxX+gap,minZ:q.minZ-gap,maxZ:q.maxZ+gap})
   for(const entry of buildingEntries(o))for(const l of entry.lanes){
    exclude({...clip,minX:l.x+Math.min(l.dx*12,0)-1,maxX:l.x+Math.max(l.dx*12,0)+1,
     minZ:l.z+Math.min(l.dz*12,0)-1,maxZ:l.z+Math.max(l.dz*12,0)+1})
   }
  }else if(touches(b,clip)){
   if(o.hidden||o.kind==='terrain'){exclude(b);continue}
   if(o.kind==='prefab')charge(o.template.blocks.length/2)
   nearby.push(o)
  }
 }
 roadBudget(8_000_000)(nearby,clip)
 let owner=''
 const emit:Emit=(x,h,z,state)=>{
  charge(1)
  const i=index(x,z)
  if(h<y){if(!resolve(state).support)occupied[i]=ALL;return}
  if(owner===pathId){
   if(!resolve(state).support)throw Error('活动面或园路存在不能承重的方块')
   path[i]=1
   return
  }
  if(h===y&&owner!==target.id)walk[i]=0
  if(h===y&&owner===target.id&&!resolve(state).support)occupied[i]=ALL
  if(h===y&&state==='minecraft:rooted_dirt')occupied[i]|=ROOT
  if(h>y&&owner===target.id&&isAir(state))return
  occupied[i]|=1<<(h-y)
 }
 emit.source=id=>{owner=id}
 emit.roadSurface=q=>{
  if(q.y===y)road[index(q.x,q.z)]=1
  if(q.y===y&&q.roadId===target.id&&districtRoadAccess(q,roads)==='target')walk[index(q.x,q.z)]=1
 }
 design(nearby,emit,clip)
 const free=new Uint8Array(n)
 for(let i=0;i<n;i++){
  if(occupied[i]&6)walk[i]=0
  if(road[i])occupied[i]=ALL
  if(path[i]&&occupied[i]&7)throw Error('园路被占用或覆盖 ('+X(i)+', '+Z(i)+')')
  free[i]=+(hit(a,X(i),Z(i))&&!(occupied[i]&7))
 }
 return {a,y,k,w,d,n,index,X,Z,occupied,path,walk,free,signal}
}

function paving(g:Site,id:string,lawn=false){
 const {path,a,y,index,occupied}=g,rows:DetailBox[]=[]
 const materials=['','smooth_stone','stone_bricks','polished_andesite','polished_diorite']
 function state(x:number,z:number){
  const i=index(x,z)
  if(!lawn)return materials[path[i]]
  if(!g.free[i]||occupied[i]&7)return ''
  // Curved lawns on either side of the plaza. Leave the underlying flat
  // grass intact between beds rather than repainting the entire parcel.
  const u=(x-a.minX+.5)/(a.maxX-a.minX+1),v=(z-a.minZ+.5)/(a.maxZ-a.minZ+1)
  const r=Math.hypot((Math.abs(u-.5)-.22)*7,(v-(u<.5?.43:.57))*3.8)
  return r<=.8?'grass_block[snowy=false]':r<=1?'moss_block':''
 }
 for(let z=a.minZ;z<=a.maxZ;z++)for(let x=a.minX;x<=a.maxX;){
  const start=x,block=state(x++,z)
  while(x<=a.maxX&&state(x,z)===block)x++
  if(block)rows.push([start,0,z,x-1,0,z,'minecraft:'+block])
 }
 if(rows.length)return compileBoxes(id,{x:0,y,z:0},lawn?'草坪与苔草带':'园路与活动广场',rows,emptyBudget())
}

// Distance to the nearest path edge also supplies the orientations of
// benches. Use actual retained paving when replanting only part of a park.
function margins(g:Site){
 const {n,w,path}=g,dist=new Int32Array(n).fill(-1),queue=new Int32Array(n)
 let tail=0
 for(let i=0;i<n;i++)if(path[i]){
  queue[tail++]=i
  dist[i]=0
 }
 for(let j=0;j<tail;j++){
  const i=queue[j]
  for(const q of [i-w,i+w,i-1,i+1])if(dist[q]===-1&&Math.abs(g.X(i)-g.X(q))<=1){
   queue[tail++]=q
   dist[q]=dist[i]+1
  }
 }
 return dist
}

export function plantPark(p:Project,s:LandscapeSpec,a:Bounds,keep:Map<string,Item>,signal?:AbortSignal,edit=a):PlantResult{
 const tag=token(s),pathKey='path-park-'+tag,lawnKey='path-lawn-'+tag
 const old=keep.get(pathKey),g=survey(p,s,a,old?.id,signal)
 route(g,!!old)
 const {occupied,index,X,Z,path,y,w}=g,dist=margins(g)
 const out:PlantResult={items:[],trees:0,shrubs:0,furniture:0,target:0,skipped:[]}
 const budget=canopyBudget(out,edit,s.coveragePercent,keep,()=>true,signal)
 const held=new Set([...keep.keys()].map(slotKey)),limit=Math.min(256,512-keep.size)
 if(!old){
  if(limit<=0)throw Error('公园物件数量已达上限，无法增设园路')
  out.items.push(paving(g,pathKey)!)
 }
 const available=()=>out.items.length<limit-Number(!held.has(lawnKey))
 for(let i=0;i<path.length;i++)if(path[i])occupied[i]|=s.allowCanopyOverWalk===false?ALL:31
 function place(o:Item){
  const b=bounds(o)
  if(o.kind!=='prefab'||!hit(edit,b.minX,b.minZ)||!hit(edit,b.maxX,b.maxZ)||
   b.minY<edit.minY||b.maxY>Math.min(edit.maxY,319))return false
  let valid=true
  generate([o],(x,h,z)=>{if(occupied[index(x,z)]&1<<(h-y))valid=false})
  if(!valid||o.id.startsWith('tree-')&&budget&&!budget(o))return false
  generate([o],(x,h,z)=>{occupied[index(x,z)]|=1<<(h-y)})
  out.items.push(o)
  return true
 }
 function furniture(){
  const edges:{i:number,turn:number}[]=[]
  for(let i=0;i<path.length;i++)if(dist[i]===1&&hit(a,X(i),Z(i))){
   const turn=facing.findIndex(([dx,dz])=>path[i+dx+dz*w])
   if(turn>=0)edges.push({i,turn})
  }
  const sequence=['seat','lamp','box','bin','seat','lamp'] as const
  const count=Math.min(36,Math.max(4,Math.floor(edges.length/12)))
  const used=[...keep].filter(([k])=>/^(seat|lamp|box|bin)-/.test(k)).map(([,o])=>{
   const b=bounds(o)
   return [(b.minX+b.maxX)/2,(b.minZ+b.maxZ)/2]
  })
  for(let j=0;j<count;j++){
   signal?.throwIfAborted()
   const role=sequence[j%sequence.length],key=role+'-park-'+tag+'-'+j
   if(held.has(key))continue
   let done=false
   // Spread successive pieces around the path. A full bench needs five
   // consecutive standing places, including both ends of the seat.
   for(let t=0;t<edges.length&&available();t++){
    const {i,turn}=edges[(Math.floor(variation(s.seed,key)*edges.length)+t)%edges.length]
    if(occupied[i]&7)continue
    const [dx,dz]=facing[turn],x=X(i),z=Z(i)
    if(used.some(([u,v])=>(x-u)**2+(z-v)**2<16))continue
    if(role==='seat'&&![-2,-1,1,2].every(step=>path[i+dx+dz*w+step*(dz-dx*w)]))continue
    const item=role==='bin'?compileBoxes(key,{x,y,z},'分类垃圾桶',[
     [0,0,0,0,0,0,'minecraft:polished_andesite'],[0,1,0,0,1,0,'minecraft:green_terracotta'],
     [0,2,0,0,2,0,'minecraft:smooth_stone_slab']],emptyBudget()):landscapeItem(s,key,role,s.seed,turn*90,0,x,y,z)
    if(!place(item))continue
    used.push([x,z]);out.furniture++;done=true
    break
   }
   if(!done&&edges.length){
    const {i}=edges[Math.floor(variation(s.seed,key)*edges.length)]
    out.skipped.push({key,x:X(i),z:Z(i),reason:available()?'设施缺少可用路缘或落脚空间':'公园物件数达到上限'})
   }
  }
 }
 if(s.furniture)furniture()
 const step=s.spacing,starts:number[]=[]
 // Keep a pair of edge planting strips even on a pocket site with room
 // for only one pitch. Its centre is already occupied by the plaza.
 function strip(lo:number,hi:number){
  const n=Math.max(hi-lo>=9?2:1,1+Math.floor((hi-lo-4)/step))
  const pitch=Math.min(step,hi-lo-4)
  const first=Math.floor((lo+hi-pitch*(n-1))/2)
  return Array.from({length:n},(_,j)=>first+j*pitch)
 }
 const xs=strip(a.minX,a.maxX)
 for(const z of strip(a.minZ,a.maxZ))for(const x of xs)starts.push(index(x,z))
 starts.sort((i,j)=>variation(s.seed,'order'+i)-variation(s.seed,'order'+j))
 const offsets=[[0,0],[-1,0],[1,0],[0,-1],[0,1],[-2,0],[2,0],[0,-2],[0,2]]
 for(const i of starts){
  signal?.throwIfAborted()
  const x=X(i),z=Z(i),part='-park-'+tag+'-'+(x-a.minX)+'-'+(z-a.minZ),key='tree'+part
  if(held.has(key)||variation(s.seed,'select/'+key)>=s.density/100)continue
  const seed=Math.floor(variation(s.seed,'shape/'+key)*4294967296)
  const candidates=offsets.map(([dx,dz])=>index(x+dx,z+dz)).filter(q=>
   hit(edit,X(q),Z(q))&&dist[q]>=s.setback&&!(occupied[q]&7))
  if(!candidates.length)continue
  out.target++
  function plant(){
   if(!available())return
   for(let level=0;level<=2;level++){
    const proto=landscapeItem(s,key,'tree',seed,(seed%4)*90,level,0,y,0)
    for(const q of candidates){
     const u=X(q),v=Z(q),gap=step-2
     let close=false
     for(let j=Math.max(a.minZ,v-gap);j<=Math.min(a.maxZ,v+gap)&&!close;j++)
      for(let h=Math.max(a.minX,u-gap);h<=Math.min(a.maxX,u+gap);h++)
       if((h-u)**2+(j-v)**2<gap*gap&&occupied[index(h,j)]&ROOT){close=true;break}
     if(close||!place({...proto,x:proto.x+u,z:proto.z+v}))continue
     if(level===2){out.shrubs++;return false}
     occupied[q]|=ROOT
     out.trees++
     return true
    }
   }
  }
  const success=plant()
  if(!success)out.skipped.push({key,x,z,reason:success===false?'树冠受限，改种灌木':
   available()?'邻树、既有设施或边界限制':'公园物件数达到上限'})
 }
 // Three low azaleas, one flowering, make a small understory group.
 for(const i of starts){
  if(!available()||!s.density)break
  const x=X(i),z=Z(i),key='bush-bed-'+tag+'-'+(x-a.minX)+'-'+(z-a.minZ)
  if(held.has(slotKey(key))||variation(s.seed,key)>=s.density/200)continue
  for(const [dx,dz] of facing){
   const u=x+3*dx,v=z+3*dz
   if(!hit(a,u,v)||dist[index(u,v)]<s.setback)continue
   if(place(compileBoxes(key,{x:u,y,z:v},'花荫灌丛',[
    [-1,0,0,1,0,0,'minecraft:moss_block'],[-1,1,0,1,1,0,'minecraft:azalea_leaves[persistent=true]'],
    [0,1,0,0,1,0,'minecraft:flowering_azalea_leaves[persistent=true]']],emptyBudget()))){
    out.shrubs++
    break
   }
  }
 }
 if(!held.has(lawnKey)&&out.items.length<limit){
  const lawn=paving(g,lawnKey,true)
  if(lawn)out.items.push(lawn)
 }
 return out
}

export function auditPark(p:Project,s:LandscapeSpec,a:Bounds,signal?:AbortSignal):void{
 signal?.throwIfAborted()
 const r=p.landscapes?.find(r=>r.spec.kind==='park'&&r.spec.key===s.key)
 const link=r?.links.find(l=>l.key==='path-park-'+token(s))
 if(!r||!link||r.spec.targetId!==s.targetId||Object.keys(a).some(k=>Reflect.get(a,k)!==Reflect.get(r.area,k)))
  throw Error('公园范围、园路或公共入口归属不完整')
 route(survey(p,s,a,link.id,signal),true)
}

// A node is the top left of an entire k×k footprint. Four-neighbour
// transitions sweep the full width at a bend and across diagonal curbs.
function route(g:Site,existing:boolean){
 const {a,k,w,d,n,walk,path,free,X,Z,signal}=g
 const fits=new Uint8Array(n),land=new Uint8Array(n),parent=new Int32Array(n).fill(-1)
 const queue=new Int32Array(n)
 let tail=0
 for(let z=d-1;z>=0;z--)for(let x=w-1;x>=0;x--){
  const i=z*w+x
  const soil=existing?path[i]:free[i]
  if(!walk[i]&&!soil)continue
  const size=(b:Uint8Array)=>x===w-1||z===d-1?1:Math.min(255,1+Math.min(b[i+1],b[i+w],b[i+w+1]))
  fits[i]=size(fits)
  if(soil)land[i]=size(land)
  if(walk[i]&&fits[i]>=k){
   let start=true
   for(let j=0;j<k;j++)for(let u=0;u<k;u++)if(!walk[i+j*w+u])start=false
   if(start){queue[tail++]=i;parent[i]=i}
  }
 }
 let best=-1,score=Infinity
 const plaza=Math.min(k+8,Math.max(5,k+2,Math.floor(Math.min(w,d)/5)))
 const covered=new Uint8Array(n)
 function sweep(i:number){
  for(let j=0;j<k;j++)for(let u=0;u<k;u++){
   const q=i+j*w+u
   if(!walk[q])covered[q]=1
  }
 }
 for(let head=0;head<tail;head++){
  if(!(head%4096))signal?.throwIfAborted()
  const i=queue[head]
  if(existing)sweep(i)
  if(land[i]>=k+2){
   const size=Math.min(plaza,land[i])
   const value=Math.hypot(2*X(i)+size-1-a.minX-a.maxX,2*Z(i)+size-1-a.minZ-a.maxZ)+3*(plaza-size)
   if(value<score){score=value;best=i}
  }
  for(const j of [i-1,i+1,i-w,i+w])if(parent[j]===-1&&fits[j]>=k){
   parent[j]=i
   queue[tail++]=j
  }
 }
 if(best<0)throw Error('无法以 '+k+' 格连续净宽将活动面接至指定公共人行道，请靠近路缘、避开障碍或扩大选区')
 if(existing){
  if(path.some((v,i)=>v&&!covered[i]))throw Error('园路有断点或不足 '+k+' 格宽，无法从公共入口到达全部铺装')
  return
 }
 const size=Math.min(plaza,land[best]),mid=best+Math.floor((size-k)/2)*(w+1)
 for(let i=mid;parent[i]!==i;i=parent[i])sweep(i)
 // A chamfered promenade reaches the plaza along its central axis. Omit
 // the loop on a pocket site or if any section would cross a reservation.
 const rx=Math.floor((a.maxX-a.minX+1)*.32),rz=Math.floor((a.maxZ-a.minZ+1)*.32)
 const cut=Math.floor(Math.min(rx,rz)*.48)
 if(Math.min(rx,rz)>=size+2){
  const loop:number[]=[]
  let x=0,z=0
  for(const [u,v] of [[0,-rz],[rx-cut,-rz],[rx,-rz+cut],[rx,rz-cut],[rx-cut,rz],
   [-rx+cut,rz],[-rx,rz-cut],[-rx,-rz+cut],[-rx+cut,-rz],[0,-rz]]){
   while(x!==u||z!==v){
    if(x!==u){x+=Math.sign(u-x);loop.push(mid+x+z*w)}
    if(z!==v){z+=Math.sign(v-z);loop.push(mid+x+z*w)}
   }
  }
  if(X(mid)-rx>=a.minX&&X(mid)+rx+k-1<=a.maxX&&loop.every(i=>land[i]>=k))loop.forEach(sweep)
 }
 path.set(covered)
 for(let z=0;z<size;z++)for(let x=0;x<size;x++){
  const edge=Math.min(z,x,size-1-z,size-1-x)
  path[best+z*w+x]=edge===0?2:edge===1?3:4
 }
}
