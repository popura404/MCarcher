import {Layer,Site,grey,light,railX,red,slab,stone,tile,white} from './site'
import {lettering} from './details'
import {bays} from './housing'
import {bikes} from './street'
import {shopBody,shopHouse} from './shaded-buildings'
import {shadedTrees,streetTree} from './shaded-trees'

// The utility strip occupies the outer lane cell. The road object owns
// the unobstructed walk up to the one-block shop apron.
const curb=6,walkWidth=5
export const shopLine=curb+walkWidth+2,rearLane=shopLine+17

function scooter(a:Layer,colour:string){
 for(const k of [-1,1])a.dot(k,1,0,'grindstone[face=floor,facing=north]')
 a.dot(-1,2,0,'polished_blackstone_slab')
 a.dot(0,1,0,'smooth_stone_slab[type=top]')
 a.dot(1,2,0,colour)
 a.dot(1,3,0,'iron_bars[north=true,south=true]')
 a.dot(2,2,0,'stone_button[face=wall,facing=east]')
}

function crossing(p:Layer,f:Layer){
 const asphalt='gray_concrete'
 p.ground(-7,1-curb,7,curb-1,asphalt)
 for(const k of [-1,1]){
  const z=k*curb
  for(const j of [-1,1]){
   p.ground(5*j,z,55*j,z,'polished_andesite')
   p.ground(5*j,k*(shopLine-1),55*j,k*(shopLine-1),'stone_bricks')
   p.ground(56*j,k*(shopLine-1),56*j,k*(shopLine+13),'stone_bricks')
  }
  for(let t=1-curb;t<curb;t+=2)p.ground(k*4,t,k*6,t,white)
  p.ground(k*8,k*(1-curb),k*8,-k,white)
  for(let x=-2;x<=2;x+=2)p.ground(x,k*(curb+1),x,k*(curb+walkWidth),white)
  p.ground(50*k,0,56*k,0,asphalt)
  for(const x of [12,29,47])p.dot(x*k,0,k*(1-curb),'polished_basalt[axis=y]')
  // Alternate the arms. Two facing gantries at every tree gap make the
  // street look like a repeated gate, especially from a walking camera.
  for(const x of [-39*k,19*k]){
   f.dot(x,1,z,grey)
   f.post(x,z,2,6,'andesite_wall[up=true]')
   f.box(x,7,z,x,7,z-3*k,slab)
   f.dot(x,6,z-3*k,light)
  }
  for(const x of k<0?[-37,28]:[-32,35]){
   f.box(x,1,z,x+4,1,z,railX)
   for(const u of [x,x+4])f.dot(u,1,z,grey)
  }
  // Short bollards mark the corners without masking either shopfront.
  f.dot(7*k,1,z,'polished_blackstone_wall[up=true]')
  f.dot(7*k,2,z,'smooth_stone_slab')
 }
 // Leave the paved run on the shop side of the trees clear.
 f.box(-49,1,-curb,-48,2,-curb,'green_concrete')
 f.box(-49,3,-curb,-48,3,-curb,'dark_prismarine_slab')
 f.dot(-48,2,-curb,'yellow_terracotta')
 scooter(f.at(-16,-curb),'cyan_terracotta')
 scooter(f.at(46,curb,180),'red_terracotta')
}

// The two shops on the inside corners turn onto the lane. The other
// corners have ground-floor stairwells, so only carry their cornices.
function corners(s:Site){
 const f=s.green
 for(const i of [-1,1])for(const j of [-1,1]){
  const shop=i!==j,c=i>0?'green_concrete':'red_terracotta'
  const a=f.at(6*i,(shopLine+6)*j,i>0?90:270)
  s.paving.ground(5*i,shopLine*j,5*i,(shopLine+12)*j,'stone_bricks')
  a.box(-6,4,1,6,4,1,shop?c:stone)
  a.box(-6,5,1,6,5,1,'smooth_quartz_slab')
  for(const x of [-6,0,6])a.post(x,1,1,3,grey)
  if(shop){
   a.box(-5,3,1,5,3,1,'polished_andesite_slab[type=top]')
   // One green pharmacy cross, one red and cream striped valance.
   if(i>0){
    a.box(3,4,2,5,6,2,c)
    a.post(4,3,4,6,white)
    a.box(3,5,3,5,5,3,white)
   }else for(let x=1;x<=6;x++)a.dot(x,3,2,x%2?'quartz_slab':'brick_slab')
   for(const x of [-5,4]){
    a.dot(x,1,1,'composter')
    a.dot(x,2,1,'flowering_azalea_leaves[persistent=true]')
   }
  }
  for(const h of [10,20]){
   a.box(1,h+1,1,3,h+1,1,slab)
   a.dot(2,h+2,1,'iron_block')
   a.dot(2,h+2,2,'iron_trapdoor[facing=south,open=true]')
  }
 }
}

