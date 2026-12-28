import {chainage} from '../../engine/graded.ts'
import {cleanName} from '../design-limits'
import {bounds,touches,type Project,type Road} from '../model'
import {totalWidth} from './edit'
import {ACCESS_MATRIX} from './graph-access'
import type {NetworkReview} from './request'

type Topic='roads'|'nodes'|'edges'|'issues'|'profile'|'path'|'controls'|'spans'|'ports'|'section'|'turns'|'crossings'
type Query={topic?:Topic,roadId?:string,routeId?:string,grade?:string,layer?:number,limit?:number,offset?:number}
function summary(o:Road){
 const n=o.network
 return {id:o.id,name:cleanName(o.name),grade:n?.grade??null,layer:n?.layer??0,shape:n?.shape??'line',length:chainage(o),
  direction:n?.direction,connector:n?.connector,vehicles:n?.vehicles,pedestrians:n?.pedestrians,freight:n?.freight,
  style:n?.style,width:totalWidth(o),material:o.material,clearance:o.clearance,lampSpacing:o.lampSpacing,lamps:o.lamps,
  minRadius:n?.minRadius,maxSlope:n?.maxSlope,controlCount:n?.controls.length??o.points.length,portCount:n?.ports.length,
  spanCount:n?.spans.length,turnCount:n?.turns.length,crossingCount:n?.crossings.length}
}
export function networkReport(p:Project,c:NetworkReview,q:Query={}){
 const {topic='roads',limit=32,offset=0,roadId,routeId,grade,layer}=q
 const edited=new Set([...c.remove,...c.roads.map(r=>r.id)])
 const roads=p.objects.filter((o):o is Road=>o.kind==='road'&&!o.hidden&&!edited.has(o.id)&&
  touches(bounds(o),c.spec.area)).concat(c.roads).filter(r=>
   (!roadId||roadId===r.id)&&(!grade||grade===r.network?.grade)&&(layer===undefined||layer===(r.network?.layer??0)))
 const ids=new Set(roads.map(r=>r.id))
 function rows():unknown[]{
  switch(topic){
   case 'roads':return roads.map(summary)
   case 'nodes':return c.graph.nodes.filter(n=>n.roads.some(id=>ids.has(id)))
   case 'edges':return c.graph.edges.filter(e=>ids.has(e.roadId))
   case 'issues':return c.issues.filter(i=>!i.roadId||ids.has(i.roadId))
   case 'profile':return c.profile.filter(t=>ids.has(t.roadId))
   case 'path':{
    const r=c.routes.find(r=>r.id===routeId)
    if(!r)throw Error('请提供已检查的路线编号 routeId')
    return r.path
   }
   default:{
    const r=roads.find(r=>r.id===roadId)
    if(!r)throw Error('请指定可见道路 roadId')
    return r.network?.[topic]??(topic==='controls'?r.points:[])
   }
  }
 }
 const list=rows(),data=[]
 let size=0
 for(const item of list.slice(offset,offset+limit)){
  const n=JSON.stringify(item).length
  if(size+n>65536)break
  data.push(item);size+=n
 }
 const issues=c.issues.slice().sort((a,b)=>Number(b.level==='error')-Number(a.level==='error'))
 return structuredClone({topic,offset,total:list.length,data,hasMore:offset+data.length<list.length,
  algorithm:c.algorithm,area:c.spec.area,accessMatrix:ACCESS_MATRIX,ready:c.ready,
  nodes:c.graph.nodes.length,edges:c.graph.edges.length,cut:c.cut,fill:c.fill,piers:c.piers,works:c.works,
  changes:c.changes.map(v=>({...v,buildings:v.buildings.slice(0,64),entrances:v.entrances.slice(0,64),
   invalidated:v.invalidated.slice(0,64),buildingCount:v.buildings.length,entranceCount:v.entrances.length,invalidatedCount:v.invalidated.length})),
  batches:c.batches,alternatives:c.alternatives,issueCount:issues.length,issues:issues.slice(0,32),
  routes:c.routes.map(({id,mode,reachable,length,roads})=>({id,mode,reachable,length,roads:roads.slice(0,32)}))})
}
