import {Layer,Site,frontage,depth,white,tile,stone,grey,red,blue,iron,slab,light,railX,railZ} from './site'

// Every site includes its own piece of the public street network. The road
// merger handles junctions, including coincident end caps on adjacent sites.
export function street(s:Site,avenue:string,cross:string,gate:number,modern:boolean,drives:number[]=[]){
 s.road(avenue,[[-frontage/2,0],[frontage/2-1,0]],11,3,true,'gray_concrete')
 s.road(cross,[[101,-depth],[101,0]],7,2,true)
 const a=s.layer('公交站、过街线与路灯')
 const paint=modern?'cyan_concrete':'green_concrete',stop=gate<-36?33:-87
 const entrances=[gate,...drives]
 for(let x=-107;x<=89;x+=22){
  for(const k of [-1,1]){
   if(entrances.some(e=>Math.abs(x-e)<7))continue
   if(k<0&&Math.abs(x-stop)<=10)continue
   a.post(x,k*9,1,1,grey)
   a.post(x,k*9,2,7,'polished_basalt[axis=y]')
   a.box(x,7,k*9,x,7,k*5,iron)
   a.box(x,7,k*5,x,7,k*4,light)
  }
 }
 for(let z=-171;z<-12;z+=22){
  s.green.post(107,z,1,5,grey);s.green.box(105,6,z,107,6,z,light)
 }
 for(const x of [gate,89]){
  for(let i=-4;i<=4;i+=2)a.ground(x+i,-5,x+i,5,white)
  for(const k of [-1,1])a.ground(x+k*7,k>0?-5:1,x+k*7,k>0?-1:5,white)
 }
 // Single-storey sheltered bus stop, route plate, poster panels and seats.
 const x=stop
 for(const j of [x-8,x,x+8])a.post(j,-11,1,3,iron)
 a.box(x-8,4,-12,x+8,4,-9,paint)
 a.box(x-8,4,-9,x+8,4,-9,slab)
 for(const j of [x-4,x+4]){
  a.box(j-3,1,-11,j+3,3,-11,white)
  a.box(j-2,2,-11,j+2,2,-11,j>x?'orange_concrete':paint)
  a.box(j-2,1,-10,j+2,1,-10,'spruce_slab')
 }
 a.ground(x-9,-12,x+14,-9,stone)
 a.post(x+12,-10,1,4,grey)
 a.box(x+11,3,-10,x+13,4,-10,white)
 a.box(x+11,5,-10,x+13,5,-10,paint)
 // A broken central railing and directional arrows keep both crossings free.
 for(let j=-109;j<=79;j+=10){
  if(entrances.some(e=>j+8>=e-6&&j<=e+6))continue
  for(const i of [j,j+8])a.dot(i,1,0,grey)
  a.box(j+1,1,0,j+7,1,0,railX)
 }
 for(let j=-90;j<80;j+=36)for(const k of [-1,1]){
  if(Math.abs(j-gate)<12)continue
  a.ground(j-3,k*3,j+3,k*3,white)
  for(const i of [-1,1])a.ground(j+2*k,k*3+i,j+2*k,k*3+i,white)
 }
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
