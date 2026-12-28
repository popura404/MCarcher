import {Layer,Site,frontage,depth,white,tile,stone,grey,red,blue,iron,slab,light,railX,railZ,hedge} from './site'
import {planTreeRows,streetTree} from './shaded-trees'

// A compact plane between older broad crowns. Branches rise above the
// street lights and lean towards traffic rather than the shop canopies.
function plane(a:Layer,n:number,modern:boolean){
 const k=n%2?1:-1,h=7+n%3,wood=modern?'jungle_wood':'oak_wood'
 const leaves=(n%3?'oak':'birch')+'_leaves[persistent=true]'
 const crown=modern?'jungle_leaves[persistent=true]':hedge
 a.ground(-1,0,1,0,'chiseled_stone_bricks')
 a.dot(0,0,0,'rooted_dirt')
 a.box(-3,h+2,-1,3,h+3,2,leaves)
 a.box(-2,h+2,-2,2,h+2,-2,leaves)
 a.box(-4*k,h+1,0,-2*k,h+2,2,crown)
 a.box(2*k,h+3,0,5*k,h+3,2,leaves)
 a.box(k,h+4,0,4*k,h+4,1,crown)
 a.box(-2,h+3,3,2,h+4,4,leaves)
 a.box(-1,h+3,5,1,h+3,5,crown)
 a.box(-2,h+4,-1,1,h+4,2,crown)
 a.box(-1,h+5,0,1,h+5,1,leaves)
 a.post(0,0,1,h+3,wood)
 a.post(0,0,1,1+n%2,'calcite')
 a.box(-k,h,0,-2*k,h,0,wood+'[axis=x]')
 a.post(-2*k,0,h+1,h+2,wood)
 a.box(k,h+1,0,2*k,h+1,0,wood+'[axis=x]')
 a.post(2*k,0,h+2,h+3,wood)
 a.box(0,h+1,1,0,h+1,2,wood+'[axis=z]')
 a.box(0,h+2,2,0,h+2,3,wood+'[axis=z]')
}

// Two road-owned footway blocks join three paving blocks and a sill.
export function street(s:Site,avenue:string,cross:string,gate:number,modern:boolean,drives:number[]=[],gateRadius=7,driveRadius=5){
 s.road(avenue,[[-frontage/2,0],[frontage/2-1,0]],13,2,true,'gray_concrete')
 s.road(cross,[[101,-depth],[101,12]],7,2,true)
 const a=s.layer('行道树、灯臂、公交站与斑马线')
 const paint=modern?'cyan_concrete':'green_concrete',stop=gate<-36?33:-87
 const entrances=[gate,...drives,89,101]
 const mouths:[number,number][]=[[101,5]]
 if(gateRadius)mouths.push([gate,gateRadius])
 for(const x of drives)mouths.push([x,driveRadius])
 for(const k of [-1,1]){
  let from=-112
  for(let x=-112;x<=112;x++){
   if(x<112&&!mouths.some(([u,r])=>(k<0||u===101)&&Math.abs(x-u)<=r))continue
   if(from<x){
    // The rounded end of a 19-wide internal boulevard extends
    // one block beyond the opposite footway, for seven cells.
    const cap=k>0&&gateRadius===9&&from<gate&&x>gate
    a.ground(from,(cap?10:9)*k,x-1,11*k,grey)
    if(cap){
     a.ground(from,9,gate-4,9,grey)
     a.ground(gate+4,9,x-1,9,grey)
    }
    a.ground(from,12*k,x-1,12*k,modern?'polished_granite':'stone_bricks')
    for(let u=from+6;u<x;u+=13)a.ground(u,(cap&&Math.abs(u-gate)<=3?10:9)*k,u,11*k,stone)
   }
   from=x+1
  }
  for(let x=-111;x<93;x+=14){
   if(entrances.some(e=>Math.abs(x-e)<12))continue
   a.dot(x,0,k*6,'chiseled_stone_bricks')
   if(x%3!==0)a.dot(x,0,k*5,'polished_basalt[axis=y]')
  }
 }
 const lamps:{x:number,z:number,radius:number}[]=[]
 for(const k of [-1,1]){
  for(let x=k<0?-103:-89;x<87;x+=28){
   if(entrances.some(e=>Math.abs(x-e)<12)||k<0&&Math.abs(x-stop)<14)continue
   lamps.push({x,z:k*6,radius:2})
   a.dot(x,1,k*6,grey)
   a.post(x,k*6,2,6,'andesite_wall[up=true]')
   a.box(x,7,k*6,x,7,k*3,slab)
   a.dot(x,6,k*3,light)
  }
 }
 const trees=planTreeRows({
  start:[-111,0],end:[92,0],offset:6,spacing:12,margin:6,avoid:lamps,
  seed:1999+gate*17,canPlant:({x,z})=>!entrances.some(e=>Math.abs(x-e)<12)&&
   (z>0||Math.abs(x-stop)>13)
 })
 for(const [i,t] of trees.entries()){
  const l=a.at(t.x,t.z,t.rotation)
  if(i%3===0)streetTree(l,t.form,t.seed,t.form==='banyan')
  else plane(l,i,modern)
 }
 for(let z=-171;z<-12;z+=22){
  s.green.post(107,z,1,5,grey);s.green.box(105,6,z,107,6,z,light)
 }
 for(const x of [gate,89]){
  a.ground(x-6,-5,x+6,5,'gray_concrete')
  for(let i=-4;i<=4;i+=2)a.ground(x+i,-5,x+i,5,white)
  for(const k of [-1,1])a.ground(x+k*7,k>0?-5:1,x+k*7,k>0?-1:5,white)
 }
 // Keep five blocks clear in front of the shelter and timetable.
 const x=stop
 for(const j of [x-8,x,x+8])a.post(j,-12,1,3,iron)
 a.box(x-8,4,-12,x+8,4,-9,paint)
 a.box(x-8,4,-9,x+8,4,-9,slab)
 for(const j of [x-4,x+4]){
  a.box(j-3,1,-12,j+3,3,-12,white)
  a.box(j-2,2,-12,j+2,2,-12,j>x?'orange_concrete':paint)
  a.box(j-2,1,-12,j+2,1,-12,'spruce_slab')
  a.dot(j,4,-10,light)
 }
 a.post(x+11,-12,1,4,grey)
 a.box(x+10,3,-12,x+12,4,-12,white)
 a.box(x+10,5,-12,x+12,5,-12,paint)
 return a
}

