import {affectedIds,lockIds} from '../city/dependencies'
import type {CityLink} from '../city/types'
import {hit,type Bounds} from '../model'
import type {DistrictCandidate,DistrictRevision} from '../urban/types'

const inRange=(b:Bounds,limit:Bounds)=>hit(limit,b.minX,b.minZ)&&hit(limit,b.maxX,b.maxZ)
const touches=(a:Bounds,b:Bounds)=>a.minX<=b.maxX&&a.maxX>=b.minX&&a.minZ<=b.maxZ&&a.maxZ>=b.minZ

/** A read-only forecast from recorded links, before invoking a worker.
 * Overlap means a check is required. Only actual changed writes can prove
 * a lock violation, especially for the empty space around a river. */
export function forecast(c:DistrictCandidate,edit:DistrictRevision){
 const links=c.city!.record.links
 const roots=new Set<string>(edit.removeRoadIds)
 for(const {id} of edit.city?.grades??[])roots.add(id)
 const changes=Object.keys(edit.city?.params??{})
 const river=changes.some(k=>['water','river','minWidth','maxWidth','waterY','depth','source'].includes(k))
 const shore=changes.some(k=>['bank','beach','biomes','waterBiome','bankBiome','hillBiome'].includes(k))
 const roads=changes.some(k=>['boulevard','street','walk'].includes(k))
 const ground=river||changes.includes('hills')
 const lots=new Map(c.lots.map(l=>[l.id,l]))
 const excluded=new Set(edit.excludedLotIds??c.spec.excludedLotIds)
 const old=new Set(c.spec.excludedLotIds)
 const locks=new Set(lockIds(c,edit)),fixed=new Set(edit.lockLotIds??c.lockLotIds)
 const zones=edit.lockAreas??c.lockAreas??[]
 const refit=edit.seed!==undefined&&edit.seed!==c.spec.seed||edit.gap!==undefined&&edit.gap!==c.spec.gap
 const uses=edit.uses??Object.keys(c.placed)
 for(const link of links){
  const {stage,id}=link
  if(stage==='land'&&ground||stage==='banks'&&shore||
     stage==='network'&&(roads||ground)||stage==='finish'&&changes.includes('trees'))roots.add(id)
  const l=link.lot&&lots.get(link.lot)
  if(!l)continue
  if(excluded.has(l.id)!==old.has(l.id))roots.add(id)
  if(!l.use||!uses.includes(l.use)||edit.area&&!touches(l.bounds,edit.area))continue
  if(refit||edit.styles?.[l.use]||edit.counts?.[l.use]!==undefined&&edit.counts[l.use]!==c.spec.counts[l.use])roots.add(id)
 }
 const visit=new Set(affectedIds(links,roots))
 // A grade change or removal can alter the physical merge on the other
 // arms. Include immediate neighbours only, not the entire street graph.
 const junctions=new Set<string>()
 for(const r of c.network.roads)if(roots.has(r.id)){
  junctions.add(r.id)
  for(const id of r.dependsOn){visit.add(id);junctions.add(id)}
 }
 // Also recheck the approach and access roads of changed plots.
 for(const l of links)if(roots.has(l.id)&&l.lot)for(const id of l.needs)visit.add(id)
 const active=links.filter(l=>visit.has(l.id))
 // Vacant plots have no building link. Surface edits and a change to the
 // frontage can still cross their locks, including retained lock boxes.
 for(const l of c.lots){
  if(l.buildingId||l.status==='blocked')continue
  if((fixed.has(l.id)||zones.some(b=>touches(l.bounds,b)))&&
     (ground||shore||changes.includes('trees')||junctions.has(l.roadId)))
   active.push({id:l.id,lot:l.id,stage:'lots',area:l.bounds,needs:[l.roadId]})
 }
 const locked=(l:CityLink)=>locks.has(l.id)||l.lot&&fixed.has(l.lot)||zones.some(b=>touches(l.area,b))
 return {
  all:active.map(l=>l.id),
  locked:active.filter(locked).map(l=>l.id),
  outside:edit.area?active.filter(l=>!inRange(l.area,edit.area!)).map(l=>l.id):[],
  routes:c.city!.routes.filter(r=>r.building&&roots.has(r.building)||r.roads.some(id=>junctions.has(id)||roots.has(id))).length
 }
}
