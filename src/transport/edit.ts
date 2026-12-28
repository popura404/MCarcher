import {gradedRoad,regrade,resample,sectionWidth,validateNetworkRoad} from '../../engine/graded.ts'
import type {Point,Road} from '../../engine/model.ts'
import type {RoadOptions} from '../../engine/road-types.ts'
import {valid,type Item,type Project} from '../model'
import {paintStyle,styleMaterialIssues} from '../styles/paint'
import {resolveStyle} from '../styles/presets'
import type {RoadDraft} from './request'

export const samePoint=(a:Point,b:Point)=>a.x===b.x&&a.z===b.z&&a.y===b.y
export function applyPalette(p:Project,road:Road,style?:RoadOptions['style']){
 if(!style)return road
 const preset=resolveStyle(p,style)
 if(!preset.appliesTo.includes('road'))throw Error('该风格没有道路配色')
 const problems=styleMaterialIssues(p,{...preset,building:undefined})
 if(problems.length)throw Error(problems[0].message)
 return paintStyle(road,preset) as Road
}
/** Editable values only. Never take generated columns, sampled geometry,
 * attachment flags, object IDs or a cached budget from an outside client. */
export function roadSettings(r:Road):RoadOptions{
 const {network,name,material,sidewalkMaterial,markingMaterial,lampMaterial,poleMaterial,plinthMaterial,
   markings,lamps,lampSpacing,clearance,foundation}=r
 const {version,controls,works,grade,...settings}=network!
 return {...settings,name,material,sidewalkMaterial,markingMaterial,lampMaterial,poleMaterial,plinthMaterial,
  markings,lamps,lampSpacing,clearance,foundation}
}
export function draftRoad(p:Project,input:RoadDraft){
 const {id,grade,options,controls,reset,replace,ends,endLayers}=input
 const old=p.objects.find(o=>o.id===id)
 if(old&&!replace)throw Error('道路编号已被占用 '+id)
 if(replace&&(old?.kind!=='road'||old.hidden||old.locked))throw Error('请先显示并解锁目标道路 '+id)
 let prior:RoadOptions={}
 let points=controls
 if(old?.kind==='road'){
  let r=regrade(old,grade,reset)
  if(controls&&(!options?.shape||options.shape===r.network!.shape))r=resample(r,controls)
  prior=roadSettings(r)
  if(options?.shape&&options.shape!==prior.shape){
   delete prior.ports;delete prior.radius
  }
  if(options?.layer!==undefined&&options.layer!==prior.layer)
   prior.ports=prior.ports?.map(v=>v.layer===prior.layer?{...v,layer:options.layer!}:v)
  points??=r.network!.controls
 }
 const road=gradedRoad(id,points!,grade,{...prior,...options})
 const n=road.network!
 if(ends||endLayers){
  if(samePoint(road.points[0],road.points.at(-1)!))throw Error('闭环道路没有端头')
  for(const [i,p] of [road.points[0],road.points.at(-1)!].entries()){
   const port=n.ports.find(v=>samePoint(p,v))!
   if(ends)port.end=ends[i]
   if(endLayers)port.layer=endLayers[i]
  }
 }
 validateNetworkRoad(road)
 const result=applyPalette(p,road,options?.style)
 valid(result)
 return result
}
export function replaceRoads(p:Project,roads:Road[],remove:string[]){
 const excluded=new Set(remove),byId=new Map(roads.map(o=>[o.id,o]))
 if(byId.size!==roads.length||roads.some(r=>excluded.has(r.id)))throw Error('路网重复编辑')
 const objects:Item[]=[]
 for(const o of p.objects){
  const r=byId.get(o.id)
  if(r||excluded.has(o.id)){
   if(o.kind!=='road'||o.locked||o.hidden)throw Error('对象不可替换 '+o.id)
   if(r){objects.push(o.manual?{...r,manual:true}:r);byId.delete(o.id)}
  }else objects.push(o)
 }
 return {...p,objects:[...objects,...byId.values()]}
}
export function totalWidth(r?:Road){
 return r?.network?sectionWidth(r.network.section):r?r.width+2*r.sidewalk:0
}
