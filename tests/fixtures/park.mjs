import {bundle} from '../bundle.mjs'
const {fresh,makeRoad}=bundle(`
 export {fresh} from './src/model'
 export {makeRoad} from './engine/index.ts'
`)

export function parkSite(){
 const area={minX:-36,maxX:35,minZ:-28,maxZ:27,minY:-64,maxY:319}
 const road=makeRoad('park-avenue',[-48,48].map(x=>({x,y:64,z:35})),
  {width:7,sidewalk:4,sidewalkProfile:'park',lamps:true,lampSpacing:16})
 const landscape={kind:'park',targetId:road.id,key:'grove-01',seed:1997,density:82,
  spacing:9,setback:3,palette:'mixed',furniture:true,minimumTrees:2,clearWidth:2}
 return {project:{...fresh('花荫园'),objects:[road]},area,landscape}
}
