import type {Coord} from '../../world/index.cjs'
import type {NetworkReview,NetworkSpec} from '../transport/request'
import type {NatureRequest,NaturePreview} from '../terrain/plan'
import type {Inspection,InspectionResult,TerrainRaster} from '../terrain/inspect'
import type {Project,Bounds} from '../model'
import type {SamplingContext} from '../agent-sample'
import type {DistrictCandidate,DistrictRevision,DistrictSpec} from '../urban/types'
import type {StylePreview,StyleRequest} from '../styles/types'

export type Batch=Awaited<ReturnType<SamplingContext['readChunks']>>
export type Operation=
 | {kind:'network',spec:NetworkSpec}
 | {kind:'nature',request:NatureRequest,y?:number,before?:Bounds}
 | {kind:'terrain-inspect',area:Bounds,inspect:Inspection,candidate?:NaturePreview}
 | {kind:'plan',spec:DistrictSpec}
 | {kind:'revise',previous:DistrictCandidate,edit:DistrictRevision}
 | {kind:'style',request:StyleRequest}
 | {kind:'verify',evidence:DistrictCandidate['evidence']}
export type Start={kind:'start',project:Project,world:SamplingContext['world'],op:Operation,packs?:import('../../world/packs.cjs').Pack[]}
export type Request=Start|{kind:'chunks',id:number,chunks:Batch}
export type Completion=
 | {kind:'network',preview:NetworkReview}
 | {kind:'nature',preview:NaturePreview,before?:TerrainRaster,after?:TerrainRaster}
 | {kind:'terrain-inspect',view:InspectionResult}
 | {kind:'result',candidate:DistrictCandidate}
 | {kind:'style',preview:StylePreview}
 | {kind:'verified'}
export type Response=Completion
 | {kind:'read',id:number,coords:Coord[],detail:boolean}
 | {kind:'progress',stage:string,done:number,total:number}
 | {kind:'survey',mask:Uint8Array}
 | {kind:'error',message:string}
