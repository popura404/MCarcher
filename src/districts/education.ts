import {Site,Layer,white,tile,stone,grey,red,blue,sky,iron,slab,light,railX,railZ,hedge} from './site'
import {street,canopy,gate,bikes} from './street'
import {court,track,stands} from './sports'
import {lettering,parking} from './details'
import {streetTree} from './shaded-trees'

// Two classrooms per storey. The southern indoor aisle joins the staircase
// and keeps both door leaves clear even when furniture is enabled.
function classrooms(n:number){
 const l=new Layer()
 l.box(21,1,1,21,4,12,'white_terracotta')
 for(const x of [1,22]){
  l.box(x+4,2,1,x+14,3,1,'green_concrete')
  l.box(x+6,1,2,x+12,1,2,'oak_planks')
  for(const j of [3,7,11,15])for(const z of [4,7,10]){
   l.box(x+j,1,z,x+j+1,1,z,'oak_planks')
   l.box(x+j,1,z+1,x+j+1,1,z+1,'spruce_stairs[facing=south]')
  }
  for(const i of [4,13])l.box(x+i,4,4,x+i,4,11,light)
 }
 return Object.fromEntries(Array.from({length:n},(_,i)=>[i,{furnished:false,split:false,details:l.boxes}]))
}

function gallery(a:Layer,w:number,n:number,trim:string){
 for(let j=0;j<=n;j++){
  const y=5*j
  if(j>0)a.box(-w,y,1,w,y,3,tile)
  if(j>0&&j<n){
   a.box(-w,y+1,3,w,y+1,3,trim)
   a.box(-w,y+2,3,w,y+2,3,railX)
  }
 }
 for(const k of [-1,1])for(let j=w;j>2;j-=6)a.post(k*j,3,1,5*n,white)
 a.box(-w,5*n+1,1,w,5*n+1,4,trim)
 // A tall stair lantern and ceramic reveals break up the long galleries.
 a.box(w-5,1,4,w,5*n+3,4,sky)
 for(const i of [w-5,w-2,w])a.post(i,5,1,5*n+3,white)
 a.box(w-6,5*n+4,1,w+1,5*n+4,5,trim)
 a.box(-5,4,3,5,4,6,trim)
 a.box(-5,4,7,5,4,7,slab)
}

function flag(l:Layer){
 l.box(-5,1,-3,5,1,3,grey);l.box(-3,2,-2,3,2,2,'polished_granite')
 l.post(0,0,3,20,iron)
 l.box(1,12,0,12,19,0,'red_wool')
 l.box(2,17,0,4,17,0,'yellow_wool')
 l.post(3,0,16,18,'yellow_wool')
 for(const [x,y] of [[5,19],[7,18],[7,16],[5,15]])l.dot(x,y,0,'yellow_wool')
}

// Eleven blocks of carriageway, two flush pavement blocks and five more
// for the forecourt on each side. Stop the bands before each crosswalk.
function schoolWalk(l:Layer,centre:number,spans:number[][],modern:boolean){
 for(const k of [-1,1]){
  const x=centre+k*9
  for(const [start,end] of spans){
   l.ground(x-k,start,x+3*k,end,modern?'stone_bricks':grey)
   l.ground(x+k,start,x+2*k,end,stone)
   for(let z=start+4;z<end-1;z+=8)l.ground(x+k,z,x+2*k,z,modern?'polished_granite':'stone_bricks')
  }
 }
}

function classTree(l:Layer,centre:number,k:number,z:number,modern:boolean){
 const a=l.at(centre+9*k,z,k<0?270:90)
 a.ground(-3,-1,3,1,'stone_bricks')
 a.ground(-2,-1,2,1,'moss_block')
 for(const x of [-2,2])a.box(x,1,-1,x,1,1,modern&&x===2?'flowering_azalea_leaves[persistent=true]':hedge)
 streetTree(a,modern?'camphor':z%2?'flame':'banyan',1998-z*127+k*31)
}

