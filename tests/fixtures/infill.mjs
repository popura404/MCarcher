import {bundle} from '../bundle.mjs'
import {planningContext} from './planning.mjs'

const {fresh,makeBuilding,makeRoad}=bundle(`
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
