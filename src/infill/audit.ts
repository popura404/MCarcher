import type {SamplingContext} from '../agent-sample'
import {auditDistrict} from '../district-audit'
import {affectedBuildings} from '../district-plan'
import {auditEstate} from '../estate/audit'
import {touches} from '../model'
import {auditPark} from '../streets/park'
import {checkChangedAccess} from '../urban/access'
import type {DistrictCandidate,PlanOptions} from '../urban/types'
import type {FillReview} from './types'

/** A nearby curb, or an open gate belonging to a different courtyard,
 * cannot serve as evidence that a home reached its designated exit. */
export async function auditFill(source:SamplingContext,scene:SamplingContext,c:DistrictCandidate,
 review:FillReview,options:PlanOptions){
 const {signal}=options,{issues,access}=c,p=scene.project,old=source.project
 const added=new Set(c.items.map(o=>o.id))
 const affected=new Set(affectedBuildings(old.objects,p.objects,16,scene.index).filter(id=>!added.has(id)))
 const homes=new Set(review.estates.flatMap(r=>r.groups.flat()))
 const targets=new Map(review.parcels.flatMap(parcel=>parcel.ids.map(id=>[id,parcel.roadId] as const)))
 const ids=c.items.filter(o=>o.kind==='building'&&!homes.has(o.id)).map(o=>o.id)
 if(affected.size)await checkChangedAccess(source,p.objects,issues,{signal},affected)
 for(let i=0;i<ids.length;i+=4){
  const group=ids.slice(i,i+4)
  const result=await auditDistrict(scene,{ids:group,radius:12,includePath:true},signal)
  for(const b of result.buildings){
   access.buildings.push(b)
   access.checked++
   const target=targets.get(b.id)
   if(target&&b.status==='pass'&&b.roadId===target&&
    b.entries?.every(e=>!e.required||e.status==='pass'&&e.roadId===target)!==false)access.passed++
   else{
    access.failed++
    issues.push({code:'FILL_ENTRY',id:b.id,level:'error',message:'沿街住宅或商铺未能逐门接入指定人行道，请检查路灯、净空与入口'})
   }
  }
  if(!result.complete||result.buildings.length!==group.length)
   issues.push({code:'FILL_ACCESS',level:'error',message:'未能完整核实沿街入口，请缩小范围'})
 }
 for(const r of p.estates??[]){
  const fresh=review.estates.includes(r)
  if(!fresh&&!touches(r.spec.area,c.spec.area)&&!r.groups.flat().some(id=>affected.has(id)))continue
  const audit=await auditEstate(p,r,signal)
  if(fresh){
   access.buildings.push(...audit.access.buildings)
   for(const k of ['checked','passed','failed','unknown','incomplete','notApplicable'] as const)access[k]+=audit.access[k]
  }
  if(!audit.complete||audit.access.passed!==r.spec.counts.residential||audit.gates.some(g=>g.required&&g.status!=='pass')){
   issues.push({code:'FILL_GATE',level:'error',message:'小区 '+r.spec.estate.key+' 未通过院门到指定道路的完整复核'})
   issues.push(...audit.issues)
  }
 }
 for(const r of review.landscapes)try{auditPark(p,r.spec,r.area,signal)}catch(e){
  signal?.throwIfAborted()
  issues.push({code:'FILL_PATH',level:'error',message:e instanceof Error?e.message:'园路通行未通过'})
 }
 if(access.passed!==review.estimate.buildings)
  issues.push({code:'FILL_ACCESS',level:'error',message:'仍有新增楼栋未通过步行通达复核'})
}
