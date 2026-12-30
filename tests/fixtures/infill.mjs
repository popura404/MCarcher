import {bundle} from '../bundle.mjs'
import {planningContext} from './planning.mjs'

const {fresh,plantDigest,makeBuilding,makeRoad,fillDigest}=bundle(`
 export {fillDigest} from './src/infill/record'
 export {plantDigest} from './src/streets/plan'
 export {fresh} from './src/model'
 export {makeBuilding,makeRoad} from './engine/index.ts'
`)
export function infillSite(era='nineties'){
 const area={minX:-140,maxX:139,minZ:-84,maxZ:83,minY:-64,maxY:319}
 const project=fresh('沿街更新')
 const road=makeRoad('avenue',[-148,147].map(x=>({x,y:64,z:0})),{
  name:'梧桐路',width:9,sidewalk:4,sidewalkProfile:'park',lamps:true,lampSpacing:18})
 const old=makeBuilding('keep',-114,64,-29,{name:'保留住宅',style:'residential',width:17,depth:17,floors:4})
 project.objects.push(road,{...old,locked:true})
 project.zones.push({...area,id:'garden',name:'保留花园',minX:79,maxX:105,minZ:10,maxZ:42})
 const fill={era,roadId:road.id,maxEstates:2,homesPerEstate:6,maxFrontages:4,planting:true}
 const spec={area,fill}
 return {project,area,fill,spec,ctx:planningContext({project})}
}

// Normalize only new objects in synthetic projects. Existing roads and
// retained homes keep their IDs, including references from saved plans.
export function stableDistrict(p,added){
 const names=new Map(added.map(({id},i)=>[id,'block-'+(i+1)]))
 const id=v=>names.get(v)??v
 for(const o of p.objects){
  o.id=id(o.id)
  if(o.binding)o.binding.parentId=id(o.binding.parentId)
  if(o.assembly)for(const k of Object.keys(o.assembly.slots))o.assembly.slots[k]=id(o.assembly.slots[k])
 }
 const byId=new Map(p.objects.map(o=>[o.id,o]))
 for(const r of p.estates??[]){
  for(const k of Object.keys(r.ids))r.ids[k]=id(r.ids[k])
  r.groups=r.groups.map(g=>g.map(id))
  r.wallIds=r.wallIds.map(id)
  r.pathIds=r.pathIds.map(id)
  r.digests=Object.values(r.ids).map(v=>plantDigest(byId.get(v)))
 }
 for(const r of [...p.landscapes??[],...p.streets??[]])for(const link of r.links){
  link.id=id(link.id)
  link.digest=plantDigest(byId.get(link.id))
 }
 for(const r of p.fills??[]){
  r.ids=r.ids.map(id)
  r.digest=fillDigest(p,r)
 }
 return p
}
