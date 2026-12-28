import {generate,roadRadius,type Emit} from '../../engine/index.ts'
import {isAir} from '../../engine/states.ts'
import {roadBudget,type SamplingContext} from '../agent-sample'
import {bounds,hit,type Bounds,type Point,type Road} from '../model'
import type {DistrictSpec,PlanIssue,PlanOptions,Survey} from './types'

export class RoadFailure extends Error{
 constructor(readonly code:string,message:string,readonly point:Point){
  super(message)
 }
 issue(level:PlanIssue['level']='error'):PlanIssue{
  return {level,code:this.code,message:this.message,point:this.point}
 }
}
type Deck={id:string,y:number,bottom:number,top:number,lane:boolean,keep:boolean}
export const clearance=3,maxEarthwork=2,supportLayers=2

/** Keep all decks in each column to distinguish the street under a bridge. */
export async function roadSite(ctx:SamplingContext,spec:DistrictSpec,survey:Survey,options:PlanOptions){
 const {project,world}=ctx,{objects,zones,patches,catalog,ground}=project,serial=world?.serial
 const {area}=spec,{minX,maxX,minZ,maxZ}=area
 const width=maxX-minX+1,depth=maxZ-minZ+1
 const low=Math.max(world?.minY??-64,area.minY),high=Math.min(world?.maxY??319,area.maxY)
 const index=(x:number,z:number)=>(z-minZ)*width+x-minX
 const reasons=new Array<string|undefined>(width*depth)
 const mismatch=new Uint8Array(width*depth)
 const decks=new Map<number,Deck[]>()
 const roads:Road[]=[],keep=new Set(spec.keepIds)
 const position=(x:number,z:number):Point=>({x,y:survey.at(x,z).y??ground,z})
 const reason=(x:number,z:number)=>hit(area,x,z)?reasons[index(x,z)]:'道路超出选区'
 const avoid=(x:number,z:number)=>reason(x,z)??(mismatch[index(x,z)]?'交叉道路标高不一致':undefined)
 function check(){
  options.signal?.throwIfAborted()
  if(ctx.project!==project||ctx.world!==world||world?.serial!==serial||
     project.objects!==objects||project.zones!==zones||project.patches!==patches||project.catalog!==catalog||project.ground!==ground)
   throw Error('路网规划期间工程或存档发生变化，请重新规划')
 }
 let slice=performance.now()
 async function pause(){
  check()
  if(performance.now()-slice<8)return
  await new Promise<void>(resolve=>setTimeout(resolve,0))
  check()
  slice=performance.now()
 }
 check()

 // Rasterise separately. Merging first would lose the identity of locked
 // pavement and the clearance of the lower deck at a junction.
 const charge=roadBudget(64_000_000)
 let writes=0,columns=0
 for(const o of ctx.index.query(area)){
  if(o.kind!=='road')continue
  await pause()
  // Ungraded district roads have no ramp or designated walking connector.
  // Crossing an expressway, a path or a ramp at grade would bypass its rules.
  const restricted=o.network&&(o.network.grade==='L1'||!o.network.vehicles||o.network.connector)
  const reserved=!!o.locked||!!o.hidden||keep.has(o.id)||!!restricted
  if(!o.hidden)roads.push(o)
  const visible=o.hidden?{...o,hidden:false}:o
  const b=bounds(visible)
  const clip={minX:Math.max(minX,b.minX),maxX:Math.min(maxX,b.maxX),minY:-4096,maxY:4096,
   minZ:Math.max(minZ,b.minZ),maxZ:Math.min(maxZ,b.maxZ)}
  charge([visible],clip)
  let last:Deck|undefined
  const emit:Emit=(_x,y,_z,state)=>{
   if(++writes>8_000_000)throw Error('已有道路过密，请缩小规划选区')
   // Each lamp is emitted immediately after its supporting deck.
   if(last&&y>last.y&&!isAir(state))last.top=Math.max(last.top,y)
  }
  emit.source=()=>{last=undefined}
  emit.roadSurface=({x,y,z,kind})=>{
   if(++columns>1_000_000)throw Error('已有道路层数过多，请缩小规划选区')
   const i=index(x,z),stack=decks.get(i)??[]
   last={id:o.id,y,bottom:y-(o.foundation??0),top:y+Math.max(clearance,o.clearance??0),
    lane:kind==='lane',keep:reserved}
   stack.push(last)
   if(!decks.has(i))decks.set(i,stack)
  }
  generate([visible],emit,clip)
 }
 const obstacles:Bounds[]=[]
 const rectangle=(x:number,X:number,z:number,Z:number)=>({...area,minX:x,maxX:X,minZ:z,maxZ:Z})
 const stride=width+1,integral=new Uint32Array(stride*(depth+1))
 let above=new Map<number,Bounds>()
 for(let z=minZ;z<=maxZ;z++){
  if((z-minZ)%16===0)await pause()
  let run=0,start:number|undefined
  const row=new Map<number,Bounds>()
  const end=(right:number)=>{
   if(start===undefined)return
   const old=above.get(start)
   if(old&&old.maxX===right){old.maxZ=z;row.set(start,old)}
   else{
    const box=rectangle(start,right,z,z)
    obstacles.push(box);row.set(start,box)
   }
   start=undefined
  }
  for(let x=minX;x<=maxX;x++){
   const i=index(x,z),cell=survey.at(x,z),y=cell.y
   let why=cell.blocked
   if(y===null)why??='地形未知'
   else if(cell.water||cell.buffer)why??=cell.water?'水面':'河岸退避带'
   else if(y<low||y+clearance>high)why??='选区内路面净空不足'
   else{
    for(const deck of decks.get(i)??[]){
     if(deck.top<y||deck.bottom>y+clearance)continue
     if(deck.keep)why??='锁定或保留道路'
     else if(Math.abs(deck.y-y)>1)why??='上下层道路净空不足'
     // A pinned ramp may differ by one block from surveyed soil. Allow
     // this on exact passes, but avoid it when finding an alternative.
     else if(deck.y!==y)mismatch[i]=1
    }
    // A one-cell cliff cannot be resolved just by fitting the centre line.
    if(!why)for(const [dx,dz] of [[0,-1],[0,1],[-1,0],[1,0]]){
     const next=survey.at(x+dx,z+dz)
     if(next.y!==null&&!next.blocked&&y-next.y>maxEarthwork){
      why='陡坎高差过大';break
     }
    }
   }
   reasons[i]=why
   if(why||mismatch[i]){start??=x;run++}
   else end(x-1)
   const p=(z-minZ+1)*stride+x-minX+1
   integral[p]=run+integral[p-stride]
  }
  end(maxX)
  above=row
 }
 // Bound the visibility graph to the selected area, including the curbs.
 obstacles.push(rectangle(minX-1,maxX+1,minZ-1,minZ-1),rectangle(minX-1,maxX+1,maxZ+1,maxZ+1),
  rectangle(minX-1,minX-1,minZ,maxZ),rectangle(maxX+1,maxX+1,minZ,maxZ))
 function corridor(road:Road){
  const r=roadRadius(road),left=Math.ceil(r)-1,right=Math.floor(r)
  return (x:number,z:number)=>{
   const a=x-minX-left,b=x-minX+right+1,c=z-minZ-left,d=z-minZ+right+1
   return a>=0&&b<=width&&c>=0&&d<=depth&&
    integral[d*stride+b]-integral[d*stride+a]===integral[c*stride+b]-integral[c*stride+a]
  }
 }
 // A new road may join a draft street only where their deck heights agree.
 // Keep this mask separate from the old roads so that dependency discovery
 // cannot turn a proposed road into its own external point of attachment.
 const draft=new Int16Array(width*depth).fill(-32768)
 function reserve(road:Road){
  const emit:Emit=()=>{}
  emit.roadSurface=({x,y,z})=>{draft[index(x,z)]=y}
  generate([road],emit,area)
 }
 function draftY(x:number,z:number){
  const y=draft[index(x,z)]
  return y===-32768?undefined:y
 }
 const layers=(x:number,z:number)=>hit(area,x,z)?decks.get(index(x,z))??[]:[]
 return {spec,survey,roads,obstacles,reason,avoid,position,corridor,layers,low,high,check,pause,reserve,draftY}
}
export type RoadSite=Awaited<ReturnType<typeof roadSite>>
