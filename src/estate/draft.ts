import type {Project} from '../model'
import {assertGreenery,needsGreenReview,reviewGreenery} from '../streets/guard'
import type {SamplingContext} from '../agent-sample'
import {assertLinkedSupport} from '../district-plan'
import {checkChangedSupport,needsSupportReview} from '../entrance-site'
import {needsEstateRoadReview,reviewEstateRoads,roadReviewError,type EstateRoadReview} from './road-review'

type Summary=Omit<EstateRoadReview,'affectedIds'>

// A flag is a visible reminder, never a substitute for a fresh gate check.
// Only an exact, explicitly confirmed candidate may introduce the flag.
export function reviewedDraft(next:Project,review?:Summary,confirmed=false):Project{
 if(!review)return next
 const blocked=roadReviewError(review)
 if(blocked&&!(confirmed&&review.mayConfirmClosure))throw Error(blocked)
 const closed=new Set(confirmed?review.closureKeys:[]),passed=new Set(review.passedKeys)
 if(!closed.size&&!next.estates?.some(r=>r.pendingClosure&&passed.has(r.spec.estate.key)))return next
 return {...next,estates:next.estates?.map(r=>{
  if(closed.has(r.spec.estate.key))return {...r,pendingClosure:true as const}
  if(!r.pendingClosure||!passed.has(r.spec.estate.key))return r
  const {pendingClosure,...rest}=r
  return rest
 })}
}

// Edits that bypass the proposal worker (brush, selection, deletion, etc.)
// must check the same final scene before changing history or the revision.
export function needsDraftReview(p:Project,next:Project){
 return needsEstateRoadReview(p,next.objects,next)||needsSupportReview(p,next.objects,next)||needsGreenReview(p,next)
}
export async function reviewDraft(p:Project,next:Project,scene:()=>SamplingContext,signal?:AbortSignal){
 signal?.throwIfAborted()
 checkChangedSupport(p,next.objects,next)
 assertGreenery(p,next,signal)
 if(p.world&&needsSupportReview(p,next.objects,next))await assertLinkedSupport(scene(),p.objects,signal,p)
 return reviewEstateRoads(p,next.objects,signal,next)
}

// A local replan can replace an entire record. Review a restored snapshot
// against its own ownership, never against the layout it just superseded.
export async function historyWarning(p:Project,next:Project,signal?:AbortSignal){
 const green=reviewGreenery(p,next,signal)
 if(!next.estates?.length)return green?.problem
 const review=await reviewEstateRoads({...p,estates:next.estates},next.objects,signal,next)
 return roadReviewError(review)??green?.problem
}
