import {bounds,center,touches,type Bounds,type Point,type Project} from './model'

// A self-contained, inspectable example of the JSON contract. No template
// references, external scripts, commands or block entity payloads.
export function depotExample(project:Project,at:Point,area?:Bounds){
 const boxes:(number|string)[][]=[]
 const put=(x:number,y:number,z:number,X:number,Y:number,Z:number,id:string)=>boxes.push([x,y,z,X,Y,Z,'minecraft:'+id])
 const air='air',steel='gray_concrete',wall='smooth_sandstone',roof='cyan_concrete',glass='light_blue_stained_glass',orange='orange_terracotta',light='sea_lantern'
 // One double-height freight hall with a glazed two-level office wing.
 put(0,0,0,30,0,20,'smooth_stone')
 put(1,1,1,29,11,17,air)
 put(1,1,1,29,9,1,wall)
 for(const x of [1,20,29])put(x,1,1,x,9,17,wall)
 put(1,1,17,29,9,17,wall)
 for(const z of [1,17]){
  for(const x of [1,7,14,20,29])put(x,1,z,x,9,z,steel)
  for(const x of [2,8,15])put(x,6,z,x+3,8,z,glass)
 }
 for(const z of [3,7,11,15]){
  put(1,5,z,1,7,z+1,glass)
  put(2,9,z,19,9,z,steel)
  for(const x of [5,15])put(x,8,z,x+1,8,z,light)
 }
 for(const x of [2,8,14])for(const z of [3,7])put(x,1,z,x+2,2,z+1,'spruce_planks')
 for(const x of [4,14])put(x,0,10,x,0,20,'yellow_concrete')
 for(const x of [7,14])for(let y=1;y<=5;y++)put(x,y,17,x,y,17,y%2?'black_concrete':'yellow_concrete')
 put(8,1,17,13,5,17,air)
 put(7,5,18,14,5,19,orange)
 put(1,4,17,6,4,17,orange)
 put(15,4,17,19,4,17,orange)
 put(0,10,0,20,10,18,roof)
 for(const x of [1,7,13]){
  put(x,11,1,x+3,11,17,roof)
  put(x+1,11,3,x+2,11,15,glass)
  put(x+1,10,3,x+2,10,15,glass)
 }
 // The northbound stairs stop at a full landing, with a clear opening above.
 put(20,1,11,20,3,13,air)
 put(21,5,2,28,5,16,'oak_planks')
 put(22,5,9,23,5,13,air)
 for(let i=0;i<5;i++)put(22,i+1,13-i,23,i+1,13-i,'oak_stairs[facing=north]')
 put(24,6,9,24,6,13,steel)
 for(const y of [2,7]){
  put(29,y,3,29,y+1,15,glass)
  put(26,y,17,28,y+1,17,glass)
  put(22,y,1,27,y+1,1,glass)
 }
 put(21,6,17,25,9,17,orange)
 put(22,7,17,24,8,17,glass)
 put(22,1,17,24,3,17,air)
 put(21,4,18,28,4,19,steel)
 put(21,6,6,28,9,6,'birch_planks')
 put(24,6,6,25,8,6,air)
 put(22,6,3,26,6,3,'oak_planks')
 put(27,6,3,27,7,3,'bookshelf')
 put(23,6,4,23,6,4,'spruce_stairs[facing=south]')
 put(26,1,9,27,1,12,'oak_planks')
 put(26,6,11,27,6,14,'bookshelf')
 for(const z of [3,12])for(const y of [4,9])put(26,y,z,27,y,z,light)
 put(20,10,0,30,10,18,steel)
 put(20,11,0,30,11,0,orange);put(20,11,18,30,11,18,orange)
 for(const x of [20,30])put(x,11,0,x,11,18,orange)
 put(23,11,4,26,11,9,'smooth_stone');put(24,12,5,25,12,8,steel)
 const q=area?center(area):at
 // When the example is opened over the built-in town, find a free nearby lot.
 let x=q.x-15,z=q.z-10
 const y=q.y
 if(!area){
  const occupied=[...project.zones,...project.objects.filter(o=>!o.hidden&&o.kind!=='terrain').map(bounds)]
  for(const [dx,dz] of [[0,0],[0,-50],[-48,-50],[48,-50],[-72,0],[72,0],[0,52],[70,56],[-70,-62]]){
   const lot={minX:q.x-15+dx,maxX:q.x+15+dx,minZ:q.z-10+dz,maxZ:q.z+10+dz,minY:y,maxY:y+12}
   if(!occupied.some(b=>touches(b,lot))){x=lot.minX;z=lot.minZ;break}
  }
 }
 return JSON.stringify({operations:[{type:'structure.add',name:'北港转运仓 · 二层办公室',x,y,z,boxes}]})
}
