import {bundle} from '../bundle.mjs'
import {planningContext} from './planning.mjs'
const {fresh,makeBuilding,makeRoad}=bundle(`
 export {fresh} from './src/model'
 export {makeBuilding,makeRoad} from './engine/index.ts'
`)
export {planningContext}
export const cityPrompt='北边做低缓山丘。让一条宽窄变化的河从西北流向东南，内弯留沙滩。沿河修滨河大道和步道，南侧建九十年代工业区。主干道接外部公路，支路通到厂门。住宅之间留小巷和绿化，保留旧厂房与现有入口。'
export function citySite(large=false,base){
 const width=large?640:448,depth=large?512:288
 const area={minX:-width/2,maxX:width/2-1,minY:36,maxY:155,minZ:-depth/2,maxZ:depth/2-1}
 const {minX,maxX,minZ,maxZ}=area
 const project=base?structuredClone(base):fresh(large?'松沙港 · 山前新区':'南汀机厂 · 改造前')
 const north={x:minX+Math.round(width*.53),y:64,z:minZ+12}
 const west={x:minX+12,y:64,z:maxZ-61}
 const street=(id,name,a,b)=>makeRoad(id,[a,b],{name,width:7,sidewalk:2,lamps:false})
 project.objects.push(street('north','北侧接入路',{...north,z:north.z-32},north),
  street('west','西侧接入路',{...west,x:west.x-32},west))
 if(!large){
  project.objects.push(street('old-street','旧街',west,{...west,z:maxZ-10}),
   {...makeBuilding('old-building',west.x+11,64,west.z+14,{style:'warehouse',name:'旧厂房',rotation:90,width:31,depth:21,floors:2}),locked:true})
  project.zones.push({...area,id:'reserve',name:'保留空地',minX:maxX-40,maxX:maxX-14,minZ:maxZ-31,maxZ:maxZ-9})
 }
 const counts=large?{warehouse:48,residential:64,shop:16}:{warehouse:18,residential:10,shop:4}
 const connections=[{...north,roadId:'north'},{...west,roadId:'west'}]
 const keepIds=large?[]:['old-building']
 const styles={warehouse:{id:'industrial-90s',revision:1},road:{id:'industrial-90s',revision:1}}
 const spec={area,connections,counts,seed:1997,keepIds,styles,zoning:{warehouse:'west',residential:'east',shop:'main'},city:{water:'new'}}
 return {project,area,connections,counts,keepIds,styles,seed:1997,spec}
}