export function middle(){
 const s=new Site(),{paving:p,green:g}=s
 const front=street(s,'文教路 · 市一中','体育东路',-40,false)
 s.road('梧桐大道',[[-40,0],[-40,-171]],11,2,false,'polished_andesite')
 const lab=s.layer('梧桐大道、实验楼与礼堂外檐')
 schoolWalk(p,-40,[[-174,-145],[-137,-99],[-91,-53],[-45,-13]],false)
 for(const k of [-1,1]){
  for(const z of [-164,-151,-129,-115,-105,-83,-69,-59,-36])classTree(lab,-40,k,z+(k===1?2:0),false)
  const a=lab.at(-40+12*k,-28,k<0?270:90)
  a.box(-4,1,0,4,1,0,'bricks')
  a.box(-4,2,0,4,4,0,white)
  a.box(-3,2,0,-1,3,0,'green_concrete')
  a.box(1,2,0,3,3,0,'light_blue_terracotta')
  a.box(-5,5,0,5,5,1,'brick_slab')
 }
 for(const [i,z] of [-153,-107,-61].entries()){
  const n=i===2?4:5
  const col=['cyan_terracotta','red_terracotta','dark_prismarine'][i]
  s.building(['城南一中 · 高中部','初中部','综合教学楼'][i],-76,z,47,17,n,
   {facade:'ribbon',trim:tile,glass:sky,roof:col,wall:'white_terracotta',use:'office',
    floor:'birch_planks',bay:5,floorPlans:classrooms(n)})
  gallery(s.layer('第'+(i+1)+'教学楼 · 外廊与端梯采光带').at(-76,z),23,n,col)
  s.building(['科学实验楼','图书阅览楼','礼堂'][i],-15,z,25,17,n-1,
   {use:i===1?'library':'meeting',wall:i===2?'bricks':tile,glass:'light_gray_stained_glass',
    trim:col,facade:i===2?'masonry':'frame',crown:'parapet',finish:'warm'})
  canopy(lab.at(-15,z),6,col)
  s.road(['格物路','求知路','励志路'][i],[[-101,z+12],[-5,z+12]],3,2,false,'stone_bricks')
  for(const [x,half] of [[-76,23],[-15,12]]){
   p.ground(x-half,z+1,x+half,z+8,stone)
   p.ground(x-3,z+1,x+3,z+8,'polished_diorite')
   for(const k of [-1,1]){
    p.ground(x+4*k,z+1,x+4*k,z+8,'polished_granite')
    const t=x+k*(half===23?13:9)
    g.ground(t-3,z+5,t+3,z+7,'moss_block')
    g.tree(t,z+6)
    if(half===23)g.bench(x+k*8,z+6)
   }
  }
  if(i>0){
   bikes(g.at(-76,z-24),20,col)
   g.grove(-27,z-28,-5,z-20,8)
  }
 }
 s.building('教务楼',-77,-22,35,15,3,{wall:tile,trim:red,glass:sky,facade:'frame',crown:'plant'})
 s.building('师生食堂',-9,-22,27,15,2,{wall:'white_terracotta',trim:white,use:'cafe',facade:'frame'})
 p.ground(-95,-21,-59,-13,stone);p.ground(-23,-21,5,-13,stone)
 canopy(front.at(-77,-22),6,red);canopy(front.at(-9,-22),5,'cyan_terracotta')
 lettering(s.layer('教务楼 · 红底校名').at(-77,-21),6,'一中','red_concrete')
 const field=s.layer('田径场 · 球门、看台与遮阳顶')
 track(s.layer('白线煤渣跑道与足球场').at(49,-110),field.at(49,-110))
 stands(field.at(2,-110))
 for(const x of [50,77])court(g.at(x,-31))
 p.ground(5,-51,37,-14,'stone_bricks')
 p.ground(9,-47,33,-18,'polished_granite')
 for(let j=0;j<6;j++)p.ground(10+j*4,-40,10+j*4,-22,stone)
 flag(s.layer('升旗台').at(21,-46))
 for(const z of [-40,-31,-22])for(const x of [7,36])g.tree(x,z)
 for(let z=-169;z<-18;z+=9)g.tree(90,z,true)
 for(let x=-95;x<=87;x+=10)if(Math.abs(x+40)>9)g.tree(x,-177,true)
 for(let z=-172;z<-28;z+=10)g.tree(-106,z,true)
 gate(front.at(-40,-15),10,red)
 g.box(2,1,-13,92,1,-13,'bricks');g.box(2,2,-13,92,3,-13,railX)
 g.box(92,1,-176,92,1,-13,grey);g.box(92,2,-176,92,3,-13,railZ)
 return s
}

