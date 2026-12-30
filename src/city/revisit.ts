import {districtCandidate} from '../district-candidate'
import {bounds,center,fresh,type Bounds,type Item,type Project,type Road} from '../model'
import type {SamplingContext} from '../agent-sample'
import {findEstate} from '../estate/spec'
import {sourceStamp} from '../urban/snapshot'
import type {DistrictCandidate,DistrictSpec,SurveyStats} from '../urban/types'
import {citySource} from './spec'
import type {CityDistrict,CityRecord,CityRevision} from './types'

/** File encoding moves some buffers to a separate table. Sort property
 * names so the decoded data, not the order of insertion, defines identity. */
function canonical(v:unknown):unknown{
 if(!v||typeof v!=='object'||ArrayBuffer.isView(v))return v
 if(Array.isArray(v))return v.map(canonical)
 const o=v as Record<string,unknown>
 return Object.fromEntries(Object.keys(o).sort().map(k=>[k,canonical(o[k])]))
}
export function objectDigest(o:Item){
 return sourceStamp({...fresh(),objects:[canonical(o) as Item]})
}
export function saveRecord(c:DistrictCandidate,p:Project):CityRecord{
 const {revisit,...spec}=c.city!.record.spec
 const defaults=c.layoutDefaults??{gap:spec.gap,seed:spec.seed}
 const previous=revisit?findPlan(p,revisit):undefined
 const saved=new Map(previous?.links.map((l,i)=>[l.id,previous.digests![i]]))
 const current=new Map(p.objects.map(o=>[o.id,o]))
 // Only update the fingerprint for untouched objects. Preserved overrides
 // must remain protected when the author opens the project again.
 const digests=c.items.map(o=>{
  const before=current.get(o.id),stamp=saved.get(o.id)
  return before&&stamp&&objectDigest(before)!==stamp?stamp:objectDigest(o)
 })
 return {...c.city!.record,spec,defaults,digests,
  parcels:c.lots.map(({local,...lot})=>lot)}
}
export function findPlan(p:Project,id:string){
 const plan=p.cityPlans?.find(r=>r.links[0]?.id===id)
 if(!plan?.parcels||!plan.digests)throw Error('找不到这次已确认规划或原工程缺少地块明细，请从原场地另行规划')
 return plan
}

/** A client can identify a saved project area but cannot inject the list
 * of old IDs to replace, change its extent or replay a validation token. */
export function revisitSpec(p:Project,id:string,area?:Bounds){
 const {spec}=findPlan(p,id)
 if(area&&Object.entries(spec.area).some(([k,n])=>area[k as keyof Bounds]!==n))
  throw Error('重新勘测必须使用原街区的完整范围')
 const city={...spec.city}
 if(city.source){
  const now=p.objects.find(o=>o.id===city.source!.id)
  if(now?.kind!=='terrain'||!now.nature||now.hidden)throw Error('请先恢复已确认街区的原地层来源')
  city.source=citySource(now)
 }
 return {...spec,city,revisit:id}
}

export function savedCities(p:Project){
 return p.cityPlans?.filter(r=>r.parcels&&r.digests).slice(-16).map(r=>({
  revisit:r.links[0].id,area:r.spec.area,seed:r.spec.seed,objects:r.links.length
 }))
}

export function baseItems(p:Project,spec:DistrictSpec){
 if(spec.landscape){
  const record=p.landscapes?.find(r=>r.spec.key===spec.landscape!.key)
  const owned=new Set(record?.links.map(l=>l.id))
  return p.objects.filter(o=>!owned.has(o.id))
 }
 if(spec.street){
  const id=spec.street.roadId,old=p.streets?.find(r=>r.spec.roadId===id)
  const owned=new Set(old?.links.map(l=>l.id))
  return p.objects.filter(o=>o.id!==id&&!owned.has(o.id))
 }
 if(!spec.revisit)return p.objects
 const ids=new Set(spec.estate?Object.values(findEstate(p,spec.revisit).ids):findPlan(p,spec.revisit).links.map(l=>l.id))
 return p.objects.filter(o=>!ids.has(o.id))
}
export function proposedStreet(p:Project,items:Item[],deleted:string[]){
  const next=new Map(items.map(o=>[o.id,o])),removed=new Set(deleted)
  const result:Item[]=[]
  for(const o of p.objects){
   if(!removed.has(o.id))result.push(next.get(o.id)??o)
   next.delete(o.id)
  }
  return [...result,...next.values()]
}
// Only the suffix of the original numbered homes may be removed. Never
// infer deletions from a partial preview, a missing item or the diff.
export function withdrawnHomes(p:Project,s:DistrictSpec){
 return s.estate&&s.revisit?findEstate(p,s.revisit).groups.flat().slice(s.counts.residential):[]
}
export function proposedItems(p:Project,c:DistrictCandidate,items=c.items){
 if(c.spec.fill?.mode==='replay'){
  const record=p.fills?.find(r=>r.ids[0]===c.spec.fill!.from)
  if(!record)throw Error('找不到已确认的自动填充记录')
  const ids=new Set(record.ids)
  return [...p.objects.filter(o=>!ids.has(o.id)),...items]
 }
 if(c.landscape)return proposedStreet(p,items,c.landscape.removed)
 if(c.street)return proposedStreet(p,items,c.street.removed)
 if(!c.spec.revisit)return [...p.objects,...items]
 if(c.spec.estate){
  return proposedStreet(p,items,[...withdrawnHomes(p,c.spec),...c.estate?.plants?.removed??[]])
 }
 const plan=findPlan(p,c.spec.revisit)
 const ids=new Set(plan.links.map(l=>l.id))
 const at=p.objects.findIndex(o=>ids.has(o.id))
 if(at<0)throw Error('已确认街区已移除，请检查原工程')
 return [...p.objects.slice(0,at),...items,...p.objects.slice(at).filter(o=>!ids.has(o.id))]
}

