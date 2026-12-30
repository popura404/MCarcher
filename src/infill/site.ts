import {generate,type Emit} from '../../engine/index.ts'
import {isAir} from '../../engine/states.ts'
import {roadBudget} from '../agent-sample'
import {districtRoadAccess} from '../district-sample'
import {bounds,hit,touches,type Bounds,type Project,type Road} from '../model'
import {materialResolver} from '../terrain/properties'
import {supportLayers} from '../urban/roads-site'
import type {DistrictSpec,Survey} from '../urban/types'
import type {FillParcel} from './types'

type Face='north'|'south'|'east'|'west'
export interface Plot {
 road:Road
 bounds:Bounds
 front:Face
 width:number
 depth:number
 // Across the street from left to right on the map, then away from the
 // target sidewalk. Row 0 belongs to the public road, never to a plot.
 at(u:number,v:number):{x:number,z:number}
 open(offset:number):boolean
}

export function plots(p:Project,s:DistrictSpec,survey:Survey,selected:Road[],signal?:AbortSignal){
 const {area:a}=s,y=p.ground
 const clip={minX:a.minX-2,maxX:a.maxX+2,minZ:a.minZ-2,maxZ:a.maxZ+2,minY:-64,maxY:319}
 const w=clip.maxX-clip.minX+1,n=w*(clip.maxZ-clip.minZ+1)
 const index=(x:number,z:number)=>(z-clip.minZ)*w+x-clip.minX
 const taken=new Uint8Array(n),street=new Int8Array(n),blocked=new Uint8Array(n)
 const numbers=new Map(selected.map((r,i)=>[r.id,i+1]))
 let work=0
 function charge(cost:number){
  if((work>>13)!==((work+cost)>>13))signal?.throwIfAborted()
  if((work+=cost)>12_000_000)throw Error('自动填充障碍或道路过多，请缩小范围')
 }
 function reserve(b:Bounds){
  if(!touches(clip,b))return
  const x=Math.max(clip.minX,b.minX),X=Math.min(clip.maxX,b.maxX)
  for(let z=Math.max(clip.minZ,b.minZ);z<=Math.min(clip.maxZ,b.maxZ);z++){
   charge(X-x+1)
   blocked.fill(1,index(x,z),index(X,z)+1)
  }
 }
 for(let z=a.minZ;z<=a.maxZ;z++){
  signal?.throwIfAborted()
  for(let x=a.minX;x<=a.maxX;x++){
   const c=survey.at(x,z)
   if(c.blocked||c.y!==y||c.water||c.buffer||c.supportY===undefined||c.supportY>y-supportLayers)
    blocked[index(x,z)]=1
  }
 }
 p.zones.forEach(reserve)
 s.noBuild.forEach(reserve)
 for(const r of p.estates??[]){
  reserve({...clip,...r.spec.estate.boundary})
  r.spec.noBuild.forEach(reserve)
 }
 for(const r of p.cityPlans??[])r.spec.noBuild.forEach(reserve)
 for(const r of p.landscapes??[])if(r.spec.kind==='park')reserve(r.area)
 const roads:Road[]=[]
 const budget=roadBudget(8_000_000)
 for(const o of p.objects){
  const b=bounds(o)
  if(!touches(b,clip))continue
  if(o.kind==='road'){
   if(!o.hidden)roads.push(o)
   else reserve(b)
  }else if(o.kind!=='terrain'||o.hidden)reserve(b)
 }
 // Measure actual road ownership, intersections, lamps and clearance.
 // No carriageway, cut, foundation or sidewalk is available for reuse.
 const roadMap=new Map(roads.map(r=>[r.id,r])),resolve=materialResolver(p.catalog?.blocks)
 const emit:Emit=(x,h,z,state)=>{
  charge(1)
  const i=index(x,z)
  taken[i]=1
  if(h===y&&!resolve(state).support||h>y&&h<=y+2&&!isAir(state))blocked[i]=1
 }
 emit.roadSurface=q=>{
  const id=numbers.get(q.roadId)
  if(id&&q.y===y)street[index(q.x,q.z)]=districtRoadAccess(q,roadMap)==='target'?id:-id
 }
 budget(roads,clip)
 generate(roads,emit,clip)
 // A summed area table checks every cell of a rectangle, even when its
 // corners straddle a small protected island. New plots are disjoint.
 const sum=new Int32Array(n),left=new Uint8Array(n)
 for(let z=a.minZ;z<=a.maxZ;z++)for(let x=a.minX;x<=a.maxX;x++){
  const i=index(x,z)
  left[i]=Number(!blocked[i]&&!taken[i])
  sum[i]=1-left[i]+sum[i-1]+sum[i-w]-sum[i-w-1]
 }
 const enabled=(b:Bounds)=>{
  const i=index(b.minX-1,b.minZ-1),j=index(b.maxX,b.maxZ)
  return !(sum[j]+sum[i]-sum[index(b.minX-1,b.maxZ)]-sum[index(b.maxX,b.minZ-1)])
 }
 const runs:{road:Road,front:Face,start:number,end:number,at:Plot['at'],open:(u:number)=>boolean}[]=[]
 const faces:[Face,boolean,number][]=[['south',true,-1],['north',true,1],['east',false,-1],['west',false,1]]
 for(const [front,across,sign] of faces){
  const lo=across?a.minX:a.minZ,hi=across?a.maxX:a.maxZ
  for(let v=(across?a.minZ:a.minX)-1;v<=(across?a.maxZ:a.maxX)+1;v++){
   const at=(u:number,d:number)=>across?{x:u,z:v+d*sign}:{x:v+d*sign,z:u}
   const open=(u:number)=>!blocked[across?index(u,v):index(v,u)]
   let start=lo,last=0
   for(let u=lo;u<=hi+1;u++){
    const i=across?index(u,v):index(v,u),step=across?w*sign:sign
    const owner=u<=hi&&street[i]>0&&Math.abs(street[i-step])===street[i]&&!taken[i+step]?street[i]:0
    if(owner===last)continue
    if(last&&u-start>=10)runs.push({road:selected[last-1],front,start,end:u-1,at,open})
    start=u
    last=owner
   }
  }
 }
 const occupied:Bounds[]=[],load=new Map<string,number>(),byRoad=new Map<string,number>()
 const edge=(q:{road:Road,front:Face})=>q.road.id+'/'+q.front
 // Keep a short list per road so a very long, poorly connected frontage
 // cannot consume every alternative. Break ties in raster order.
 function options(width:number,depth:number,commercial=false,sidewalk=1,walkWidth?:number,onBlocked?:(q:Plot)=>void){
  type Choice={cost:number,plot:Plot}
  const groups=new Map<string,Choice[]>(),rejected=new Set<string>()
  for(const r of runs){
   if(r.road.sidewalk<sidewalk||r.end-r.start+1<width)continue
   signal?.throwIfAborted()
   const open=(u:number)=>{
    const half=(walkWidth??3)>>1
    for(let k=u-half;k<=u+half;k++)if(k<r.start||k>r.end||!r.open(k))return false
    return true
   }
   // A seven-block gate needs five columns to each corner. Count all
   // legal centres in this window, not just the nominal middle.
   const usable=walkWidth?new Uint16Array(r.end-r.start+2):undefined
   if(usable){
    charge(usable.length*walkWidth!)
    for(let i=1;i<usable.length;i++)usable[i]=usable[i-1]+Number(open(r.start+i-1))
   }
   const choices=groups.get(r.road.id)??[]
   groups.set(r.road.id,choices)
   for(let u=r.start;u+width<=r.end+1;u++){
    charge(1)
    const mid=u+Math.floor(width/2)
    if(!usable&&!open(mid))continue
    const A=r.at(u,1),B=r.at(u+width-1,depth)
    if(!hit(a,A.x,A.z)||!hit(a,B.x,B.z))continue
    const b={...a,minX:Math.min(A.x,B.x),maxX:Math.max(A.x,B.x),minZ:Math.min(A.z,B.z),maxZ:Math.max(A.z,B.z)}
    if(!enabled(b)||occupied.some(o=>touches(o,b)))continue
    // Cluster storefronts on long blocks. On short runs start at an
    // endpoint to avoid splitting the last potential courtyard in half.
    const target=(r.start+r.end)/2-(load.has(edge(r))?0:width/2+1)
    const fit=commercial&&r.end-r.start>=150?Math.abs(mid-target):Math.min(u-r.start,r.end-u-width+1)
    const cost=(byRoad.get(r.road.id)??0)*4194304+(load.get(edge(r))??0)*2048+fit
    const plot:Plot={road:r.road,bounds:b,front:r.front,width,depth,at:(i,j)=>r.at(u+i,j),open:k=>open(u+k)}
    if(usable&&usable[u-r.start+width-5]===usable[u-r.start+5]){
     if(!rejected.has(r.road.id))onBlocked?.(plot)
     rejected.add(r.road.id)
     continue
    }
    const limit=walkWidth||sidewalk>1?4:1
    if(choices.length===limit&&cost>=choices[limit-1].cost)continue
    choices.push({cost,plot})
    choices.sort((a,b)=>a.cost-b.cost)
    if(choices.length>limit)choices.pop()
   }
  }
  const rows=[...groups.values()].filter(g=>g.length).sort((a,b)=>a[0].cost-b[0].cost)
  const ranked:Plot[]=[]
  for(let i=0;i<4;i++)for(const row of rows)if(row[i])ranked.push(row[i].plot)
  return ranked
 }
 function choose(width:number,depth:number,commercial=false){
  return options(width,depth,commercial)[0]
 }
 function claim(q:Plot){
  const b=q.bounds
  load.set(edge(q),(load.get(edge(q))??0)+q.width)
  byRoad.set(q.road.id,(byRoad.get(q.road.id)??0)+q.width)
  occupied.push({...b,minX:b.minX-1,maxX:b.maxX+1,minZ:b.minZ-1,maxZ:b.maxZ+1})
  for(let z=b.minZ;z<=b.maxZ;z++)left.fill(0,index(b.minX,z),index(b.maxX,z)+1)
 }
 // Report only unoccupied rectangles. A bounding box around an L-shaped
 // remnant could incorrectly include a home or protected parcel.
 function remnants(){
  const list:FillParcel[]=[]
  let total=0,previous=new Map<number,Bounds>()
  for(let z=a.minZ;z<=a.maxZ;z++){
   const row=new Map<number,Bounds>()
   for(let x=a.minX;x<=a.maxX;x++){
    if(!left[index(x,z)])continue
    const minX=x
    while(x<a.maxX&&left[index(x+1,z)])x++
    const b=previous.get(minX)
    if(b&&b.maxX===x){b.maxZ=z;row.set(minX,b);continue}
    total++
    const rect={...a,minX,maxX:x,minZ:z,maxZ:z}
    if(list.length<48)list.push({kind:'vacant',bounds:rect,ids:[],reason:'未取得可用的临街地块或达到布置上限，保留原状'})
    row.set(minX,rect)
   }
   previous=row
  }
  for(const p of list){
   const b=p.bounds
   let approach=false
   for(const [dx,dz] of [[1,0],[-1,0],[0,1],[0,-1]]){
    const stride=dx?w:1,x=dx===1?b.maxX:b.minX,z=dz===1?b.maxZ:b.minZ
    const width=dx?b.maxZ-b.minZ+1:b.maxX-b.minX+1
    let clear=0
    for(let j=0;j<width;j++){
     const k=index(x+dx,z+dz)+j*stride
     clear=street[k]>0&&!blocked[k]?(j&&street[k-stride]===street[k]?clear+1:1):0
     if(clear>=3){approach=true;break}
    }
   }
   if(!approach)p.reason='此片没有连续三格宽的临街接入，保留原状'
   else if(b.maxX-b.minX<11||b.maxZ-b.minZ<11)p.reason='临街碎地宽度或进深不足 12 格，保留原状'
  }
  return {total,list}
 }
 return {choose,options,claim,remnants}
}
