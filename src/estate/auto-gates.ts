import {generate,type Emit,type Road} from '../../engine/index.ts'
import {isAir} from '../../engine/states.ts'
import {roadBudget} from '../agent-sample'
import {EDGE} from '../design-limits'
import {bounds,touches,type Bounds,type Project} from '../model'
import {estateAxes} from './perimeter'
import type {EstateGate,EstateSpec} from './types'

const sides=['south','east','west','north'] as const
type Side=EstateGate['side']
type Position={side:Side,offset:number,distance:number,offCentre:number}

/** Local geometric failure. Invalid requests and exhausted budgets must
 * still abort the whole search, including a multi-parcel fill. */
export class GateUnavailable extends Error {}

// Resolve only the omitted offsets and explicitly automatic sides of a
// new plan. The layout and final block audit still approve every route.
export function chooseGates(project:Project,area:Bounds,noBuild:Bounds[],e:EstateSpec,indices:number[],autoSides:number[]=[]){
 const y=project.ground,half=(e.walk?.mainWidth??3)>>1
 const charge=roadBudget(4000000),pending=new Set([...indices,...autoSides])
 const locked=e.gates.filter((_,i)=>!pending.has(i))
 let work=0
 function spend(amount=1){
  if((work+=amount)>4000000)throw Error('自动院门采样超过预算，请缩小选区或指定门位')
 }
 // A face is sampled only once, even when all four gates search it.
 // All faces share both the geometry and the candidate budgets.
 function sample(g:EstateGate){
  const {at,outward,span,reach,thickness}=estateAxes(e,g),start=reach-thickness-1
  const edge=Math.max(outward(area.minX,area.minZ),outward(area.maxX,area.maxZ))
  const end=Math.min(edge+1,Math.max(outward(-EDGE,-EDGE),outward(EDGE,EDGE)))
  const a=at(0,start),b=at(span-1,end)
  const clip={minX:Math.min(a.x,b.x),maxX:Math.max(a.x,b.x),minZ:Math.min(a.z,b.z),maxZ:Math.max(a.z,b.z),minY:y,maxY:y+3}
  const u=(x:number,z:number)=>g.side==='north'||g.side==='south'?x-a.x:z-a.z
  const stop=new Int32Array(span).fill(end+1),block=stop.slice(),owner:string[]=[]
  function forbid(box:Bounds){
   if(!touches(box,clip))return
   const first=Math.min(outward(box.minX,box.minZ),outward(box.maxX,box.maxZ))
   const lo=Math.max(0,u(box.minX,box.minZ)),hi=Math.min(span-1,u(box.maxX,box.maxZ))
   spend(hi-lo+1)
   for(let i=lo;i<=hi;i++)block[i]=Math.min(block[i],first)
  }
  for(const zone of [...project.zones,...noBuild])forbid(zone)
  const roads:Road[]=[]
  for(const o of project.objects){
   spend()
   const box=bounds(o)
   if(!touches(box,clip))continue
   if(o.kind==='road'&&!o.hidden)roads.push(o)
   else if(o.kind==='prefab'){
    spend(o.template.blocks.length/2)
    generate([o],(x,_,z)=>{
     const i=u(x,z)
     block[i]=Math.min(block[i],outward(x,z))
    },clip)
   }else forbid(box)
  }
  charge(roads,clip)
  const emit:Emit=(x,h,z,state)=>{
   spend()
   if(h>y&&h<=y+3&&!isAir(state)){
    const i=u(x,z)
    block[i]=Math.min(block[i],outward(x,z))
   }
  }
  emit.roadSurface=p=>{
   const i=u(p.x,p.z),v=outward(p.x,p.z)
   if(v>stop[i])return
   owner[i]=v<stop[i]&&p.kind==='sidewalk'&&p.y===y?p.roadId:''
   stop[i]=v
  }
  generate(roads,emit,clip)
  return {span,reach,thickness,end,stop,owner,block}
 }
 const faces=new Map<Side,ReturnType<typeof sample>>()
 function positions(g:EstateGate,side:Side,autoOffset:boolean){
  if(!faces.has(side))faces.set(side,sample({...g,side}))
  const {span,reach,thickness,end,stop,owner,block}=faces.get(side)!
  const radius=g.width>>1,margin=radius+thickness+1,out:Position[]=[]
  search:for(let i=margin;i<span-margin;i++){
   if(!autoOffset&&i!==g.offset)continue
   const v=stop[i]
   if(v<reach||v>end)continue
   for(let j=i-half;j<=i+half;j++)if(owner[j]!==g.targetRoadIds[0]||stop[j]!==v||block[j]<=v)continue search
   for(let j=i-radius;j<=i+radius;j++)if(block[j]<reach)continue search
   out.push({side,offset:i,distance:v-reach,offCentre:Math.abs(i-Math.floor(span/2))})
  }
  return out
 }
 const choices=e.gates.flatMap((gate,i)=>{
  if(!pending.has(i))return []
  const across=autoSides.includes(i)
  const options=(across?sides:[gate.side]).flatMap(side=>positions(gate,side,indices.includes(i)))
  // Preserve the centre-first order for an already chosen side. When
  // deciding the side too, prefer the shortest legal public connection.
  options.sort((a,b)=>{
   const distance=a.distance-b.distance,offset=a.offCentre-b.offCentre
   return (across?distance||offset:offset||distance)||sides.indexOf(a.side)-sides.indexOf(b.side)||a.offset-b.offset
  })
  return [{gate,options}]
 })
 choices.sort((a,b)=>a.options.length-b.options.length)
 let tries=0
 function assign(i:number):boolean{
  if(i===choices.length)return true
  const {gate,options}=choices[i]
  for(const {side,offset} of options){
   if(++tries>65536)return false
   if(locked.some(h=>side===h.side&&Math.abs(offset-h.offset)<(gate.width+h.width)/2+2))continue
   locked.push({...gate,side,offset})
   if(assign(i+1)){
    gate.side=side
    gate.offset=offset
    return true
   }
   locked.pop()
   if(tries>65536)return false
  }
  return false
 }
 if(!assign(0)){
  if(tries>65536)throw Error('自动院门组合超过搜索预算，请指定部分门向或位置')
  throw new GateUnavailable('自动院门 '+choices[0].gate.key+' 本次未找到可连接指定人行道的门位，请检查道路、禁建区和门距或指定位置')
 }
}
