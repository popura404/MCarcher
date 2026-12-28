import {Layer,Site,white,tile,stone,grey,red,blue,sky,iron,slab,light,railX,hedge} from './site'
import {street,canopy,shops} from './street'
import {lettering,parking,kiosk} from './details'
import {streetTree} from './shaded-trees'

// Continue the lines of the portico out to the public pavement.
function forecourt(a:Layer,half:number,depth:number,base:string,edge:string){
 a.ground(-half,1,half,depth,base)
 a.ground(-half,depth,half,depth,edge)
 a.ground(-2,1,2,depth,stone)
 for(const k of [-1,1]){
  a.ground(k*3,1,k*3,depth,edge)
  for(let x=6;x<=half;x+=6)a.ground(k*x,1,k*x,depth,edge)
  for(let z=3;z<=depth;z+=3)a.dot(3*k,0,z,'chiseled_stone_bricks')
 }
}

function flowerBed(a:Layer){
 a.ground(-3,0,3,1,'moss_block')
 a.box(-3,1,0,3,1,0,hedge)
 a.box(-1,2,0,1,2,0,'flowering_azalea_leaves[persistent=true]')
 a.box(-3,1,1,3,1,1,slab)
 for(const x of [-3,3])a.dot(x,1,0,'chiseled_stone_bricks')
}

// A recessed curtain wall between two white flanks. Mullions turn into
// the upper cornice, with the plant screen at the back of each slab.
function wings(l:Layer,n:number,half:number,glass:string){
 const h=n*5
 for(const k of [-1,1]){
  l.box(k*(half-1),1,1,k*half,h+2,2,tile)
  l.box(k*5,5,1,k*6,h+2,2,white)
  for(let y=9;y<h;y+=5)l.box(k*7,y,1,k*(half-2),y,1,'quartz_slab')
 }
 l.box(-4,5,1,4,h,1,glass)
 for(const x of [-3,0,3])l.post(x,2,5,h,iron)
 l.box(-half,h+1,1,half,h+2,2,white)
 l.box(-8,h+2,-11,8,h+5,-5,'light_gray_concrete')
 for(let i=-7;i<8;i+=2)l.box(i,h+3,-12,i,h+5,-4,iron)
 canopy(l,7)
}

