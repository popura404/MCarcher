import {bounds,touches,type Project,type Road} from '../model'
import type {TerrainGrid} from '../terrain/types'
import {buildingAccess} from './graph-entry'
import {routeSite} from './graph-site'
import {buildGraph} from './graph-topology'
import {search} from './graph-search'
import type {NetworkGraph,RouteReport,RouteRequest} from './types'

export {ACCESS_MATRIX,accessRule,type AccessRule} from './graph-access'
export {buildGraph}
const visible=(p:Project)=>p.objects.filter((o):o is Road=>o.kind==='road'&&!o.hidden)

export function checkRoutes(project:Project,grid:TerrainGrid,routes:readonly RouteRequest[],graph?:NetworkGraph):RouteReport[]{
 if(!routes.length)return []
 const site=routeSite(project,grid,graph??buildGraph(visible(project)))
 return routes.map(r=>search(site,r))
}

/** Include entrances whose actual approach uses an edited street and those
 * whose longer authorised route traverses it, even if a detour exists. */
export function affectedEntrancesByRoad(project:Project,grid:TerrainGrid,removed:readonly string[],routes:readonly RouteRequest[]=[]):Map<string,string[]>{
 const ids=new Set(removed)
 const roads=visible(project)
 if(!roads.some(r=>ids.has(r.id)))return new Map()
 const result=new Map<string,Set<string>>(),site=routeSite(project,grid,buildGraph(roads))
 const note=(id:string,entry:string)=>{
  if(!ids.has(id))return
  let set=result.get(id)
  if(!set)result.set(id,set=new Set())
  set.add(entry)
 }
 for(const b of project.objects){
  if(b.kind!=='building'||b.hidden||!touches(bounds(b),grid.area))continue
  const modes=b.style==='warehouse'?['walk','freight'] as const:['walk'] as const
  for(const mode of modes)for(const c of buildingAccess(site,b,mode).choices)note(c.roadId,b.id)
 }
 // A tracked journey can pass over another changed road far outside the
 // entrance radius. Index every road it used, including intermediate legs.
 for(const r of routes)if(r.building)for(const id of search(site,r).roads)note(id,r.building)
 return new Map([...result].map(([id,entries])=>[id,[...entries]]))
}

export function affectedEntrances(project:Project,grid:TerrainGrid,removed:readonly string[],routes:readonly RouteRequest[]=[]):string[]{
 return [...new Set([...affectedEntrancesByRoad(project,grid,removed,routes).values()].flat())]
}
