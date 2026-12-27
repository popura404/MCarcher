import {roadRadius} from '../../engine/index.ts'
import type {Point,Road} from '../model'
import {align,blankRoad,same,stations} from './roads-align'
import {RoadFailure,type RoadSite} from './roads-site'
import type {PlanOptions,RoadNetwork} from './types'

type Stop={reason:string,point:Point}
type Choice={first:Point,last:Point,join:Point,score:number,stops:Stop[]}

/** Lay out the cross streets on the long axis of the trunk. A slot may
 * slide within its own interval when a grade break or an obstacle prevents
 * the target alignment. Very short arms do not create usable frontage. */
export async function branches(site:RoadSite,network:RoadNetwork,options:PlanOptions,idFor:(i:number)=>string,bias=0){
 const {branchWidth,mainWidth,sidewalk,area}=site.spec
 const {roads,issues}=network,trunk=stations(roads[0].road)
 const first=trunk[0],last=trunk.at(-1)!
 const spacing=Math.max(site.spec.spacing,mainWidth+2*sidewalk+2)
 if(spacing!==site.spec.spacing)issues.push({level:'warning',code:'BRANCH_SPACING',point:first,
  message:'路缘间距不足，支路目标间距由 '+site.spec.spacing+' 格增加到 '+spacing+' 格'})
 const alongX=Math.abs(first.x-last.x)>=Math.abs(first.z-last.z)
 const u=(p:Point)=>alongX?p.x:p.z,v=(p:Point)=>alongX?p.z:p.x
 const point=(i:number,j:number)=>alongX?site.position(i,j):site.position(j,i)
 const [lo,hi]=[Math.min(u(first),u(last)),Math.max(u(first),u(last))]
 const mid=trunk.map(v).sort((a,b)=>a-b)[Math.floor(trunk.length/2)]
 const [low,high]=alongX?[area.minZ,area.maxZ]:[area.minX,area.maxX]
 const byAxis=new Map<number,Point>()
 for(const p of trunk){
  const old=byAxis.get(u(p))
  if(!old||Math.abs(v(old)-mid)>Math.abs(v(p)-mid))byAxis.set(u(p),p)
 }
 const prototype=blankRoad(site,'branch','支路',branchWidth,first,last)
 const free=site.corridor(prototype),radius=roadRadius(prototype)
 const left=Math.ceil(radius)-1,right=Math.floor(radius)
 const minArm=Math.max(mainWidth+2*sidewalk+2,Math.min(24,Math.floor(spacing*.42)))
 const margin=Math.max(mainWidth+sidewalk*2,Math.floor(spacing/5))
 const separation=Math.max(branchWidth+sidewalk*2+2,Math.floor(spacing*.6))
 const slots=Math.min(Math.round((hi-lo)/spacing),Math.floor((hi-lo-2*margin)/spacing)+1)
 const lateral:number[]=[]
 for(let j=mid-spacing;j>=low+left;j-=spacing)lateral.push(j)
 for(let j=mid+spacing;j<=high-right;j+=spacing)lateral.push(j)
 const progress=(n:number)=>{options.onProgress?.('规划支路',n,Math.max(1,slots+lateral.length));site.check()}
 progress(0)
 if(slots<=0){
  issues.push({level:'info',code:'BRANCH_SPACE',point:first,message:'主路长度不足以按当前间距设置支路'})
  progress(Math.max(1,slots+lateral.length));return
 }

 function obstacle(p:Point):Stop|undefined{
  for(let z=p.z-left;z<=p.z+right;z++)for(let x=p.x-left;x<=p.x+right;x++){
   const reason=site.avoid(x,z)
   if(reason&&reason!=='道路超出选区')return {point:site.position(x,z),reason}
  }
 }
 function arm(p:Point,dir:number,stops:Stop[]){
  let end=v(p)
  for(let j=v(p)+dir;j>=low+left&&j<=high-right;j+=dir){
   const q=point(u(p),j)
   if(!free(q.x,q.z)){
    const stop=obstacle(q)
    if(stop)stops.push(stop)
    break
   }
   end=j
  }
  const reach=Math.abs(end-v(p))
  // Leave space beyond the outer cross street for another row of houses.
  // Keep longer approaches available as visible dead ends.
  const tail=Math.max(minArm,Math.min(36,spacing*2/3))
  for(const j of lateral)if((end-j)*dir>=0&&Math.abs(end-j)<tail&&(j-v(p))*dir>=minArm)end=j
  return {end:reach<minArm?p:point(u(p),end),reach}
 }
 let n=0
 async function lay(a:Point,b:Point,joins:Point[],stops:Stop[]):Promise<Road>{
  const id=idFor(n),name='支路 '+(n+1)
  const result=await align(site,blankRoad(site,id,name,branchWidth,a,b),false)
  const {road,grade}=result,line=stations(road)
  for(const p of joins)if(!line.some(q=>same(p,q)))throw new RoadFailure('ROAD_LEVEL','无法在同一标高设置路口',p)
  // Never duplicate a parallel carriageway already running along this
  // alignment, even if the terrain would allow a coincident second road.
  const offsets=[-left,0,right]
  let overlap=0
  for(const p of line){
   if(offsets.some(d=>{
    const x=a.x===b.x?p.x+d:p.x,z=a.z===b.z?p.z+d:p.z
    return site.draftY(x,z)===p.y||site.layers(x,z).some(deck=>deck.y===p.y)
   }))overlap++
   else overlap=0
   if(overlap>(mainWidth+sidewalk*2)*2)throw new RoadFailure('BRANCH_OVERLAP','与已有道路长距离重叠',p)
  }
  const reasons=[...new Set(stops.map(s=>s.reason))]
  const detour=reasons.length?'因'+reasons.join('、')+'缩短支路':undefined
  roads.push({id,role:'branch',road,dependsOn:[],grade,...(detour?{detour}:{})})
  if(detour)issues.push({level:'info',code:'BRANCH_SHORTENED',message:name+' 已避开'+reasons.join('、')+'，提前收尾',
   point:stops[0].point,id})
  site.reserve(road)
  n++
  return road
 }
 const occupied:Map<number,Point>[]=[]
 let previous=-Infinity
 for(let i=0;i<slots;i++){
  await site.pause()
  const ideal=Math.round((lo+hi+(2*i-slots+1)*spacing)/2)
  const shift=Math.min(24,Math.floor(spacing/3))
  // Alternative alignments still respect the original slot, road width
  // and spacing constraints. Only the preferred position changes.
  const preferred=ideal+bias*Math.floor(shift*.75)
  const from=Math.max(ideal-shift,lo+margin,previous+separation)
  const to=Math.min(ideal+shift,hi-margin)
  const choices:Choice[]=[]
  let failed:Stop|undefined
  for(let k=from;k<=to;k++){
   const p=byAxis.get(k)
   if(!p)continue
   if(!free(p.x,p.z)){failed??=obstacle(p);continue}
   const stops:Stop[]=[]
   const a=arm(p,-1,stops),b=arm(p,1,stops)
   if(a.end===b.end){failed??=stops[0];continue}
   const score=a.reach+b.reach-Math.abs(k-preferred)*2
   choices.push({first:a.end,last:b.end,join:p,score,stops})
  }
  choices.sort((a,b)=>b.score-a.score)
  let road:Road|undefined
  for(const c of choices){
   try{
    road=await lay(c.first,c.last,[c.join],c.stops)
    occupied.push(new Map(stations(road).map(p=>[v(p),p])))
    previous=u(c.join)
    if(previous!==ideal)issues.push({level:'info',code:'BRANCH_SHIFT',id:road.id,point:c.join,
     message:road.name+' 为避开障碍或调整临街空间，沿主路平移 '+Math.abs(previous-ideal)+' 格'})
    break
   }catch(e){
    if(!(e instanceof RoadFailure))throw e
    failed??={point:e.point,reason:e.message}
   }
  }
  if(!road)issues.push({level:'warning',code:'BRANCH_GAP',
   point:failed?.point??byAxis.get(ideal)??first,message:'此处未铺支路，'+(failed?.reason??'无法保留足够的路口间隔和临街长度')})
  progress(i+1)
 }

 // Close usable blocks by linking neighbours on both sides of the spine.
 // Break the run at an obstacle. No dangling fragments are ever proposed.
 for(const [index,j] of lateral.entries()){
  await site.pause()
  const rows=occupied.map(line=>line.get(j)).filter((p):p is Point=>!!p)
  let run:Point[]=[]
  async function close(){
   if(run.length>1){
    try{await lay(run[0],run.at(-1)!,run,[])}
    catch(e){
     if(!(e instanceof RoadFailure))throw e
     issues.push({level:'info',code:'BRANCH_GAP',point:e.point,message:'此处未铺横向支路，'+e.message})
    }
   }
   run=[]
  }
  for(const p of rows){
   if(run.length)for(let k=u(run.at(-1)!);k<=u(p);k++){
    const q=point(k,j)
    if(free(q.x,q.z))continue
    const stop=obstacle(q)
    if(stop)issues.push({level:'info',code:'BRANCH_GAP',point:stop.point,message:'横向支路在此断开，避开'+stop.reason})
    await close();break
   }
   run.push(p)
  }
  await close()
  progress(slots+index+1)
 }
}
