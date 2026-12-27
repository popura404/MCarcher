import type {Coord} from '../../world/index.cjs'
import type {Project} from '../model'
import type {SamplingContext} from '../agent-sample'
import type {DistrictCandidate,DistrictRevision,DistrictSpec} from '../urban/types'
import type {StylePreview,StyleRequest} from '../styles/types'

export type Batch=Awaited<ReturnType<SamplingContext['readChunks']>>
export type Operation=
 | {kind:'plan',spec:DistrictSpec}
 | {kind:'revise',previous:DistrictCandidate,edit:DistrictRevision}
 | {kind:'style',request:StyleRequest}
 | {kind:'verify',evidence:DistrictCandidate['evidence']}
export type Start={kind:'start',project:Project,world:SamplingContext['world'],op:Operation}
export type Request=Start|{kind:'chunks',id:number,chunks:Batch}
export type Completion=
 | {kind:'result',candidate:DistrictCandidate}
 | {kind:'style',preview:StylePreview}
 | {kind:'verified'}
export type Response=Completion
 | {kind:'read',id:number,coords:Coord[],detail:boolean}
 | {kind:'progress',stage:string,done:number,total:number}
 | {kind:'survey',mask:Uint8Array}
 | {kind:'error',message:string}
