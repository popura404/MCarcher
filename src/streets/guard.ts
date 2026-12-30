import type {Project} from '../model'
import {needsStreetReview,reviewStreets,streetReviewError} from './dependencies'
import {needsTreeReview,reviewTreeChanges,treeReviewError} from './tree-review'

export const needsGreenReview=(p:Project,next:Project)=>needsStreetReview(p,next)||needsTreeReview(p,next)

export function reviewGreenery(p:Project,next:Project,signal?:AbortSignal){
 const streets=reviewStreets(p,next,signal)
 const trees=reviewTreeChanges(p,next,signal)
 if(!streets&&!trees)return
 return {streets,trees,problem:streetReviewError(streets)??treeReviewError(trees)}
}

export function assertGreenery(p:Project,next:Project,signal?:AbortSignal){
 const problem=reviewGreenery(p,next,signal)?.problem
 if(problem)throw Error(problem)
}
