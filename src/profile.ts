import type {Point,Road} from '../engine/model.ts'

export interface ProfileSample {
  x:number
  z:number
  /** Horizontal distance from the start of the original alignment, in blocks. */
  distance:number
  current:number
  ground:number|null
  suggested:number
}
export interface RoadProfile {
  samples:ProfileSample[]
  /** Replace road.points with these positions only after the user confirms. */
  points:Point[]
  length:number
  /** Maximum sampled ground minus road, and road minus ground, respectively. */
  maxCut:number
  maxFill:number
  missing:number
  /** Largest absolute rise/run between consecutive proposed nodes. */
  peakSlope:number
  warnings:string[]
  canApply:boolean
}
export type GroundSampler=(points:{x:number,z:number}[])=>Promise<(number|null)[]>
export const PROFILE_LIMIT=1024
const NODE_LIMIT=32768, Y_LIMIT=4096
type Station=Point & {distance:number}
type Measurement=ProfileSample & {ground:number}
const same=(a:Point,b:Point)=>a.x===b.x&&a.z===b.z
const span=(a:Point,b:Point)=>Math.hypot(b.x-a.x,b.z-a.z)
const major=(a:Point,b:Point)=>Math.max(Math.abs(b.x-a.x),Math.abs(b.z-a.z))
const copy=({x,y,z}:Point):Point=>({x,y,z})

function alignment(road:Road){
  if(!Array.isArray(road.points)||road.points.length<2||road.points.length>NODE_LIMIT)
    throw Error('纵断面分析需要 2 至 32768 个道路节点')
  const path=road.points.map((p,i)=>{
    if(!p||![p.x,p.y,p.z].every(Number.isInteger)||Math.abs(p.x)>29999983||
      Math.abs(p.z)>29999983||Math.abs(p.y)>Y_LIMIT)throw Error('道路节点需要有效的整数坐标')
    if(i&&same(road.points[i-1],p))throw Error('相邻道路节点不能在水平面上重合')
    return {x:p.x,y:p.y,z:p.z,distance:0}
  })
  // Pick one orientation for allocation and rounding. Traversing the same route
  // in reverse should reverse the proposal, including half-block lattice ties.
  let reverse=false
  for(let i=0,j=path.length-1;i<j;i++,j--){
    const a=path[i],b=path[j],order=a.x-b.x||a.z-b.z||a.y-b.y
    if(order){reverse=order>0;break}
  }
  if(reverse)path.reverse()
  for(let i=1;i<path.length;i++)path[i].distance=path[i-1].distance+span(path[i-1],path[i])
  return {path,reverse}
}

// Match the road rasterizer's projection and half-height rounding on the centerline.
function projection(a:Point,b:Point,x:number,z:number){
  const dx=b.x-a.x,dz=b.z-a.z,size=dx*dx+dz*dz
  const dot=Math.max(0,Math.min(size,(x-a.x)*dx+(z-a.z)*dz))
  return {y:a.y+Math.round((b.y-a.y)*dot/size),t:dot/size}
}
function at(a:Station,b:Station,t:number):Station{
  const x=Math.round(a.x+(b.x-a.x)*t)||0,z=Math.round(a.z+(b.z-a.z)*t)||0
  const projected=projection(a,b,x,z)
  return {x,z,y:projected.y,distance:a.distance+(b.distance-a.distance)*projected.t}
}

// Proportional allocation with prefix rounding keeps the global cap independent of segment count.
function allocate(desired:number[],available:number){
  const total=desired.reduce((sum,n)=>sum+n,0)
  if(total<=available)return desired
  let seen=0,used=0
  return desired.map(n=>{
    seen+=n
    const next=Math.round(seen/total*available),count=next-used
    used=next
    return count
  })
}

function sites(path:Station[]){
  const last=path.at(-1)!,result:Station[]=[path[0]]
  const counts=path.slice(1).map((p,i)=>major(path[i],p)-1)
  const thinned=counts.reduce((sum,n)=>sum+n,path.length)>PROFILE_LIMIT
  if(!thinned||path.length<=PROFILE_LIMIT/2){
    const extra=allocate(counts,PROFILE_LIMIT-path.length)
    for(let i=1;i<path.length;i++){
      const n=extra[i-1]
      for(let k=1;k<=n;k++)result.push(at(path[i-1],path[i],k/(n+1)))
      result.push(path[i])
    }
  }else{
    // A dense cluster of bends must not consume every sample of a long route.
    let i=1
    for(let k=1;k<PROFILE_LIMIT-1;k++){
      const d=last.distance*k/(PROFILE_LIMIT-1)
      while(path[i].distance<d)i++
      const a=path[i-1],b=path[i]
      const p=at(a,b,(d-a.distance)/(b.distance-a.distance))
      if(p.distance>result.at(-1)!.distance&&p.distance<last.distance)result.push(p)
    }
    result.push(last)
  }
  return {result,thinned}
}

