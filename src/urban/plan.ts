import type {SamplingContext} from '../agent-sample'
import {checkAccess} from './access'
import {watchSite} from './evidence'
import {planLots} from './lots'
import {planRoads,stations} from './roads'
import {districtSpec} from './spec'
import {stageDistrict} from './stage'
import {surveySite} from './survey'
import type {DistrictCandidate,PlanOptions} from './types'

export async function planDistrict(source:SamplingContext,raw:unknown,options:PlanOptions={}):Promise<DistrictCandidate>{
 const spec=districtSpec(source.project,raw)
 const {ctx,check,evidence}=watchSite(source,options.signal)
 const survey=await surveySite(ctx,spec,options)
 check()
 options.onSurvey?.(survey)
 const network=await planRoads(ctx,spec,survey,options)
 check()
 const issues=[...survey.issues,...network.issues]
 const roads=network.roads.map(s=>s.road)
 if(!network.connected&&!issues.some(i=>i.level==='error'))issues.push({level:'error',code:'DISCONNECTED',message:'接点之间没有可用通路，请调整接点或选区'})
 const {lots,placed,shortfall,buildings,issues:findings}=await planLots(ctx,spec,survey,network,options)
 check()
 issues.push(...findings)
 options.onProgress?.('复核工程对象',0,1)
 const staged=stageDistrict(ctx,spec,[...roads,...buildings],issues)
 const points=roads.length?stations(roads[0]):[]
 const focus=points[Math.floor(points.length/2)]
 const marks=focus?[{...focus,name:'规划街区 · '+spec.seed}]:[]
 options.onProgress?.('复核工程对象',1,1)
 check()
 const access=await checkAccess(ctx,spec,staged.items,issues,options)
 check()
 const ready=network.connected&&staged.items.length>0&&!issues.some(i=>i.level==='error')
 return {...staged,spec,marks,network,issues,survey:survey.stats,evidence:evidence(),ready,lots,access,shortfall,placed}
}