function saloon(a:Layer,color:string,taxi=false){
 for(const i of [-1,1]){
  for(const z of [-2,1])a.dot(i,1,z,'black_concrete')
  a.dot(i,2,2,light)
  a.dot(i,2,-3,'red_terracotta')
 }
 a.box(-1,1,-1,1,1,0,color)
 a.box(-1,2,-2,1,2,1,taxi?'white_concrete':color)
 a.box(-1,3,-2,1,3,0,'gray_stained_glass')
 a.box(-1,4,-2,1,4,0,slab)
 a.box(0,1,-3,0,2,2,color)
 a.dot(0,1,2,'blue_concrete')
 for(const i of [-1,1]){
  a.dot(i,3,-1,color)
  a.dot(i,2,1,color)
 }
 if(taxi)a.dot(0,4,-1,'yellow_concrete')
}

function backCourts(s:Site){
 const rear=rearLane+7,marketLine=rearLane+16
 const p=s.paving,f=s.green,detail=s.layer('职工楼 · 封阳台、门斗与外机')
 for(const k of [-1,1]){
  const turn=k<0?0:180
  // Each L turns one corner of the service loop. The junctions are
  // shared with the main street by the road compiler.
  s.road(k<0?'榕北里 · 邮电路':'榕南里 · 百货路',[[-60*k,k*rearLane],[60*k,k*rearLane],[60*k,-rearLane*k]],5,1)
  const market=k===1
  s.building(market?'榕南农贸市场':'榕北里 · 新公寓',0,k*marketLine,17,15,market?2:10,{
   rotation:turn,style:market?'shop':'residential',use:market?'retail':'apartment',
   wall:market?tile:'white_terracotta',trim:white,facade:market?'frame':'loggia',
   crown:'parapet',glass:market?'glass':'light_blue_stained_glass'})
  const a=f.at(0,k*marketLine,turn)
  p.ground(-9,k*(marketLine-2),9,k*(marketLine-1),'stone_bricks')
  for(const j of [-1,1]){
   p.ground(j*5,k*(rear-3),j*8,k*(marketLine-3),'stone_bricks')
   streetTree(a.at(7*j,7),'banyan',53+24*k+j)
   a.post(j*5,3,1,3,grey)
   if(market){
    for(let x=2;x<=6;x++){
     a.dot(x*j,3,3,x%2?white:'red_terracotta')
     a.dot(x*j,1,1,'composter')
     a.dot(x*j,2,1,x%2?'melon':'pumpkin')
    }
   }else{
    for(let h=6;h<=46;h+=5){
     a.box(j*4,h-1,1,j*7,h-1,1,white)
     a.box(j*4,h,1,j*7,h,1,railX)
    }
   }
  }
  a.box(-8,4,1,8,4,3,market?'dark_prismarine':white)
  a.box(-8,5,3,8,5,3,market?'green_concrete':'cyan_terracotta')
  a.box(-2,4,2,2,4,2,light)
  for(const j of [-1,1]){
   const x=j*31,n=5+(k===j?1:0)
   s.building((k<0?'榕北里':'榕南里')+(j<0?'西':'东')+'座',x,k*rear,35,13,n,{
    rotation:turn,style:'residential',use:'apartment',split:true,facade:'frame',
    glass:'glass',wall:k===j?'white_terracotta':'smooth_sandstone',trim:stone,
    crown:'classic',roof:k===j?'bricks':'gray_concrete',floor:'birch_planks',finish:'warm'})
   bays(detail.at(x,k*rear,turn),n,j+k+4)
   p.ground(j*6,k*(rear-3),j*56,k*(rear-1),'stone_bricks')
   p.ground(x-2,k*(rear-3),x+2,k*(rear-1),stone)
   p.ground(j*6,k*(shopLine+13),j*55,k*(shopLine+13),'andesite')
   bikes(f.at(j*54,k*(rear+4),turn),4,k===j?'green_concrete':'cyan_terracotta')
   for(const t of [10,20,43]){
    f.ground(j*t-2,k*(rear-3),j*t+2,k*(rear-1),'moss_block')
    if(t===10)f.tree(j*t,k*(rear-3))
    else{
     // These beds sit directly below the workers' projecting balconies.
     f.box(j*t-2,1,k*(rear-3),j*t+2,1,k*(rear-3),'azalea_leaves[persistent=true]')
     f.box(j*t-1,2,k*(rear-3),j*t+1,2,k*(rear-3),'flowering_azalea_leaves[persistent=true]')
    }
   }
   f.at(x+j*5,k*(rear-2),turn).bench(0,0)
   f.tree(j*51,k*marketLine,true)
  }
 }
}