export function convention(){
 const s=new Site(),{paving:p,green:g}=s
 street(s,'北苑路 · 会展接待区','宾馆东路',-9,false,[-62,44],0)
 s.road('会务环路',[[-62,-55],[-62,-136],[44,-136],[44,-55],[-62,-55]],9,2)
 s.road('接待车道',[[-109,-55],[101,-55]],9,2)
 s.road('公寓北街',[[-109,-136],[101,-136]],9,2)
 s.road('东西车行入口',[[-62,0],[-62,-55],[44,-55],[44,0]],7,2)
 const back=s.layer('双楼 · 银白竖肋和退台机房')
 for(const x of [-81,65])parking(g.at(x-15,-179),6,[white,'','gray_concrete','','red_terracotta',white])
 for(const x of [-102,53])parking(g.at(x,-48),6,['black_concrete','',iron,'','blue_terracotta',''])
 for(const k of [-1,1]){
  for(const j of [20,34,46])g.tree(-9+k*j,-45)
  for(let i=0;i<4;i++)g.tree(-9+k*50,-150-i*8)
  for(const d of [15,39])flowerBed(g.at(-9+k*d,-15))
 }
 const side=s.layer('公寓门廊')
 for(const [i,x] of [-82,-34,16,65].entries()){
  const n=[11,20,18,13][i],twin=i===1||i===2
  s.building(['北苑会展城 · 运动员公寓','汇宾写字楼','新闻大厦','北苑公寓'][i],x,-149,35,19,n,
   {style:twin?'shop':'residential',use:twin?'office':'apartment',facade:twin?'ribbon':'loggia',
    glass:twin?'brown_stained_glass':sky,wall:tile,trim:twin?'light_gray_concrete':white,
    crown:twin?'parapet':'plant',bay:5,floorPlans:{0:{facade:'frame',use:'lobby'}}})
  const a=back.at(x,-149)
  if(twin)wings(a,n,17,'brown_stained_glass')
  else canopy(side.at(x,-149),5)
  forecourt(p.at(x,-149),18,6,stone,grey)
  for(const k of [-1,1])flowerBed(g.at(x+12*k,-147))
 }
 // Rear facades belong to a separate layer to keep tall, sparse bounding
 // boxes local. The ring encloses the entire garden, not individual towers.
 for(const k of [-1,1]){
  const x=k<0?-76:58,rotation=k<0?270:90
  const strip=s.layer(k<0?'西宾馆 · 蓝窗竖梃':'东宾馆 · 茶玻竖梃')
  for(const [i,z] of [-114,-78].entries()){
   const n=k<0?15-i*4:12-i*4
   s.building((k<0?'西苑宾馆':'东苑宾馆')+(i?'南楼':'北楼'),x,z,29,17,n,
    {rotation,glass:k<0?sky:'brown_stained_glass',use:'apartment',trim:'light_gray_concrete',
     floorPlans:{0:{use:'lobby'},1:{use:'cafe'}}})
   wings(strip.at(x,z,rotation),n,14,k<0?blue:'brown_stained_glass')
   forecourt(p.at(x,z,rotation),14,7,'polished_diorite',grey)
   for(const d of [-10,10])flowerBed(g.at(x,z,rotation).at(d,3))
  }
  for(const z of [-123,-104,-88,-67])g.tree(k<0?-69:51,z)
  for(let z=-126;z<=-66;z+=10)g.tree(k<0?-103:87,z)
 }
 const low=s.layer('会场门廊、柱列与国宾旗阵')
 const fins=s.layer('会议中心 · 竖肋')
 for(const [i,x] of [-86,-36,18,68].entries()){
  const centre=i===1||i===2
  s.building(['康体中心','国际会议厅','广播电视中心','友谊商厦'][i],x,-23,centre?39:33,17,centre?6:4,
   {use:centre?'meeting':'retail',glass:'brown_stained_glass',trim:white,wall:'white_terracotta',
    facade:centre?'frame':'ribbon',bay:6,crown:centre?'parapet':'plant',floorPlans:{0:{use:'lobby'}}})
  const a=low.at(x,-23)
  if(centre){
   a.box(-19,9,1,19,10,6,white)
   a.box(-19,10,7,19,10,7,'polished_granite')
   for(let j=-18;j<=18;j+=6)if(j)a.post(j,5,1,8,'quartz_pillar')
   for(let j=-17;j<=17;j+=2)fins.post(x+j,-22,11,31,tile)
  }else canopy(a)
  forecourt(p.at(x,-23),centre?19:16,10,'polished_granite','smooth_sandstone')
 }
 for(const k of [-1,1])for(let i=0;i<5;i++){
  const x=-9+k*4,z=-18-i*6
  low.post(x,z,1,9,iron);low.box(x+k,8,z,x+k*3,9,z,[red,blue,white,'lime_terracotta','orange_concrete'][i])
 }
 // This entrance is a pedestrian axis, so carry the forecourt through
 // the break in the avenue paving as far as the public sidewalk.
 p.ground(-16,-48,-2,-9,tile)
 for(const x of [-13,-5])p.ground(x,-48,x,-9,red)
 for(let z=-45;z<-13;z+=6){
  p.ground(-12,z,-6,z,stone)
  for(const x of [-13,-5])p.dot(x,0,z,grey)
 }
 // Terraced central fountain with four radial promenades and a brass loop.
 const park=s.layer('中庭 · 林荫、同心泉池与金环')
 const q=park.at(-9,-96)
 q.ground(-46,-33,46,34,'moss_block')
 q.oval(0,0,38,30,0,'polished_granite')
 q.oval(0,0,35,27,0,stone)
 q.oval(0,0,30,22,0,'moss_block')
 q.ground(-5,-33,5,34,tile);q.ground(-46,-3,46,3,tile)
 for(const k of [-1,1]){
  q.ground(4*k,-33,4*k,34,'polished_granite')
  q.ground(-46,3*k,46,3*k,'polished_granite')
  for(const j of [21,28])q.ground(-3,j*k,3,j*k,stone)
  for(const j of [24,31,38])q.ground(j*k,-2,j*k,2,stone)
 }
 q.oval(0,0,18,14,0,'polished_granite')
 q.oval(0,0,14,11,0,white);q.oval(0,0,12,9,0,'water[level=0]')
 q.oval(0,0,6,4,1,grey)
 for(let y=-7;y<=7;y++){
  const r=Math.round(Math.sqrt(49-y*y))
  if(!r)q.box(-4,y+9,-1,4,y+10,1,'gold_block')
  else for(const k of [-1,1])q.box(k*r-1,y+9,-1,k*r+1,y+10,1,'gold_block')
 }
 for(const k of [-1,1])for(const i of [-1,1]){
  q.box(k*9,1,i*5,k*11,1,i*6,slab)
  q.post(k*10,i*5,2,4,sky)
  // Preserve the four radial views from the lobbies to the fountain.
  for(const j of [14,30])streetTree(q.at(j*k,i*32,i>0?0:180),'camphor',j*53+17*k+i)
  for(const j of [12,26])streetTree(q.at(44*k,i*j,k>0?270:90),'banyan',j*31+17*i+k)
  const seat=q.at(k*14,i*17,i>0?180:0)
  seat.ground(-3,-2,3,1,stone)
  seat.bench(0,0)
  seat.box(-3,1,-2,3,1,-2,hedge)
  for(const x of [-3,3])seat.dot(x,2,-2,'flowering_azalea_leaves[persistent=true]')
  flowerBed(q.at(k*23,i*9,i>0?180:0))
  q.post(k*7,i*23,1,3,grey)
  q.dot(k*7,4,i*23,light)
  q.dot(k*7,5,i*23,slab)
 }
 return s
}

