import {generate,type Emit} from '../../engine/index.ts'
import {bounds,hit,touches,type Point,type Project,type Road} from '../model'
import {buildGraph} from '../transport/graph'
import type {DistrictCandidate,DistrictRevision} from '../urban/types'

type Guard=(p:{x:number,z:number})=>boolean
type Difference={id:string,point:Point}

/** Only an alignment change can qualify for a partial update. Retain all
 * traffic rules, crossings, spans and ports, apart from moving a free end
 * inside the editable area. Explicit object locks never use this path. */
function signature(r:Road,fixed:Guard){
 const {points,network,...options}=r
 const {controls,ports,works,...policy}=network!
 const point=(p:Point)=>fixed(p)?p:null
 return JSON.stringify([options,policy,points.map(point),controls.map(point),
  ports.map(p=>p.end==='end'&&!fixed(p)?{...p,x:0,y:0,z:0}:p),works?.filter(fixed)])
}

function topology(roads:Road[],fixed:Guard){
 const graph=buildGraph(roads)
 const nodes=graph.nodes.filter(fixed),ids=new Set(nodes.map(n=>n.id))
 const edges=graph.edges.filter(e=>ids.has(e.from)||ids.has(e.to)).map(e=>
  ids.has(e.from)&&ids.has(e.to)?e:{...e,length:0})
 return JSON.stringify([nodes,edges])
}

/** Compare the actual merged road writes, including supports, air and
 * fixtures, plus each deck's routing attributes. Tile the comparison to
 * avoid retaining the entire district's block stream in memory. */
function physical(before:Road[],after:Road[],site:DistrictCandidate['spec']['area'],fixed:Guard){
 const width=site.maxX-site.minX+1
 for(let start=site.minZ;start<=site.maxZ;start+=32){
  const clip={...site,minZ:start,maxZ:Math.min(start+31,site.maxZ)}
  // generateNetworks consolidates each column by Y before emitting.
  // The low bit distinguishes the surface metadata from its block.
  const pending=new Map<number,{id:string,state:string}>()
  let changed:Difference|undefined
  function draw(roads:Road[],compare:boolean){
   let owner=''
   function visit(x:number,y:number,z:number,state:string,surface:number){
    if(changed||!fixed({x,z}))return
    const key=(((y-site.minY)*32+z-start)*width+x-site.minX)*2+surface
    if(!compare){pending.set(key,{id:owner,state});return}
    const old=pending.get(key)
    if(old?.id!==owner||old.state!==state)changed={id:owner,point:{x,y,z}}
    else pending.delete(key)
   }
   const emit:Emit=(x,y,z,state)=>visit(x,y,z,state,0)
   emit.source=id=>{owner=id}
   emit.roadSurface=q=>{if(fixed(q))visit(q.x,q.y,q.z,JSON.stringify(q),1)}
   generate(roads,emit,clip)
  }
  draw(before,false)
  draw(after,true)
  if(changed)return changed
  for(const [key,{id}] of pending){
   const k=Math.floor(key/2),h=Math.floor(k/width)
   return {id,point:{x:k%width+site.minX,y:Math.floor(h/32)+site.minY,z:h%32+start}}
  }
 }
}

export function regionalStreets(previous:DistrictCandidate,result:DistrictCandidate,edit:DistrictRevision,p:Project){
 const fixed:Guard=({x,z})=>!!(edit.area&&!hit(edit.area,x,z)||edit.lockAreas?.some(b=>hit(b,x,z)))
 const site=previous.spec.area
 function compare(){
  const base=p.objects.filter((o):o is Road=>o.kind==='road'&&!o.hidden&&touches(bounds(o),site))
  const all=(c:DistrictCandidate)=>[...base,...c.items.filter((o):o is Road=>o.kind==='road'&&!o.hidden)]
  const a=all(previous),b=all(result)
  if(topology(a,fixed)!==topology(b,fixed))return false
  return physical(a,b,site,fixed)??true
 }
 let comparison:boolean|Difference|undefined
 return (a:Road,b:Road,point:Point):Difference|undefined=>{
  const fallback={id:a.id,point}
  if(!a.network||!b.network||signature(a,fixed)!==signature(b,fixed))return fallback
  comparison??=compare()
  if(comparison===true)return
  return comparison===false?fallback:comparison
 }
}
