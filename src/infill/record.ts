import {objectDigest} from '../city/revisit'
import {provenance} from '../estate/spec'
import {fresh,type Bounds,type Project} from '../model'
import {sourceStamp} from '../urban/snapshot'
import type {DistrictCandidate} from '../urban/types'
import {fillSettings} from './spec'
import type {FillRecord} from './types'

const token=(v:unknown):v is string=>typeof v==='string'&&/^[-.\w]{1,128}$/.test(v)
const fields=['version','area','seed','keepIds','noBuild','fill','ids','digest']

/** A hand-edited or damaged project must remain readable. Whether its
 * construction still matches the saved batch is checked only for replay. */
export function validateFills(project:Project,box:(raw:unknown,label:string)=>Bounds){
 const fail=():never=>{throw Error('自动填充记录格式、范围或物件归属无效')}
 if(!Array.isArray(project.fills)||project.fills.length>1024)return fail()
 const seen=new Set<string>()
 for(const r of project.fills){
  if(r?.parameterPack!==undefined)provenance(r.parameterPack)
  if(!r||r.version!==1||Object.keys(r).length!==fields.length+(r.parameterPack?1:0)||!fields.every(k=>Object.hasOwn(r,k))||
   !Number.isInteger(r.seed)||r.seed<0||r.seed>2147483647||!Array.isArray(r.keepIds)||r.keepIds.length>512||
   !r.keepIds.every(token)||new Set(r.keepIds).size!==r.keepIds.length||!Array.isArray(r.noBuild)||r.noBuild.length>64||
   !Array.isArray(r.ids)||!r.ids.length||r.ids.length>4096||typeof r.digest!=='string'||
   !/^[a-f0-9]{1,8}-[a-f0-9]{1,8}$/.test(r.digest))fail()
  const area=box(r.area,'填充范围'),w=area.maxX-area.minX+1,d=area.maxZ-area.minZ+1
  if(w>1024||d>1024||w*d>393216)fail()
  for(const b of r.noBuild)box(b,'填充禁建区')
  const saved=fillSettings(r.fill)
  if(!Object.keys(saved).every(k=>Object.hasOwn(r.fill,k)))fail()
  for(const id of r.ids){
   if(!token(id)||seen.has(id)||seen.size>=65536)fail()
   seen.add(id)
  }
 }
}

export function findFill(p:Project,id:string){
 const record=p.fills?.find(r=>r.ids[0]===id)
 if(!record)throw Error('找不到已确认的自动填充记录，请核对编号')
 return record
}

export function savedFills(p:Project){
 return p.fills?.slice(-16).map(r=>({from:r.ids[0],area:r.area,seed:r.seed,fill:r.fill,objects:r.ids.length,
  ...(r.parameterPack?{parameterPack:r.parameterPack}:{})}))
}

// Derive ownership from the reviewed IDs, never from a caller's bounds.
// Include the record bindings so replacing an estate or a planting plan
// cannot silently detach another parcel in the read-only preview.
function owned(p:Project,ids:Set<string>){
 const objects=p.objects.filter(o=>ids.has(o.id))
 const estates=p.estates?.filter(r=>Object.values(r.ids).some(id=>ids.has(id)))??[]
 const streets=p.streets?.filter(r=>r.links.some(l=>ids.has(l.id)))??[]
 const landscapes=p.landscapes?.filter(r=>r.links.some(l=>ids.has(l.id)))??[]
 return {objects,estates,streets,landscapes}
}
export function fillDigest(project:Project,record:Omit<FillRecord,'digest'>){
 const {objects,estates,streets,landscapes}=owned(project,new Set(record.ids))
 const {area,seed,keepIds,noBuild,fill,ids}=record
 return sourceStamp(fresh(),[project.ground,area,seed,keepIds,noBuild,fill,ids,objects.map(objectDigest),estates,streets,landscapes,
  ...record.parameterPack?[record.parameterPack]:[]])
}

export function saveFill(next:Project,candidate:DistrictCandidate):FillRecord{
 const {area,seed,noBuild,keepIds}=candidate.spec,{from,mode,...fill}=candidate.spec.fill!
 const record={version:1 as const,area,seed,noBuild,keepIds,fill,ids:candidate.items.map(o=>o.id),
  ...candidate.spec.parameterPack?{parameterPack:candidate.spec.parameterPack}:{}}
 return {...record,digest:fillDigest(next,record)}
}

export function replaySource(project:Project,from:string):Project{
 const record=findFill(project,from),ids=new Set(record.ids)
 const {objects,estates,streets,landscapes}=owned(project,ids)
 const altered=objects.find(o=>o.locked||o.manual||o.hidden)
 if(altered)throw Error('填充对象已锁定、手改或隐藏 '+altered.id+'，请改用「只补空地」')
 if(objects.length!==ids.size||record.digest!==fillDigest(project,record))
  throw Error('已确认填充的物件、顺序或归属已变化，不能重放整批。请改用「只补空地」')
 return {...project,objects:project.objects.filter(o=>!ids.has(o.id)),
  estates:project.estates?.filter(r=>!estates.includes(r)),
  streets:project.streets?.filter(r=>!streets.includes(r)),
  landscapes:project.landscapes?.filter(r=>!landscapes.includes(r)),
  fills:project.fills?.filter(r=>r!==record)}
}