function crown(a:Layer,h:number,color:string){
 // An octagonal rooftop lantern, stepped at the corners, with antenna.
 for(let i=0;i<=10;i++){
  const r=i<6?11:17-i,w=Math.round(r*.6),y=h+2+i
  const m=i===0||i>=6?iron:color
  a.box(-r,y,-12-w,r,y,-12+w,m);a.box(-w,y,-12-r,w,y,-12+r,m)
  a.box(-r+2,y,-12-r+2,r-2,y,-12+r-2,m)
 }
 for(const j of [-6,0,6]){
  a.post(j,-1,h+3,h+7,white)
  a.post(j,-12,h+13,h+17,iron)
 }
 a.post(0,-12,h+18,h+24,'light_gray_concrete')
 a.dot(0,h+25,-12,light)
}

export function electronics(){
 const s=new Site(),{paving:p,green:g}=s
 street(s,'深港路 · 电子市场段','配套东路',-9,true)
 s.road('晶华北路 · 电子街',[[-9,0],[-9,-171]],11,2,true)
 s.road('通讯市场街',[[-108,-58],[101,-58]],7,2,true)
 s.road('电脑城后街',[[-108,-128],[101,-128]],5,3)
 s.road('西侧装卸巷',[[-66,-58],[-66,-96],[-108,-96],[-108,-128]],5)
 s.road('东侧装卸巷',[[48,-58],[48,-96],[101,-96]],5)
 // Align the zebra stripes with the side streets' pedestrian corners.
 for(const z of [-128,-58])for(const k of [-1,1]){
  const crossing=z+7*k
  p.ground(-14,crossing-1,-4,crossing+1,'gray_concrete')
  for(let x=-14;x<=-4;x+=2)p.ground(x,crossing-1,x,crossing+1,white)
  p.ground(-9+k,crossing+3*k,-9+5*k,crossing+3*k,white)
 }
 const right=s.layer('交易馆与光电中心前屏')
 // Preserve a 25-block opening all the way between the two tall screens.
 for(const [i,x] of [-83,-40,22,65].entries()){
  const n=[11,24,6,15][i],glass=[sky,blue,'brown_stained_glass','green_stained_glass'][i]
  s.building(['晶华电子街 · 电讯大楼','晶华数码大厦','会展交易馆','光电中心'][i],x,-143,37,i===1?25:21,n,{
   wall:i===1?'cyan_terracotta':tile,glass,trim:i===1?'cyan_concrete':grey,facade:i%2?'frame':'ribbon',
   use:i===2?'retail':'office',crown:'plant',floorPlans:{0:{use:'retail'},1:{use:'retail'}}})
  const a=(i>=2?right:s.layer(i?'数码大厦前屏':'电讯楼前屏')).at(x,-143)
  wings(a,n,18,glass)
  if(i===1)crown(s.layer('八角塔冠与天线').at(x,-143),n*5,blue)
  if(i===3)for(let j=0;j<4;j++)a.box(-14+j*3,77+j*3,-12+j,14-j*3,79+j*3,-4-j,j%2?white:glass)
  forecourt(p.at(x,-143),18,9,'polished_diorite',grey)
  for(const j of [-12,12])flowerBed(g.at(x+j,-139))
  g.grove(x-18,-179,x+18,-172,9)
 }
 const mall=s.layer('电子城 · 林荫、竖招与连续骑楼')
 const signs=s.layer('南广场 · 电子百货招牌')
 const colors=['blue_concrete','orange_concrete','red_concrete','cyan_concrete','yellow_concrete']
 for(const x of [-60,32]){
  p.ground(x,-122,x+9,-64,grey)
  for(const z of [-115,-84])parking(g.at(x+8,z,90),4,['white_concrete','',red,'light_gray_concrete'])
 }
 for(const [i,x] of [-102,56].entries()){
  parking(g.at(x,-49),5,['black_concrete','',iron,'',colors[i]])
  p.ground(x,-40,x+25,-36,grey)
 }
 for(const x of [-64,45]){
  p.ground(x-8,-35,x+8,-13,'polished_diorite')
  for(const z of [-33,-23,-14])g.tree(x-6,z)
  kiosk(g.at(x,-29),'green_concrete')
  kiosk(g.at(x,-17),'orange_concrete')
 }
 for(const k of [-1,1]){
  const x=k===-1?-25:7,rotation=k<0?270:90
  const curb=-9+k*8
  // The public road includes a two-block verge. A recessed arcade
  // and a jointed granite walk run continuously beyond the tree pits.
  for(const [z,end,depth] of [[-169,-134,4],[-122,-64,7],[-52,-13,7]]){
   p.ground(curb,z,curb+k*depth,end,stone)
   p.ground(curb,z,curb,end,grey)
   p.ground(curb+k*depth,z,curb+k*depth,end,'stone_bricks')
   for(let t=z+2;t<end;t+=6){
    p.ground(curb+k,t,curb+k*depth,t,grey)
    p.dot(curb+2*k,0,t,'chiseled_stone_bricks')
   }
  }
  for(const [i,z] of [-108,-78,-34].entries()){
   const n=(k===1?[8,5,4]:[5,7,3])[i],color=colors[i+(k+1)]
   s.building((k<0?'西':'东')+['街 · 元件批发城','街 · 通讯商厦','街 · 家电商场'][i],x,z,i===2?29:27,23,n,
    {rotation,facade:'ribbon',wall:tile,trim:'light_gray_concrete',glass:k<0?blue:sky,
     use:'retail',bay:5,crown:i===1?'plant':'parapet'})
   const a=mall.at(x,z,rotation)
   if(i===2){
    const sign=signs.at(x+k*11,-19)
    lettering(sign,7,k===1?'百货':'电子',k===1?'red_concrete':'blue_concrete')
    sign.box(-11,5,0,11,5,3,white)
    for(const j of [-9,-5,5,9])sign.post(j,2,1,4,grey)
    p.ground(x+k*11-11,-19,x+k*11+11,-13,stone)
    for(const j of [-8,8])flowerBed(g.at(x+k*11+j,-15))
   }
   a.box(-13,5,1,13,5,3,white)
   a.box(-13,5,4,13,5,4,color)
   a.box(-13,6,4,13,6,4,slab)
   for(let j=-12;j<=12;j+=6){
    if(j)a.post(j,3,1,4,iron)
    a.dot(j,5,2,light)
   }
   p.at(x,z,rotation).ground(-2,1,2,6,'polished_diorite')
   // Projecting lightboxes have separate faces for both flows of traffic.
   for(const j of [-9,9]){
    const top=Math.min(25,5*n-(j>0?1:3))
    a.box(j,7,1,j,top,4,white)
    a.box(j-1,8,2,j+1,top,4,colors[(Math.abs(j)+i+(j<0?1:0))%5])
    for(let y=9;y<top;y+=3)a.box(j-1,y,3,j+1,y,4,light)
   }
  }
  const j=k<0?-88:70
  for(const [i,z] of [-107,-74,-22].entries()){
   shops(s,g,j,z,(k<0?'华西':'华东')+['配件市场','电脑书店','百货商场'][i],i+3,colors[i+(k+1)],29)
   forecourt(p.at(j,z),15,i===0?6:9,'polished_granite',stone)
  }
  const row=k<0?[-160,-141,-117,-100,-86,-69,-44,-26]:[-154,-139,-114,-95,-83,-72,-46,-38,-23]
  for(const [i,z] of row.entries()){
   streetTree(mall.at(curb,z,rotation),i%3===1?'banyan':'camphor',1997+z*17+k)
  }
  for(const z of k<0?[-151,-92,-38]:[-144,-103,-30]){
   mall.post(curb,z,1,6,'polished_basalt[axis=y]')
   mall.box(curb,7,z,curb-3*k,7,z,slab)
   mall.dot(curb-3*k,6,z,light)
  }
  for(let z=-165;z<=-15;z+=11)if(Math.abs(z+58)>8&&Math.abs(z+128)>8&&Math.abs(z+96)>7&&(k>0||z<-128||z>-96))g.tree(k<0?-107:90,z)
 }
 const arch=mall.at(-9,-16)
 for(const k of [-1,1]){
  arch.box(k*13,1,-1,k*14,11,1,iron)
  arch.box(k*13,9,-1,k*14,11,1,'orange_concrete')
  for(let i=0;i<=12;i++){
   const y=11+Math.floor(Math.sqrt(144-i*i)*.45)
   arch.box(k*i,y-2,-1,k*i,y,1,'blue_concrete')
   arch.dot(k*i,y+1,0,light)
  }
 }
 // A two-sided marquee, read in the direction of approach.
 for(const turn of [0,180]){
  const panel=arch.at(0,0,turn)
  panel.box(-9,9,1,9,15,1,'red_concrete')
  panel.box(-9,8,1,9,8,1,railX)
  for(const x of [-7,-3,1,5]){
   for(const y of [10,14])panel.box(x,y,2,x+2,y,2,'ochre_froglight')
   if(x===-7){
    panel.box(x,12,2,x+2,12,2,'ochre_froglight')
    panel.dot(x,11,2,'ochre_froglight')
    panel.dot(x+2,13,2,'ochre_froglight')
   }else for(const u of [x,x+2])panel.post(u,2,11,13,'ochre_froglight')
  }
 }
 return s
}
