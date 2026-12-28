import type {SamplingContext} from '../agent-sample'
import {planRoads} from './roads'
import type {AlignmentReview,DistrictCandidate,DistrictSpec,PlanOptions,RoadNetwork,Survey} from './types'

export function metrics(c:DistrictCandidate):AlignmentReview{
 const {access,construction,network,ready}=c
 return {
  selected:false,connected:network.connected,ready,
  usable:c.lots.reduce((n,l)=>l.status==='built'||l.status==='available'?n+l.width*l.depth:n,0),
  missing:Object.values(c.shortfall).reduce((sum,n)=>sum+n,0),
  earthwork:construction?construction.cut+construction.fill:0,
  passed:access.passed,unresolved:access.checked-access.passed+access.incomplete
 }
}

function compare(a:AlignmentReview,b:AlignmentReview){
 return Number(b.ready)-Number(a.ready)||Number(b.connected)-Number(a.connected)||
  a.unresolved-b.unresolved||a.missing-b.missing||b.passed-a.passed||
  a.earthwork-b.earthwork||b.usable-a.usable
}

type Assess=(spec:DistrictSpec,network:RoadNetwork)=>Promise<DistrictCandidate>
const shape=(network:RoadNetwork)=>JSON.stringify(network.roads.map(s=>[s.role,s.road.points]))

/** The shared survey and the same entrance / construction checks are used
 * for every route. Revisions keep the road network that the user reviewed.
 * Resolve exclusions last so omitting a parcel cannot move the street. */
export async function chooseAlignment(ctx:SamplingContext,spec:DistrictSpec,survey:Survey,
 options:PlanOptions,assess:Assess){
 const {excludedLotIds}=spec
 const base=excludedLotIds.length?{...spec,excludedLotIds:[]}:spec
 const roads=await planRoads(ctx,base,survey,options)
 const first=await assess(base,roads)
 const primary=metrics(first),reviews=[primary]
 let selected=primary,winner=first
 const compareRoutes=first.items.length&&!options.singleBatch&&roads.connected&&
  (primary.earthwork||primary.missing||!first.ready)
 if(compareRoutes){
  const seen=new Set([shape(roads)])
  for(const n of [1,2] as const){
   options.onProgress?.('比较备选路网',n,2)
   options.signal?.throwIfAborted()
   const alternative=await planRoads(ctx,base,survey,options,n)
   const key=shape(alternative)
   if(seen.has(key))continue
   seen.add(key)
   const trial=await assess(base,alternative)
   const score=metrics(trial)
   reviews.push(score)
   // A failed alternate can never replace the most informative error
   // from the original route, even if it has fewer entrance checks.
   if(score.ready&&compare(score,selected)<0){winner=trial;selected=score}
  }
 }
 if(excludedLotIds.length){
  winner=await assess(spec,winner.network)
  const excluded=new Set(winner.lots.filter(l=>l.status==='excluded').map(l=>l.id))
  const unknown=excludedLotIds.find(id=>!excluded.has(id))
  if(unknown){
   winner.ready=false
   winner.issues.push({code:'LOT_UNKNOWN',id:unknown,level:'error',message:
    '要排除的地块 '+unknown+' 在这版路网中无效，请清空排除项，重新核对地块'})
  }
 }
 if(reviews.length>1){
  selected.selected=true
  winner.alternatives=reviews
  winner.issues.push({level:'info',code:'ROAD_COMPARISON',message:'已比较 '+reviews.length+
   ' 组路网的连通、通行、目标缺口、挖填量和可用地，选用第 '+(reviews.indexOf(selected)+1)+' 组'+
   (excludedLotIds.length?'，再应用排除地块':'')})
 }
 return winner
}
