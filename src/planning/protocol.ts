import type {Coord} from '../../world/index.cjs'
import type {Project} from '../model'
import type {SamplingContext} from '../agent-sample'
import type {DistrictCandidate,DistrictSpec} from '../urban/types'

export type Batch=Awaited<ReturnType<SamplingContext['readChunks']>>
export type Operation={kind:'plan',spec:DistrictSpec}|{kind:'verify',evidence:DistrictCandidate['evidence']}
export type Start={kind:'start',project:Project,world:SamplingContext['world'],op:Operation}
export type Request=Start|{kind:'chunks',id:number,chunks:Batch}
export type Response=
 | {kind:'read',id:number,coords:Coord[],detail:boolean}
 | {kind:'progress',stage:string,done:number,total:number}
 | {kind:'result',candidate:DistrictCandidate}
 | {kind:'survey',mask:Uint8Array}
 | {kind:'verified'}
 | {kind:'error',message:string}
