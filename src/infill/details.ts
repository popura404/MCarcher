import {canonicalState,makeBuilding,type DetailBox} from '../../engine/index.ts'
import {newAssembly} from '../assembly-data'
import {shopFloorPlans} from '../assembly-recipes/shop-house'
import {shopBody} from '../districts/shaded-buildings'
import {streetTree} from '../districts/shaded-trees'
import {Layer} from '../districts/site'
import {eraDefaults} from '../estate/eras'
import {feature} from '../estate/perimeter'
import {uid,type Item} from '../model'
import type {Plot} from './site'
import type {FillSpec} from './types'

const rotation={south:0,west:90,north:180,east:270}
function surface(q:Plot){
 const boxes:DetailBox[]=[]
 function put(x:number,y:number,z:number,X:number,Y:number,Z:number,state:string){
  const a=q.at(x,z),b=q.at(X,Z)
  boxes.push([Math.min(a.x,b.x),y,Math.min(a.z,b.z),Math.max(a.x,b.x),Y,Math.max(a.z,b.z),canonicalState(state)])
 }
 return {put,boxes}
}
export function frontageSize(era:FillSpec['era'],i:number){
 const shop=era==='nineties'||era==='renewal'&&i%2===0
 const {building}=eraDefaults[era]
 const width=shop?25:building.width,depth=shop?13:building.depth
 return {width:width+4,depth:depth+building.plinthHeight+5,shop}
}
export function frontage(q:Plot,era:FillSpec['era'],i:number,y:number,seed:number):Item[]{
 const {shop,depth}=frontageSize(era,i)
 const {floors,plinthHeight}=eraDefaults[era].building
 const a=q.at(2,5+plinthHeight),b=q.at(q.width-3,depth-1)
 const body=shopBody(i),levels=shop?Math.max(5,floors):floors
 const finish=shop?{...body,wall:canonicalState(body.wall),glass:canonicalState(body.glass),
  roof:canonicalState(body.roof),floor:canonicalState(body.floor),trim:canonicalState(body.trim),
  floorPlans:shopFloorPlans(undefined,levels),assembly:newAssembly({recipe:'shop-house',version:1},uid)}:{
  wall:canonicalState(era==='factory'?'bricks':era==='tower'?'white_concrete':'smooth_sandstone'),
  facade:era==='factory'?'masonry' as const:era==='tower'?'ribbon' as const:'loggia' as const}
 const building=makeBuilding('home',Math.min(a.x,b.x),y+plinthHeight,Math.min(a.z,b.z),{
  name:(shop?'沿街商住楼':'沿街住宅')+' '+(i+1),style:'residential',...finish,width:q.width-4,depth:depth-plinthHeight-5,
  floors:levels,rotation:rotation[q.front],entranceDesign:{plinthHeight}})
 // Apron ends at the foot of the stairs. It never replaces a sidewalk
 // tile or any stair, including the other four entries of a shop house.
 const {boxes,put}=surface(q),items:Item[]=[building]
 const paving=era==='nineties'?'bricks':'smooth_stone'
 put(0,0,1,q.width-1,0,2,paving)
 if(q.depth>depth){
  // A pair of two-wide side walks leads directly from the sidewalk
  // around the house to a shaded garden. Never plant a landlocked gap.
  const back=q.depth,w=q.width
  for(const u of [0,w-2])put(u,0,3,u+1,0,back,'stone_bricks')
  for(const v of [depth+1,back-1])put(2,0,v,w-3,0,v+1,paving)
  const beds=surface(q)
  beds.put(2,0,depth+3,w-3,0,back-2,'moss_block')
  for(const u of [2,w-3])beds.put(u,1,depth+4,u,1,back-3,'azalea_leaves[persistent=true]')
  const layer=new Layer(beds.boxes)
  for(const [j,v] of [depth+10,back-10].entries()){
   const {x,z}=q.at(Math.floor(w/2),v)
   const l=layer.at(x,z,rotation[q.front])
   streetTree(l,era==='nineties'?'flame':era==='garden'?'banyan':'camphor',seed+i*73+j)
  }
  const bench=q.at(Math.floor(w/2),back-2)
  layer.at(bench.x,bench.z,(rotation[q.front]+180)%360).bench(0,0)
  for(const box of layer.boxes)box[6]=canonicalState(box[6])
  items.push(feature('garden','楼后树荫与长椅',y,layer.boxes))
 }
 items.push(feature('apron','沿街步道',y,boxes))
 return items
}

export function amenity(q:Plot,kind:'parking'|'activity',y:number){
 const {boxes,put}=surface(q),w=q.width,d=q.depth,m=Math.floor(w/2)
 // Keep a straight, three-wide entrance into the court. Bollards,
 // markers and seating remain clear of the public sidewalk.
 put(0,0,1,w-1,0,d,'stone_bricks')
 put(m-1,0,1,m+1,0,d-1,'smooth_stone')
 if(kind==='parking'){
  put(1,0,3,w-2,0,d-1,'gray_concrete')
  for(let x=2;x<=w-3;x+=4){
   put(x,0,d-7,x,0,d-2,'white_concrete')
   if(x+4<=w-3)put(x+1,1,d-2,x+3,1,d-2,'smooth_stone_slab')
  }
  put(m-1,0,1,m+1,0,4,'light_gray_concrete')
 }else{
  put(2,0,3,w-3,0,d-2,'green_terracotta')
  for(const x of [2,w-3])put(x,0,3,x,0,d-2,'white_concrete')
  for(const z of [3,Math.floor((d+1)/2),d-2])put(2,0,z,w-3,0,z,'white_concrete')
  for(const x of [1,w-2])put(x,1,4,x,1,d-3,'spruce_slab')
 }
 for(const x of [0,w-1]){
  put(x,1,d,x,3,d,'polished_basalt[axis=y]')
  put(x,4,d,x,4,d,'sea_lantern')
 }
 return feature(kind,kind==='parking'?'街角停车场':'邻里活动场',y,boxes)
}