// The integer rise is bounded per actual horizontal edge, not per rounded sample distance.
function capacity(run:number,slope:number){
  let n=Math.min(2*Y_LIMIT,Math.floor(run*slope))
  if(n/run>slope)n--
  if(n<2*Y_LIMIT&&(n+1)/run<=slope)n++
  return n
}
function bends(path:Station[]){
  return path.filter((p,i)=>{
    if(!i||i===path.length-1)return true
    const a=path[i-1],b=path[i+1],dx=p.x-a.x,dz=p.z-a.z,ex=b.x-p.x,ez=b.z-p.z
    return dx*ez!==dz*ex||dx*ex+dz*ez<=0
  })
}

function controls(corners:Station[],slope:number){
  if(slope===0||corners.length===NODE_LIMIT)return corners
  const desired=corners.slice(1).map((b,i)=>{
    const a=corners[i],n=major(a,b),minor=Math.min(Math.abs(a.x-b.x),Math.abs(a.z-b.z))
    const length=span(a,b)
    if(capacity(length,slope)<2)return 0
    // Two adjacent rounded points differ by at least floor(k*minor/n) on
    // the minor axis. Keep enough horizontal run for at least one Y step.
    let stride=Math.max(1,Math.ceil(n/length/slope))
    if(capacity(Math.hypot(stride,Math.floor(stride*minor/n)),slope)===0)stride++
    return Math.max(0,Math.floor(n/stride)-1)
  })
  if(!desired.some(Boolean))return corners
  const count=allocate(desired,Math.min(PROFILE_LIMIT-2,NODE_LIMIT-corners.length))
  const nodes=[corners[0]]
  for(let i=1;i<corners.length;i++){
    const a=corners[i-1],b=corners[i],n=major(a,b),parts=count[i-1]+1
    for(let k=1;k<parts;k++)nodes.push(at(a,b,Math.round(n*k/parts)/n))
    nodes.push(b)
  }
  return nodes
}

// Fit upper and lower terrain envelopes in the metric of *allowed integer rise*.
// An observation a distance c away contributes [ground-c, ground+c]. Forward and
// backward scans propagate all constraints in linear time. Their midpoint shares
// the cut/fill error where incompatible constraints cross. Integer edge budgets
// keep the rounded profile feasible even when a short bend allows no rise.
function fit(nodes:Station[],known:Measurement[],slope:number):Station[]{
  const last=nodes.length-1
  const budget=nodes.slice(1).map((b,i)=>capacity(span(nodes[i],b),slope))
  const closed=same(nodes[0],nodes[last])&&nodes[0].y===nodes[last].y
  const lower=new Float64Array(nodes.length),upper=new Float64Array(nodes.length)
  let j=0
  for(let i=0;i<=last;i++){
    const d=nodes[i].distance
    while(j+1<known.length&&known[j+1].distance<=d)j++
    const a=known[j],b=known[j+1]
    lower[i]=upper[i]=!b||d<=a.distance?a.ground:
      a.ground+(b.ground-a.ground)*(d-a.distance)/(b.distance-a.distance)
  }
  function observe(i:number,y:number,cost:number){
    lower[i]=Math.max(lower[i],y-cost)
    upper[i]=Math.min(upper[i],y+cost)
  }
  let edge=0
  for(const p of known){
    while(edge+1<last&&nodes[edge+1].distance<p.distance)edge++
    const a=nodes[edge],b=nodes[edge+1]
    const cost=budget[edge]*(p.distance-a.distance)/(b.distance-a.distance)
    observe(edge,p.ground,cost)
    observe(edge+1,p.ground,budget[edge]-cost)
  }
  function relax(i:number,k:number,cost:number){
    lower[i]=Math.max(lower[i],lower[k]-cost)
    upper[i]=Math.min(upper[i],upper[k]+cost)
  }
  for(let pass=0;pass<(closed?2:1);pass++){
    for(let i=1;i<=last;i++)relax(i,i-1,budget[i-1])
    for(let i=last-1;i>=0;i--)relax(i,i+1,budget[i])
    if(closed){relax(0,last,0);relax(last,0,0)}
  }
  const y=nodes.map((_,i)=>Math.round((lower[i]+upper[i])/2)||0)
  // Guard half-integer ties against floating-point drift on long diagonals.
  for(let pass=0;pass<(closed?2:1);pass++){
    for(let i=1;i<=last;i++)y[i]=Math.min(y[i],y[i-1]+budget[i-1])
    for(let i=last-1;i>=0;i--)y[i]=Math.min(y[i],y[i+1]+budget[i])
    if(closed)y[0]=y[last]=Math.min(y[0],y[last])
  }
  return nodes.map((p,i)=>({...p,y:y[i]}))
}