export function gate(l:Layer,half:number,color:string,modern=false){
 for(const k of [-1,1]){
  l.box(k*half,1,-1,k*(half+1),6,1,modern?tile:'bricks')
  l.box(k*half,7,-1,k*(half+1),7,1,slab)
  l.dot(k*half,8,0,light)
  l.box(k*(half-1),1,0,k*(half-2),2,0,railX)
  l.box(k*(half+2),1,0,k*(half+10),1,0,grey)
  l.box(k*(half+2),2,0,k*(half+10),3,0,railX)
 }
 l.box(-half-2,6,-1,half+2,6,1,color)
 l.box(-half,5,1,half,5,1,modern?iron:tile)
 l.box(-half+1,6,1,half-1,6,1,color)
 if(modern)l.box(-half-3,7,0,half+3,7,1,slab)
 // Gatehouse off the travel line, open towards the rear.
 l.box(half+2,1,-5,half+7,1,0,tile)
 l.box(half+2,2,-5,half+7,3,-5,blue)
 l.box(half+2,1,-5,half+3,3,-5,'air')
 for(const x of [half+2,half+7])l.box(x,2,-4,x,3,0,blue)
 l.box(half+2,2,0,half+7,3,0,blue)
 l.box(half+1,4,-6,half+8,4,1,white)
 l.box(half+1,5,-6,half+8,5,1,color)
}

export function canopy(l:Layer,half=5,color=white){
 for(const x of [-half+1,half-1]){
  l.post(x,3,1,3,grey);l.dot(x,3,3,light)
 }
 l.box(-half,4,1,half,4,4,color)
 l.box(-half,4,5,half,4,5,slab)
 l.box(-half+1,4,2,half-1,4,3,'light_blue_stained_glass')
}

// Open-sided cycle port. The hoops run across each individual bicycle bay.
export function bikes(l:Layer,half:number,color='green_concrete'){
 for(let i=-half;i<=half;i+=4)l.post(i,0,1,3,grey)
 l.box(-half,3,0,half,3,4,color)
 l.box(-half,4,0,half,4,2,color)
 for(let i=-half+1;i<half;i+=2){
  l.box(i,1,1,i,1,3,railZ)
  if(i%3===0)l.dot(i,2,2,'polished_blackstone_slab')
 }
}

export function shops(s:Site,l:Layer,x:number,z:number,name:string,n:number,color:string,width=23,rotation=0){
 const half=(width-1)/2
 s.building(name,x,z,width,13,n,{rotation,use:'retail',facade:'frame',wall:'white_terracotta',trim:white,roof:color,
  bay:5,glass:'light_gray_stained_glass',floorPlans:{0:{use:'retail',facade:'ribbon'}}})
 const a=l.at(x,z,rotation)
 a.box(-half,4,1,half,5,1,color)
 a.box(-half,4,2,half,4,3,slab)
 for(const i of [-half,half,-4,4])a.post(i,3,1,3,tile)
 for(const k of [-1,1]){
  a.box(k*5,3,1,k*(half-1),3,2,k===1?red:color)
  for(let j=5;j<half;j+=3)a.dot(k*j,3,2,white)
 }
}
