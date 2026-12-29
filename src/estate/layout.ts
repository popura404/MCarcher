import {buildingEntrances,entranceReach,makeBuilding,porchParts,type DetailBox,type Road} from '../../engine/index.ts'
import {estateGrids,estateSites,type Strip} from './grid'
import {appearance} from './eras'
import {estateAxes,estateWalls,feature,publicWalks} from './perimeter'
import type {EstateDistrict,EstateLayout} from './types'

function groups(ids:string[]){
 const count=Math.ceil(ids.length/8),size=Math.floor(ids.length/count)
 let start=0
 return Array.from({length:count},(_,i)=>{
  const end=start+size+Number(i<ids.length%count)
  const part=ids.slice(start,end)
  start=end
  return part
 })
}

/** Work on the normalized spec only. The resulting IDs are local keys,
 * for the host to map during its normal staged review. */
export function estateLayout(spec:EstateDistrict,groundY:number,road:Road):EstateLayout{
 const {estate,counts:{residential:n}}=spec
 if(estate.facades?.some(f=>f.home>n))throw Error('指定立面的楼号超过实际住宅栋数')
 const {width,depth,floors,plinthHeight}=estate.building
 const {at,rotation,span,reach,thickness}=estateAxes(estate)
 const floorY=groundY+plinthHeight,area=span*reach
 const prototype=makeBuilding('home',0,floorY,0,{style:'residential',rotation,width,depth,floors,
  entranceDesign:{plinthHeight}})
 const approach=entranceReach(prototype)-1
 const door=buildingEntrances(prototype)[0]
 const doorU=rotation%180===0?door.x:door.z
 const grids=estateGrids(spec,approach)
 const walks=publicWalks(spec,groundY,road),targets=walks.map(w=>w.target),stops=walks.map(w=>w.stop)
 const bodies=n*width*depth
 const built=bodies+n*porchParts(prototype).reduce((sum,p)=>p.kind==='landing'?sum:
  sum+(p.maxX-p.minX+1)*(p.maxZ-p.minZ+1),0)
 function pavement([u,v,U,V]:Strip):DetailBox[]{
  const surface=estate.walk?.surface??'plain'
  function strip(x:number,z:number,X:number,Z:number,block:string):DetailBox{
   const a=at(x,z),b=at(X,Z)
   return [Math.min(a.x,b.x),0,Math.min(a.z,b.z),Math.max(a.x,b.x),0,Math.max(a.z,b.z),'minecraft:'+block]
  }
  if(surface==='plain')return [strip(u,v,U,V,'smooth_stone')]
  const paving=surface==='brick'?'bricks':'polished_andesite',edge=surface==='brick'?'stone_bricks':'polished_diorite'
  if(U-u>=V-v)return V===v?[strip(u,v,U,V,paving)]:[strip(u,v,U,v,edge),strip(u,v+1,U,V,paving)]
  return U===u?[strip(u,v,U,V,paving)]:[strip(u,v,u,V,edge),strip(u+1,v,U,V,paving)]
 }
 let bestGreen=0
 for(const grid of grids){
  const {sites,core,exit}=estateSites(grid,spec,doorU,approach,stops)
  // Reserve only unbuilt interior soil. The opening itself and the
  // off-site connector are not green space inside the courtyard.
  const paved=[...core,...exit].reduce((sum,[u,v,U,V])=>sum+(U-u+1)*(Math.min(reach-thickness,V+1)-v),0)
  const green=(span-2*thickness)*(reach-2*thickness)-built-paved
  bestGreen=Math.max(bestGreen,green)
  if(green*100<estate.greenReservePercent*area)continue
  let minGap=Infinity
  const homes=sites.map(({u,v},i)=>{
   for(let j=0;j<i;j++){
    const du=Math.abs(u-sites[j].u)-width,dv=Math.abs(v-sites[j].v)-depth
    minGap=Math.min(minGap,Math.max(du,dv))
   }
   const a=at(u,v),b=at(u+width-1,v+depth-1)
   return makeBuilding('home-'+(i+1),Math.min(a.x,b.x),floorY,Math.min(a.z,b.z),
    {...prototype,...appearance(estate,spec.seed,i+1,v===sites.at(-1)!.v),name:'住宅 '+(i+1)+' 号楼'})
  })
  const walls=estateWalls(estate,groundY)
  const paths=[feature('path-core','院内步道',groundY,core.flatMap(pavement)),
   feature('path-gate','院门接驳',groundY,exit.flatMap(pavement))]
  return {
   items:[...homes,...walls,...paths],groups:groups(homes.map(o=>o.id)),
   wallIds:walls.map(o=>o.id),pathIds:paths.map(o=>o.id),target:targets[0],targets,
   metrics:{coverage:100*bodies/area,builtCoverage:100*built/area,floorRatio:bodies*floors/area,
    greenPercent:100*green/area,minGap:n===1?null:minGap,rows:grid.rows,columns:grid.columns}
  }
 }
 throw Error('本次排布最多可预留 '+(100*bestGreen/area).toFixed(2)+'% 绿地，未达到 '+estate.greenReservePercent+
  '%。请扩大院界、减少住宅或降低绿地预留比例')
}
