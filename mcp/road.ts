import type {World} from '../world/index.cjs'
import {hit,type Project,type Road} from '../src/model'
import {sampleSurfaces} from '../src/agent-sample'
import {analyzeRoad,type ProfileSample} from '../src/profile'
import {limitInt} from '../engine/model.ts'
import {sampling} from './map'

type Context={project:Project,world?:World,signal:AbortSignal}
type Position={x:number,z:number}
const CHUNK_LIMIT=128
const rounded=(v:number)=>Math.round(v*1000)/1000
const ratio=(v:number)=>Math.round(v*1000000)/1000000

// Keep the profile in chainage order, including when the alignment doubles
// back. Terrain can be measured without loading any game data. For a very
// long route distribute the disk budget evenly, preserving both endpoints.
function groundReader(ctx:Context){
 const source=sampling(ctx)
 const counts={readChunks:0,skippedChunks:0,chunkLimit:CHUNK_LIMIT,terrainSites:0}
 async function sample(sites:Position[]){
  const result=await sampleSurfaces(source,sites,'terrain',ctx.signal,true)
  Object.assign(counts,result.counts)
  return Array.from(result.values,value=>value?.y??null)
 }
 return {counts,sample}
}

// Check every actual design edge even if the ground samples were thinned.
// The fitted slope from analyzeRoad describes a possible edit, not this road.
function grades(road:Road,maxSlope:number){
 let peak=0,steep=0,end=0
 for(let i=1;i<road.points.length;i++){
  const p=road.points[i-1],q=road.points[i]
  const slope=Math.abs(q.y-p.y)/Math.hypot(q.x-p.x,q.z-p.z)
  if(slope>maxSlope)steep++
  if(slope>peak){peak=slope;end=i}
 }
 const xyz=(i:number)=>{const {x,y,z}=road.points[i];return [x,y,z]}
 return {steep,peakSlope:ratio(peak),...(end?{steepest:{fromIndex:end-1,toIndex:end,
  from:xyz(end-1),to:xyz(end)}}:{})}
}
function location(s:ProfileSample,index:number){
 return {index,distance:rounded(s.distance),x:s.x,z:s.z,current:s.current,ground:s.ground,suggested:s.suggested}
}

export async function inspectRoad(ctx:Context,a:Record<string,unknown>){
 ctx.signal.throwIfAborted()
 if(!a||Object.keys(a).some(k=>!['id','maxSlope','offset','limit'].includes(k)))throw Error('仅接受 id、maxSlope、offset、limit')
 if(typeof a.id!=='string'||!a.id||a.id.length>128)throw Error('需要道路 id')
 const maxSlope=a.maxSlope===undefined?0.125:a.maxSlope
 if(typeof maxSlope!=='number'||!Number.isFinite(maxSlope)||maxSlope<0||maxSlope>1)throw Error('maxSlope 是 0 至 1 的高差与水平距离比')
 const offset=a.offset===undefined?0:a.offset,limit=a.limit===undefined?16:a.limit
 if(typeof offset!=='number'||!Number.isSafeInteger(offset)||offset<0||offset>1000000)throw Error('offset 须为 0 至 1000000 的整数')
 if(typeof limit!=='number'||!Number.isInteger(limit)||limit<1||limit>64)throw Error('limit 须为 1 至 64 的整数')
 const {project}=ctx
 const item=project.objects.find(o=>o.id===a.id&&!o.hidden)
 if(item?.kind!=='road')throw Error('找不到可见道路')
 const clearance=limitInt(item.clearance,0,64),foundation=limitInt(item.foundation,0,64)
 const {counts,sample}=groundReader(ctx)
 const profile=await analyzeRoad({...item,clearance,foundation},sample,maxSlope)
 ctx.signal.throwIfAborted()
 const {steep,peakSlope,steepest}=grades(item,maxSlope)
 const {samples,points,warnings,missing}=profile
 const issues={slopeSegments:steep,clearanceSamples:0,foundationSamples:0,protectedSamples:0,unknownSamples:missing}
 let maxCut=0,maxFill=0
 const examples=new Set<number>()
 let cut=-1,fill=-1,firstMissing=true
 for(const [i,s] of samples.entries()){
  if(project.zones.some(zone=>hit(zone,s.x,s.z)&&zone.maxY>=s.current-foundation&&zone.minY<=s.current+clearance)){
   if(issues.protectedSamples===0)examples.add(i)
   issues.protectedSamples++
  }
  if(s.ground===null){
   if(firstMissing){examples.add(i);firstMissing=false}
   continue
  }
  const depth=s.ground-s.current
  if(depth>maxCut){maxCut=depth;cut=i}
  if(-depth>maxFill){maxFill=-depth;fill=i}
  if(depth>clearance)issues.clearanceSamples++
  if(-depth>foundation)issues.foundationSamples++
 }
 if(cut>=0)examples.add(cut)
 if(fill>=0)examples.add(fill)
 if(!examples.size){examples.add(0);examples.add(samples.length-1)}
 if(counts.skippedChunks)warnings.push('沿线区块超过读取预算，未读取的采样点标记为未知。可按坐标用 read_surface 复核。')
 const paged=a.offset!==undefined||a.limit!==undefined
 const known=samples.length>missing
 return {id:item.id,length:rounded(profile.length),maxSlope,clearance,foundation,
  sampleCount:samples.length,...counts,peakSlope,steepest,
  maxCut:known?maxCut:null,maxFill:known?maxFill:null,
  issueCount:Object.values(issues).reduce((sum,v)=>sum+v,0),issues,
  suggested:known?{peakSlope:ratio(profile.peakSlope),maxCut:profile.maxCut,maxFill:profile.maxFill,
   pointCount:points.length,...(points.length<=8?{points:points.map(p=>[p.x,p.y,p.z])}:{})}:null,
  ...(paged?{offset,samples:samples.slice(offset,offset+limit).map((s,i)=>location(s,i+offset)),
   hasMore:offset+limit<samples.length,...(offset+limit<samples.length?{nextOffset:offset+limit}:{})}:
   {examples:[...examples].sort((a,b)=>a-b).map(i=>location(samples[i],i))}),
  warnings,scope:'坡度逐段核对，挖填按中心线地表抽样。灰度地形取土面，存档地表可能含屋顶或树冠。净空和路基比较高差，未核对整幅道路、洞穴或方块实体。未修改道路。'}
}