export function revisit(ctx:SamplingContext,spec:CityDistrict,revision?:CityRevision){
 const p=ctx.project
 if(!spec.revisit)return {original:ctx,revision,protectedItems:[] as Item[]}
 const r=findPlan(p,spec.revisit)
 const byId=new Map(p.objects.map(o=>[o.id,o]))
 const items=r.links.map(({id})=>{
  const o=byId.get(id)
  if(!o||o.hidden||o.locked||o.manual)throw Error('原规划对象 '+id+' 已删除、隐藏、锁定或手工拆分。请先核对改动，原工程保持不变')
  return o
 })
 // Keep the stacking order of disjoint later objects. A later overlapping
 // layer would reverse the reviewed precedence and needs explicit review.
 const owned=new Set(items)
 const order=p.objects.filter(o=>owned.has(o))
 if(items.some((o,i)=>order[i]!==o))throw Error('已确认街区的图层顺序已改变，请先核对工程顺序')
 for(const o of p.objects.slice(p.objects.indexOf(items[0]))){
  if(owned.has(o)||o.hidden)continue
  const b=bounds(o),a=spec.area
  if(b.minX<=a.maxX&&b.maxX>=a.minX&&b.minZ<=a.maxZ&&b.maxZ>=a.minZ)
   throw Error('后添加的「'+o.name+'」与原街区有重叠，需先核对覆盖顺序。手工图层将保留在原工程')
 }
 const protectedItems=items.filter((o,i)=>r.digests![i]!==objectDigest(o))
 const original=districtCandidate(ctx,baseItems(p,spec))
 if(revision)return {original,revision,protectedItems}
 const settings=new Map(r.local.map(l=>[l.id,l.local]))
 const lots=r.parcels!.map(l=>settings.has(l.id)?{...l,local:settings.get(l.id)}:l)
 const roads=items.filter((o):o is Road=>o.kind==='road')
 const survey:SurveyStats={chunks:0,unknown:0,water:0,buffer:0,protected:0,reserved:0,available:0}
 const placed={warehouse:0,residential:0,shop:0}
 for(const o of items)if(o.kind==='building')placed[o.style]++
 const previous:DistrictCandidate={spec:r.spec,items,lots,layoutDefaults:r.defaults,
  ids:Object.fromEntries(items.map(o=>[o.id,o.id])),placed,
  shortfall:{warehouse:0,residential:0,shop:0},marks:[],batches:[],issues:[],survey,
  // A saved record has neither live evidence nor a ready candidate.
  ready:false,evidence:[],access:{buildings:[],checked:0,passed:0,unknown:0,failed:0,incomplete:0,notApplicable:0},
  city:{record:r,requests:[],routes:[],layers:[],scores:[],before:survey,locks:[]},
  network:{roads:roads.map(road=>({road,id:road.id,grade:0,role:'branch',dependsOn:[]})),
   connected:false,issues:[],deadEnds:[],joins:[]}}
 return {original,protectedItems,revision:{previous,edit:{uses:[]},reopening:true} as CityRevision}
}

export function guardManual(c:DistrictCandidate,protectedItems:Item[]){
 const next=new Map(c.items.map(o=>[o.id,o]))
 for(const o of protectedItems){
  const n=next.get(o.id)
  if(n&&objectDigest(n)===objectDigest(o))continue
  c.ready=false
  c.issues.push({code:'CITY_MANUAL',stage:'finish',level:'error',id:o.id,point:center(bounds(o)),
   message:'方案会覆盖已确认后的手工修改「'+o.name+'」',suggestion:'请保留原物件，或另存副本后再调整相关范围'})
 }
}
