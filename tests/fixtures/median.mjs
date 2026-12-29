import {bundle} from '../bundle.mjs'

const {fresh,gradedRoad}=bundle(`
 export {fresh} from './src/model'
 export {gradedRoad} from './engine/index.ts'
`)

export function medianSite(){
 const section=(green,lane)=>[{kind:'sidewalk',width:2},
  {kind:'lane',width:lane,direction:'reverse'},{kind:'green',width:green},
  {kind:'lane',width:lane,direction:'forward'},{kind:'sidewalk',width:2}]
 const road=gradedRoad('public-avenue',[{x:-72,y:64,z:0},{x:72,y:64,z:0}],'L2',{
  section:section(11,5),spans:[{kind:'ground',from:64,to:91,section:section(1,10)}],
  crossings:[{id:'pedestrian-crossing',x:-32,y:64,z:0,width:3}],lamps:true
 })
 const area={minX:-88,maxX:88,minY:60,maxY:85,minZ:-24,maxZ:24}
 const project={...fresh('中央绿带'),objects:[road]}
 const landscape={kind:'median',key:'avenue-01',targetId:road.id,seed:1997,density:100,spacing:9,
  palette:'mixed',setback:5,minimumTrees:0,clearWidth:2,furniture:false}
 return {project,area,landscape}
}