function library(l:Layer){
 // Freestanding piers, a glazed reading hall and an analogue clock over
 // the central door. The clock face is visible along the whole south axis.
 l.box(-23,10,1,23,11,7,tile)
 for(let x=-21;x<=21;x+=6)l.post(x,6,1,9,'quartz_pillar')
 for(const k of [-1,1]){
  l.box(k*10,12,1,k*20,35,1,blue)
  for(let i=10;i<=20;i+=2)l.post(k*i,2,12,36,tile)
  l.box(k*9,36,1,k*21,37,3,white)
 }
 l.box(-8,11,1,8,38,4,sky)
 for(const x of [-8,-4,0,4,8])l.post(x,5,12,38,iron)
 l.box(-9,37,-10,9,40,6,'light_gray_concrete')
 l.box(-7,40,-8,7,54,5,'bricks')
 l.box(-8,54,-9,8,55,6,white)
 for(let i=0;i<5;i++)l.box(-7+i,56+i,-8+i,7-i,56+i,5-i,'dark_prismarine')
 l.post(0,-1,61,66,iron)
 for(let j=-5;j<=5;j++){
  const w=Math.round(Math.sqrt(25-j*j))
  l.box(-w,47+j,6,w,47+j,6,white)
 }
 l.box(-3,47,7,0,47,7,'black_concrete')
 l.post(0,7,47,51,'black_concrete')
 for(const i of [-1,1]){
  l.dot(i*5,47,7,light);l.dot(0,47+i*5,7,light)
 }
}

function waterWalk(p:Layer,l:Layer){
 // Leave an unbroken stone bank between source water and each
 // adjacent walk. The bridge decks replace water at the same height.
 for(let x=-106;x<=88;x++){
  if(Math.abs(x+10)<=7)continue
  const offset=Math.round(1.5*Math.sin(x/12)),r=3+Math.round(2*(1+Math.sin(x/10)))
  const lo=Math.max(-93,-86+offset-r),hi=Math.min(-79,-86+offset+r)
  p.ground(x,Math.max(-94,lo-2),x,hi+2,stone)
  if(x===-106||x===88)continue
  p.ground(x,lo,x,hi,'water[level=0]')
  if(x%11===0&&Math.abs(x+67)>6&&Math.abs(x-48)>6&&Math.abs(x+10)>9){
   p.dot(x,1,lo+1,'lily_pad')
   p.dot(x+1,1,lo+2,'lily_pad')
  }
 }
 for(const x of [-67,-10,48]){
  const half=x===-10?8:4
  if(x!==-10)p.ground(x-half,-94,x+half,-76,'birch_planks')
  for(const k of [-1,1]){
   l.box(x+half*k,1,-93,x+half*k,1,-78,railZ)
   for(const z of [-93,-88,-83,-78]){
    l.post(x+half*k,z,1,2,'stone_bricks')
    l.dot(x+half*k,3,z,light)
   }
  }
 }
}