// Short cross streets terminate the two sightlines on real facades.
function ends(s:Site){
 const p=s.paving,g=s.green
 for(const east of [-1,1]){
  const rot=east>0?90:270,x=east*68,n=east>0?4:9
  s.building(east>0?'榕城百货':'邮电公寓',x,0,35,15,n,{
   rotation:rot,use:east>0?'retail':'apartment',style:east>0?'shop':'residential',
   facade:'ribbon',wall:tile,trim:white,glass:east>0?'brown_stained_glass':'light_blue_stained_glass',
   floorPlans:{0:{use:'retail',facade:'frame'}},crown:'parapet'})
  const a=g.at(x,0,rot)
  p.ground(65*east,-19,67*east,19,stone)
  // The road already owns the seven central paving blocks at X ±64.
  for(const j of [-1,1])p.ground(64*east,4*j,64*east,19*j,stone)
  a.box(-17,4,1,17,4,3,white)
  a.box(-17,5,3,17,5,3,east>0?red:'dark_prismarine')
  for(const j of [-16,-10,-4,4,10,16]){
   a.post(j,3,1,3,grey)
   a.dot(j,3,2,light)
  }
  if(east>0)lettering(a.at(0,1),8,'百货','red_concrete')
  else{
   for(const j of [-12,-6,6,12])a.box(j,6,1,j+1,n*5,1,'cyan_terracotta')
   lettering(a.at(0,2),6,'邮电','dark_prismarine')
  }
  for(const j of [-1,1]){
   streetTree(a.at(j*13,4),'camphor',31+j+east*5)
  }
 }
}

export function shopUnit(){
 const s=new Site()
 s.building('榕荫路 · 1号商住楼',0,0,25,13,6,{...shopBody(0),assembly:{recipe:'shop-house',version:1}})
 return s
}

export function shaded(){
 const s=new Site(),p=s.paving
 // The rounded walk ends at the first row of the two forecourts.
 const end=64-curb-walkWidth
 s.road('榕荫路',[[-end,0],[end,0]],curb*2+1,walkWidth,true)
 s.road('里弄横街',[[0,-rearLane-9],[0,rearLane+9]],5,2)
 for(const [i,x] of [-43,-18,18,43].entries()){
  shopHouse(s,x,-shopLine,0,[6,6,7,5][i],i*2)
  shopHouse(s,x,shopLine,180,[5,7,6,6][i],i*2+1)
 }
 backCourts(s)
 ends(s)
 corners(s)
 shadedTrees(s,curb)
 const f=s.green
 crossing(p,f)
 saloon(f.at(-61,shopLine-2,180),'green_concrete',true)
 saloon(f.at(61,1-shopLine,0),'white_concrete')
 return s
}
