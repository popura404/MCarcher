import type {SamplingContext} from '../agent-sample'
import {hit} from '../model'
import {readGrid} from '../terrain/inspect'
import type {PlanOptions,Survey} from '../urban/types'
import type {CityDistrict} from './types'

export interface Relief {
 height:Int16Array
 depth:Uint16Array
 mask:Uint8Array
}
export type Comparison={original:Relief,design:Relief}

/** Derived display buffers only, never part of a project or a remote
 * response. Heights and water depth are sampled from the actual stack. */
export async function relief(ctx:SamplingContext,spec:CityDistrict,survey:Survey,options:PlanOptions):Promise<Relief>{
 const {area:a}=spec
 const grid=await readGrid(ctx,a,options)
 const n=(a.maxX-a.minX+1)*(a.maxZ-a.minZ+1)
 const height=new Int16Array(n),depth=new Uint16Array(n),mask=new Uint8Array(n)
 for(let z=a.minZ,i=0;z<=a.maxZ;z++){
  options.signal?.throwIfAborted()
  for(let x=a.minX;x<=a.maxX;x++,i++){
   const q=survey.at(x,z),data=grid.column(x,z)
   height[i]=data.ground??q.y??ctx.project.ground
   depth[i]=data.depth
   mask[i]=q.y===null||data.unknown?1:q.water?2:q.buffer?3:q.blocked?4:0
   if(data.vegetation)mask[i]|=8
  }
 }
 for(const o of ctx.project.objects)if(o.kind==='terrain'&&o.nature?.operation==='shore'&&!o.hidden){
  for(const {cx,cz,columns} of o.nature.chunks)for(let i=0;i<256;i++)if(columns[i]!==columns[i+1]){
   const x=cx*16+(i&15),z=cz*16+(i>>4)
   if(hit(a,x,z))mask[(z-a.minZ)*(a.maxX-a.minX+1)+x-a.minX]|=16
  }
 }
 return {height,depth,mask}
}