export function university(){
 const s=new Site(),{paving:p,green:g}=s
 const front=street(s,'大学城南路 · 江湾理工','学苑东路',-10,true)
 s.road('求是大道',[[-10,0],[-10,-135]],11,2,false,'polished_andesite')
 for(const [i,z] of [-135,-99,-42].entries()){
  s.road(['书院路','北岸路','南苑路'][i],[[-106,z],[101,z]],5,2,false,'andesite')
 }
 s.building('江湾理工 · 钟楼图书馆',-10,-149,47,25,7,
  {facade:'frame',use:'library',trim:tile,glass:blue,wall:'bricks',bay:6,crown:'plant',
   floorPlans:{0:{use:'lobby',facade:'ribbon'},1:{use:'cafe'},6:{use:'meeting'}}})
 library(s.layer('图书馆 · 钟塔与双层列柱').at(-10,-149))
 p.ground(-34,-148,14,-143,'polished_granite')
 p.ground(-17,-148,-3,-143,'polished_diorite')
 for(const k of [-1,1]){
  p.ground(-10+8*k,-142,-10+24*k,-140,'polished_granite')
  for(const j of [10,16,22])p.ground(-10+j*k,-148,-10+j*k,-140,stone)
 }
 for(const [i,x] of [-87,-55,35,67].entries()){
  s.building('学生公寓 '+(i+1)+' 舍',x,-149,25,17,6,
   {use:'apartment',style:'residential',facade:'loggia',trim:white,wall:i<2?'terracotta':'white_terracotta',
    glass:sky,roof:'red_terracotta',crown:'classic',bay:4,split:true,finish:'warm'})
  p.ground(x-13,-148,x+13,-140,stone)
  canopy(g.at(x,-149),4,red)
  bikes(g.at(x,-172),12)
 }
 const lawn=g.at(-10,-117)
 for(const k of [-1,1]){
  const x=k<0?-67:48
  s.building((k<0?'西':'东')+'区公共教学楼',x,-111,47,17,6,
   {facade:'ribbon',wall:'white_terracotta',glass:blue,trim:'light_gray_concrete',floorPlans:classrooms(6)})
  gallery(s.layer((k<0?'西':'东')+'教 · 六层外廊').at(x,-111),23,6,'bricks')
  p.ground(x-24,-110,x+24,-104,'polished_diorite')
  lawn.ground(k*8,-13,k*30,13,'moss_block')
  lawn.ground(k*8,-2,k*30,2,'stone_bricks')
  for(const i of [-1,1]){
   lawn.box(k*10,1,i*6,k*26,1,i*6,hedge)
   lawn.bench(17*k,4*i)
   for(const j of [20,27])lawn.tree(k*j,i*10)
  }
 }
 const lab=s.layer('院系楼 · 门廊与连廊')
 const lakeside=s.layer('求是大道、学湖步桥与灯柱')
 schoolWalk(p,-10,[[-130,-104],[-76,-47],[-37,-13]],true)
 for(const k of [-1,1]){
  for(const z of [-126,-108,-70,-56,-30])classTree(lakeside,-10,k,z+k,true)
  const a=lakeside.at(-10+12*k,-63,k<0?270:90)
  a.bench(0,1)
  a.post(4,0,1,3,grey)
  a.dot(4,4,0,light)
  a.dot(4,5,0,slab)
 }
 for(const [i,x] of [-85,-43,23,65].entries()){
  const n=i===1||i===2?6:4
  s.building(['外语中心','信息学院','计算中心','材料实验楼'][i],x,-57,33,17,n,
   {trim:i%2?tile:'light_gray_concrete',wall:i%2?'bricks':tile,glass:i%2?sky:blue,use:'office',
    facade:i%2?'frame':'ribbon',bay:5,crown:'plant',floorPlans:{0:{use:'lobby'},1:{use:'meeting'}}})
  const a=lab.at(x,-57)
  canopy(a,6)
  a.box(-4,5,1,4,n*5,1,blue)
  for(const j of [-5,5])a.post(j,2,5,n*5+1,white)
  p.ground(x-18,-56,x+18,-47,stone)
  for(const j of [-12,12])g.tree(x+j,-54)
 }
 for(const x of [-64,44]){
  lab.box(x-28,5,-51,x+28,5,-48,tile)
  lab.box(x-28,6,-50,x+28,6,-49,sky)
  for(let j=-28;j<=28;j+=8)if(Math.abs(j)!==20)lab.post(x+j,-49,1,4,grey)
  p.ground(x-28,-51,x+28,-48,'stone_bricks')
 }
 waterWalk(p,lakeside)
 for(const x of [-45,25]){
  s.building(x<0?'大学生活动中心':'学术报告厅',x,-22,29,15,3,
   {use:x<0?'cafe':'meeting',facade:'frame',wall:'bricks',trim:tile,glass:sky,roof:'dark_prismarine'})
  p.ground(x-15,-21,x+15,-13,'polished_granite')
  canopy(front.at(x,-22),7,tile)
 }
 court(g.at(-83,-25,90),true)
 parking(front.at(50,-34),7,['gray_concrete','',white,'','blue_concrete','','light_gray_concrete'])
 bikes(front.at(68,-22),16,'dark_prismarine')
 // A paired stone gateway with stepped sides and an open central span.
 for(const k of [-1,1]){
  for(let i=0;i<3;i++){
   const x=-10+(9+3*i)*k
   front.box(x-1,1,-19,x+1,11-2*i,-16,'polished_granite')
   front.box(x-1,12-2*i,-20,x+1,12-2*i,-15,tile)
   front.post(x,-15,2,10-2*i,iron)
  }
  front.box(-10+17*k,1,-18,-10+26*k,2,-17,'bricks')
 }
 front.box(-21,10,-18,1,10,-16,'dark_prismarine')
 front.box(-21,11,-19,1,11,-15,white)
 front.box(-19,9,-16,-1,9,-16,light)
 for(let x=-100;x<95;x+=9)g.tree(x,-179,true)
 for(const k of [-1,1]){
  // Low flowering beds draw the eye to the clock, clear of the axis.
  const x=-10+15*k
  p.ground(x-k,-37,x+3*k,-24,'stone_bricks')
  p.ground(x,-36,x+2*k,-25,'moss_block')
  g.box(x,1,-35,x,1,-26,hedge)
  for(const z of [-34,-29])g.box(x+k,1,z,x+2*k,1,z+2,'flowering_azalea_leaves[persistent=true]')
 }
 for(let z=-167;z<=-18;z+=10)if([-135,-99,-86,-42].every(v=>Math.abs(v-z)>9))g.tree(90,z)
 return s
}