function compact(nodes:Station[],corners:Station[],slope:number){
  const fixed=new Set(corners.map(p=>p.distance)),out:Station[]=[]
  for(const c of nodes){
    while(out.length>=2){
      const a=out[out.length-2],b=out[out.length-1]
      if(fixed.has(b.distance)||Math.abs(c.y-a.y)>capacity(span(a,c),slope))break
      if(Math.abs(b.y-a.y-(c.y-a.y)*(b.distance-a.distance)/(c.distance-a.distance))>1e-9)break
      out.pop()
    }
    out.push(c)
  }
  return out
}

function evaluate(nodes:Station[],samples:ProfileSample[]){
  let i=1,maxCut=0,maxFill=0,error=0,peakSlope=0
  for(let k=1;k<nodes.length;k++)
    peakSlope=Math.max(peakSlope,Math.abs(nodes[k].y-nodes[k-1].y)/span(nodes[k],nodes[k-1]))
  const heights=samples.map(p=>{
    while(i<nodes.length-1&&nodes[i].distance<p.distance)i++
    const y=projection(nodes[i-1],nodes[i],p.x,p.z).y
    if(p.ground!==null){
      const cut=p.ground-y
      maxCut=Math.max(maxCut,cut)
      maxFill=Math.max(maxFill,-cut)
      error+=Math.abs(cut)
    }
    return y
  })
  return {nodes,heights,peakSlope,maxCut,maxFill,error,peak:Math.max(maxCut,maxFill)}
}

/** Analyze a snapshot; no road, world, or user state is ever modified. */
export async function analyzeRoad(road:Road,sample:GroundSampler,maxSlope=1/8):Promise<RoadProfile>{
  if(!Number.isFinite(maxSlope)||maxSlope<0)throw Error('最大坡度必须是非负有限数')
  const {path,reverse}=alignment(road),length=path.at(-1)!.distance
  const foundation=road.foundation??0,clearance=road.clearance??0
  const {result,thinned}=sites(path),warnings:string[]=[]
  if(reverse)result.reverse() // Call the sampler in the road's original direction.
  const unique:{x:number,z:number}[]=[],keys=new Map<string,number>()
  const indices=result.map(({x,z})=>{
    const key=x+','+z
    if(!keys.has(key)){keys.set(key,unique.length);unique.push({x,z})}
    return keys.get(key)!
  })
  const expected=unique.length,values=await sample(unique)
  if(!Array.isArray(values)||values.length!==expected)throw Error('地面取样结果与坐标数量不一致')
  const samples=result.map(({x,z,y,distance},i):ProfileSample=>{
    const v=values[indices[i]]
    const ground=typeof v==='number'&&Number.isFinite(v)&&Math.abs(v)<=Y_LIMIT?Math.round(v):null
    return {x,z,distance,current:y,ground,suggested:y}
  })
  if(reverse)samples.reverse()
  const known=samples.filter((p):p is Measurement=>p.ground!==null)
  const missing=samples.length-known.length
  if(thinned)warnings.push('线路较长，已沿里程抽样。挖填估计可能遗漏采样点之间的起伏。')
  if(missing)warnings.push(!known.length?'沿线没有可用地面数据，已保留原路。':
    missing+' 个取样点缺少地面数据。建议线按邻近地面估算，挖填仅统计实测点。')
  let best=evaluate(path,samples)
  if(known.length&&(best.peakSlope>maxSlope||best.error>0)){
    const corners=bends(path)
    // Compare a simple profile with a terrain-following one. Keep a compliant
    // original design when neither improves the observed cut/fill.
    const detail=controls(corners,maxSlope)
    for(const nodes of detail.length===corners.length?[corners]:[corners,detail]){
      const choice=evaluate(compact(fit(nodes,known,maxSlope),corners,maxSlope),samples)
      if(best.peakSlope>maxSlope||choice.peak<best.peak||choice.peak===best.peak&&choice.error<best.error)
        best=choice
    }
  }
  samples.forEach((p,i)=>p.suggested=best.heights[i])
  const {maxCut,maxFill,peakSlope}=best
  const points=best.nodes.map(copy)
  if(reverse){
    points.reverse()
    samples.reverse()
    for(const p of samples)p.distance=length-p.distance
  }
  if(maxCut>clearance)warnings.push('预计最大挖深 '+maxCut+' 格，超过当前道路净空 '+clearance+' 格。')
  if(maxFill>foundation)warnings.push('预计最大填高 '+maxFill+' 格，超过当前路基厚度 '+foundation+' 格。')
  return {samples,points,length,maxCut,maxFill,missing,peakSlope,warnings,canApply:!!known.length}
}
