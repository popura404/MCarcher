import type {SamplingContext} from '../agent-sample'
import type {Bounds,Point} from '../model'
import {readGrid} from '../terrain/inspect'
import type {PlanIssue,PlanOptions,Survey,Zoning} from '../urban/types'
import {existingChannel} from './land-channel'
import {cityStreets} from './layout-grid'
import type {CityDistrict,CityRevision} from './types'

type Side=1|-1
export type StreetFrame={side:Side,north:string,south:string,world:(p:Point)=>Point}

/** Work in quarter turns, never reflections. This preserves lane order
 * and bridge chainage. The actual road rasterizer, parcels, protection
 * masks and final audits all stay in world coordinates. */
function rotated(spec:CityDistrict,survey:Survey,side:Side){
 const local=({x,y,z}:Point)=>({x:-side*z||0,y,z:side*x||0})
 const world=({x,y,z}:Point)=>({x:side*z||0,y,z:-side*x||0})
 function box(b:Bounds){
  const x1=-side*b.minZ,x2=-side*b.maxZ,z1=side*b.minX,z2=side*b.maxX
  return {...b,minX:Math.min(x1,x2)||0,maxX:Math.max(x1,x2)||0,minZ:Math.min(z1,z2)||0,maxZ:Math.max(z1,z2)||0}
 }
 const directions=side===1?
  {north:'east',east:'south',south:'west',west:'north'} as const:
  {north:'west',west:'south',south:'east',east:'north'} as const
 const zoning:Zoning={}
 for(const k of ['residential','warehouse','shop'] as const){
  const zone=spec.zoning?.[k]
  if(zone)zoning[k]=zone==='any'||zone==='main'?zone:directions[zone]
 }
 const connections=spec.connections.map(p=>({...p,...local(p)}))
 const transformed={...spec,area:box(spec.area),noBuild:spec.noBuild.map(box),connections,zoning}
 const view:Survey={...survey,at:(x,z)=>survey.at(side*z,-side*x)}
 const frame:StreetFrame={side,world,north:side===1?'西':'东',south:side===1?'东':'西'}
 return {transformed,view,frame}
}

async function banks(ctx:SamplingContext,spec:CityDistrict,survey:Survey,options:PlanOptions,revision?:CityRevision):Promise<Side[]>{
 if(spec.city.water!=='existing')return []
 const a=spec.area
 let north=false,south=false
 for(let x=a.minX;x<=a.maxX;x++){
  north||=survey.at(x,a.minZ).water
  south||=survey.at(x,a.maxZ).water
 }
 if(!north||!south)return []
 // Two isolated pools touching opposite boundaries are insufficient.
 // Choose the same connected water body as the shoreline and water audit.
 const {path}=existingChannel(await readGrid(ctx,a,options,1),options)
 const first=path[0],last=path.at(-1)
 if(!last||first.z!==a.minZ||last.z!==a.maxZ||first.x===a.minX&&last.x===a.maxX)return []
 const prior=revision?.previous
 if(prior?.spec.city?.water==='existing'){
  const axis=prior.network?.roads.find(r=>/^city-collector(?:-\d+)?$/.test(r.id))?.road.points
  if(axis&&axis[0].x!==axis.at(-1)!.x)return [axis[0].x<axis.at(-1)!.x?1:-1]
 }
 // Prefer the bank with more external contacts. For a tie, reserve the
 // wider bank for construction. Retrying the other side is bounded.
 let balance=0
 for(const p of spec.connections){
  const q=path.reduce((a,b)=>Math.abs(b.z-p.z)<Math.abs(a.z-p.z)?b:a)
  balance+=Math.sign(p.x-q.x)
 }
 if(!balance)balance=path.reduce((n,p)=>n+a.minX+a.maxX-2*p.x,0)
 return balance>=0?[1,-1]:[-1,1]
}

export async function alignedStreets(ctx:SamplingContext,spec:CityDistrict,survey:Survey,variant:number,
 issues:PlanIssue[],options:PlanOptions,revision?:CityRevision){
 const sides=await banks(ctx,spec,survey,options,revision)
 if(!sides.length)return cityStreets(ctx.project,spec,survey,variant,issues)
 let rejected:PlanIssue[]|undefined
 for(const side of sides){
  options.signal?.throwIfAborted()
  const {transformed,view,frame}=rotated(spec,survey,side)
  const attempt:PlanIssue[]=[]
  const network=cityStreets(ctx.project,transformed,view,variant,attempt,frame)
  for(const issue of attempt)if(issue.point)issue.point=frame.world(issue.point)
  if(!network||attempt.some(i=>i.level==='error')){
   rejected??=attempt
   continue
  }
  issues.push(...attempt)
  for(const q of network.routes){q.from=frame.world(q.from);q.to=frame.world(q.to)}
  for(const f of network.fronts.values())f.landing=frame.world(f.landing)
  network.hub=frame.world(network.hub)
  network.walkway.to=frame.world(network.walkway.to)
  return network
 }
 issues.push(...rejected??[])
}
