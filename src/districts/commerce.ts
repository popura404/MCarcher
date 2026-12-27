import {Layer,Site,white,tile,stone,grey,red,blue,sky,iron,slab,light,railX,hedge} from './site'
import {street,canopy,shops} from './street'
import {lettering,parking,kiosk} from './details'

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
 street(s,'北苑路 · 会展接待区','宾馆东路',-9,false,[-62,44])
 s.road('会务环路',[[-62,-55],[-62,-136],[44,-136],[44,-55],[-62,-55]],7)
 s.road('接待车道',[[-109,-55],[101,-55]])
 s.road('公寓北街',[[-109,-136],[101,-136]])
 s.road('东西车行入口',[[-62,0],[-62,-55],[44,-55],[44,0]])
 const back=s.layer('双楼 · 银白竖肋和退台机房')
 for(const x of [-81,65])parking(g.at(x-15,-179),6,[white,'','gray_concrete','','red_terracotta',white])
 for(const x of [-102,53])parking(g.at(x,-49),6,['black_concrete','',iron,'','blue_terracotta',''])
 for(const k of [-1,1]){
  for(const j of [20,34,46])g.tree(-9+k*j,-45)
  for(let i=0;i<4;i++)g.tree(-9+k*50,-150-i*8,true)
  g.box(-9+k*43,1,-15,-9+k*35,1,-14,hedge)
  g.box(-9+k*21,1,-15,-9+k*11,1,-14,hedge)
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
  p.ground(x-18,-148,x+18,-142,stone)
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
   p.ground(x-k,z-15,x-k*8,z+15,'polished_diorite')
  }
  const j=k<0?-89:71
  for(let h=-16;h<=16;h+=8)g.tree(j+h,-181)
  for(let z=-126;z<=-66;z+=10)g.tree(k<0?-103:87,z,true)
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
  p.ground(x-17,-22,x+17,-13,'polished_granite')
 }
 for(const k of [-1,1])for(let i=0;i<5;i++){
  const x=-9+k*4,z=-18-i*6
  low.post(x,z,1,9,iron);low.box(x+k,8,z,x+k*3,9,z,[red,blue,white,'lime_terracotta','orange_concrete'][i])
 }
 p.ground(-15,-49,-3,-9,tile)
 for(let x=-13;x<-3;x+=8)p.ground(x,-49,x,-9,red)
 // Terraced central fountain with four radial promenades and a brass loop.
 const park=s.layer('中庭 · 同心泉池与金环')
 const q=park.at(-9,-96)
 q.ground(-47,-34,47,34,'moss_block')
 q.oval(0,0,38,30,0,'polished_granite')
 q.oval(0,0,35,27,0,stone)
 q.oval(0,0,30,22,0,'moss_block')
 q.ground(-5,-34,5,34,tile);q.ground(-47,-3,47,3,tile)
 q.oval(0,0,18,14,0,'polished_granite')
 q.oval(0,0,14,11,0,white);q.oval(0,0,12,9,0,'light_blue_concrete')
 q.oval(0,0,6,4,1,grey)
 for(let y=-7;y<=7;y++){
  const r=Math.round(Math.sqrt(49-y*y))
  if(!r)q.box(-4,y+9,-1,4,y+10,1,'gold_block')
  else for(const k of [-1,1])q.box(k*r-1,y+9,-1,k*r+1,y+10,1,'gold_block')
 }
 for(const k of [-1,1])for(const i of [-1,1]){
  q.box(k*9,1,i*5,k*11,1,i*6,slab)
  q.post(k*10,i*5,2,4,sky)
  for(const j of [10,20,30,41])g.tree(-9+j*k,-96+i*31)
  for(const j of [10,20])g.tree(-9+42*k,-96+i*j)
  q.box(k*10,1,i*16,k*18,1,i*16,hedge)
  q.bench(k*14,i*19)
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
 s.road('晶华北路 · 电子街',[[-9,0],[-9,-176]],9,3,true)
 s.road('通讯市场街',[[-108,-58],[101,-58]],7,2,true)
 s.road('电脑城后街',[[-108,-128],[101,-128]],5,3)
 s.road('西侧装卸巷',[[-66,-58],[-66,-96],[-108,-96],[-108,-128]],5)
 s.road('东侧装卸巷',[[48,-58],[48,-96],[101,-96]],5)
 const right=s.layer('交易馆与光电中心前屏')
 for(const [i,x] of [-83,-35,18,65].entries()){
  const n=[11,24,6,15][i],glass=[sky,blue,'brown_stained_glass','green_stained_glass'][i]
  s.building(['晶华电子街 · 电讯大楼','晶华数码大厦','会展交易馆','光电中心'][i],x,-143,37,i===1?25:21,n,{
   wall:i===1?'cyan_terracotta':tile,glass,trim:i===1?'cyan_concrete':grey,facade:i%2?'frame':'ribbon',
   use:i===2?'retail':'office',crown:'plant',floorPlans:{0:{use:'retail'},1:{use:'retail'}}})
  const a=(i>=2?right:s.layer(i?'数码大厦前屏':'电讯楼前屏')).at(x,-143)
  wings(a,n,18,glass)
  if(i===1)crown(s.layer('八角塔冠与天线').at(x,-143),n*5,blue)
  if(i===3)for(let j=0;j<4;j++)a.box(-14+j*3,77+j*3,-12+j,14-j*3,79+j*3,-4-j,j%2?white:glass)
  p.ground(x-19,-142,x+19,-134,'polished_diorite')
  g.grove(x-18,-180,x+18,-173,9)
 }
 const mall=s.layer('电子城 · 竖招、雨篷和连续骑楼')
 const signs=s.layer('南广场 · 电子百货招牌')
 const colors=['blue_concrete','orange_concrete','red_concrete','cyan_concrete','yellow_concrete']
 for(const x of [-60,32]){
  p.ground(x,-122,x+9,-64,grey)
  for(const z of [-115,-83])parking(g.at(x+8,z,90),4,['white_concrete','',red,'light_gray_concrete'])
 }
 for(const [i,x] of [-102,56].entries()){
  parking(g.at(x,-49),5,['black_concrete','',iron,'',colors[i]])
  p.ground(x,-40,x+25,-36,grey)
 }
 for(const x of [-64,45]){
  p.ground(x-8,-35,x+8,-10,'polished_diorite')
  for(const z of [-33,-23,-14])g.tree(x-6,z)
  kiosk(g.at(x,-29),'green_concrete')
  kiosk(g.at(x,-17),'orange_concrete')
 }
 for(const k of [-1,1]){
  const x=k===-1?-25:7,rotation=k<0?270:90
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
    p.ground(x+k*11-11,-19,x+k*11+11,-9,stone)
   }
   a.box(-13,5,1,13,5,5,white)
   a.box(-13,5,6,13,6,6,color)
   for(let j=-12;j<=12;j+=6)if(j)a.post(j,5,1,4,iron)
   // Projecting lightboxes have separate faces for both flows of traffic.
   for(const j of [-11,-4,4,11]){
    const top=5*n-(j>0?1:3)
    a.box(j,7,1,j,top,4,white)
    a.box(j-1,8,2,j+1,top,4,colors[(Math.abs(j)+i+(j<0?1:0))%5])
    for(let y=9;y<top;y+=3)a.box(j-1,y,3,j+1,y,4,light)
   }
   p.at(x,z,rotation).ground(-13,1,13,8,'polished_andesite')
  }
  const j=k<0?-88:70
  for(const [i,z] of [-107,-74,-22].entries()){
   shops(s,g,j,z,(k<0?'华西':'华东')+['配件市场','电脑书店','百货商场'][i],i+3,colors[i+(k+1)],29)
   p.ground(j-15,z+1,j+15,z+(i===0?6:9),'polished_granite')
  }
  for(let z=-116;z<=-18;z+=9){
   if(Math.abs(z+58)<9||[-108,-78,-34].some(v=>Math.abs(z-v)<4))continue
   const t=-9+k*9
   g.post(t,z,1,8,'jungle_log')
   for(const j of [-3,0,3]){
    g.box(t-2,9,z+j/3,t+2,9,z+j/3,'jungle_leaves[persistent=true]')
    g.box(t+j/3,9,z-2,t+j/3,9,z+2,'jungle_leaves[persistent=true]')
   }
   g.post(t,z,10,10,'jungle_leaves[persistent=true]')
  }
  for(let z=-165;z<=-15;z+=11)if(Math.abs(z+58)>8&&Math.abs(z+128)>8&&Math.abs(z+96)>7&&(k>0||z<-128||z>-96))g.tree(k<0?-107:90,z)
 }
 const arch=mall.at(-9,-16)
 for(const k of [-1,1]){
  arch.box(k*9,1,-1,k*10,10,1,iron)
  arch.box(k*9,9,-1,k*10,10,1,'orange_concrete')
  for(let i=0;i<=8;i++){
   const y=11+Math.floor(Math.sqrt(64-i*i)*.45)
   arch.box(k*i,y-2,-1,k*i,y,1,'blue_concrete')
   arch.dot(k*i,y+1,0,light)
  }
 }
 arch.box(-8,10,1,8,12,1,'red_concrete')
 arch.box(-8,9,1,8,9,1,railX)
 return s
}
