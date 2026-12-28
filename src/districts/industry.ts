import {Site,Layer,white,tile,stone,grey,red,blue,sky,iron,slab,light,railX,railZ,hedge} from './site'
import {gate,street,bikes,canopy} from './street'
import {lettering,parking} from './details'
import {court} from './sports'
import {streetTree} from './shaded-trees'

// 49 × 33, column-free central gangway. High windows, trusses and four
// parallel north lights cover two banks of machines on the factory floor.
function weaving(a:Layer,trim:string){
 const brick='bricks'
 a.ground(-24,-32,24,0,'andesite')
 a.ground(-3,-31,3,0,stone)
 for(const k of [-1,1]){
  a.ground(4*k,-31,4*k,0,'yellow_concrete')
  for(const z of [-32,0])a.box(22*k,1,z,23*k,9,z,brick)
  a.box(k*24,1,-32,k*24,9,0,brick)
  for(let i=-31;i<=-2;i+=5)a.box(k*24,3,i,k*24,7,i+2,sky)
  for(let x=7;x<24;x+=6){
   for(const z of [0,-32]){
    a.box(k*(x-3),1,z,k*(x+2),9,z,brick)
    a.box(k*(x-2),3,z,k*x,7,z,'light_gray_stained_glass')
    a.box(k*(x-3),1,z,k*(x-3),9,z,grey)
   }
  }
  for(let z=-29;z<=-5;z+=6){
   a.box(6*k,1,z,21*k,1,z+2,grey)
   a.box(6*k,2,z,21*k,2,z+2,trim)
   a.box(6*k,3,z+1,21*k,3,z+1,iron)
   for(let i=7;i<=21;i+=2)a.dot(k*i,4,z+1,'quartz_pillar')
  }
 }
 a.box(-3,1,-32,3,9,-32,brick)
 a.box(-3,7,0,3,9,0,brick)
 for(const k of [-1,1])a.post(k*3,0,1,7,grey)
 a.box(-5,6,1,5,6,4,'stone_brick_slab')
 a.box(-24,9,-32,24,9,-32,grey);a.box(-24,9,0,24,9,0,grey)
 for(let i=-32;i<0;i+=8){
  a.box(-23,8,i,23,8,i,grey)
  for(const j of [-16,-8,0,8,16]){
   a.box(j-2,7,i,j+2,7,i,light)
   a.post(j,i,9,13,iron)
  }
  a.box(-24,10,i,24,13,i,'light_blue_stained_glass')
  for(let j=-24;j<=24;j+=6)a.post(j,i,10,13,iron)
  for(let j=0;j<8;j++){
   const top=13-Math.floor(j/2)
   a.box(-24,top,i+j,24,top,i+j,j===0?'light_gray_concrete':'gray_concrete')
   if(j===1)for(let x=-23;x<20;x+=6)a.box(x,top,i+j,x+4,top,i+j,sky)
   for(const k of [-1,1])a.post(k*24,i+j,10,top,brick)
  }
 }
 a.box(-24,10,0,24,10,0,slab)
}

export function chimney(l:Layer){
 for(let y=1;y<=51;y++){
  const r=y<6?4:y<19?3:2
  const state=y>32&&y%8<4?white:'bricks'
  l.box(-r,y,1-r,r,y,r-1,state);l.box(1-r,y,-r,r-1,y,r,state)
 }
 l.box(-1,46,-1,1,51,1,'air')
 for(const y of [17,33,49]){
  l.outline(-4,-4,4,4,y,slab)
  l.box(-4,y+1,4,4,y+1,4,railX);l.box(-4,y+1,-4,4,y+1,-4,railX)
  for(const k of [-1,1]){
   l.box(k*4,y+1,-3,k*4,y+1,3,railZ)
   l.box(k*2,y,0,k*4,y,0,grey)
  }
 }
}

export function waterTower(l:Layer){
 for(const x of [-3,3])for(const z of [-3,3])l.post(x,z,1,19,'stone_bricks')
 for(let i=4;i<=18;i+=6)l.outline(-3,-3,3,3,i,grey)
 for(let i=0;i<10;i++){
  const r=i<3?4+i:i<9?6:5
  const m=i===0||i===4||i===8?'light_gray_concrete':i===9?grey:'white_terracotta'
  l.box(-r,20+i,-r+2,r,20+i,r-2,m)
  l.box(-r+2,20+i,-r,r-2,20+i,r,m)
 }
 l.post(0,-2,1,20,iron)
 l.post(0,0,30,32,iron);l.dot(0,33,0,light)
}

// Leave the truck routes open. A drain course and a strip of lighter
// aggregate mark the staff walk beside each eleven-wide main drive.
function staffWalk(p:Layer,x:number,spans:number[][],modern:boolean){
 for(const k of [-1,1])for(const [start,end] of spans){
  const edge=x+8*k
  p.ground(edge,start,edge+(modern?4:2)*k,end,modern?'polished_diorite':'stone_bricks')
  p.ground(edge,start,edge,end,grey)
  for(let z=start+3;z<end;z+=12)p.dot(edge,0,z,'polished_basalt[axis=y]')
 }
}
function shade(l:Layer,x:number,k:number,z:number,modern:boolean){
 const a=l.at(x+k*9,z,k<0?270:90)
 a.ground(-3,0,3,1,'moss_block')
 a.box(-3,1,0,-2,1,0,hedge)
 a.box(2,1,0,3,1,0,modern?'flowering_azalea_leaves[persistent=true]':hedge)
 streetTree(a,modern&&z%2?'flame':'camphor',1994+z*101+k*19)
}

export function mill(){
 const s=new Site(),{paving:p,green:g}=s
 const front=street(s,'纺织路 · 一棉南门','厂东路',17,false)
 s.road('职工大道',[[17,0],[17,-176]],11,2,true)
 s.road('运棉路',[[-98,-128],[101,-128]],7)
 s.road('成品库路',[[-102,-68],[101,-68]],7)
 const admin=s.layer('一棉厂牌、门廊与宿舍晒台')
 for(const [i,x] of [-83,-42,47,79].entries()){
  const n=[3,5,2,5][i]
  s.building(['江桥一棉 · 职工俱乐部','总厂办公楼','职工食堂','单身宿舍'][i],x,-23,i<2?35:25,i<2?21:17,n,
   {style:i===3?'residential':'shop',use:(['meeting','office','cafe','apartment'] as const)[i],
    wall:i===1?'white_terracotta':'bricks',glass:'light_gray_stained_glass',facade:i===3?'loggia':'frame',
    roof:'stone_bricks',trim:i===2?'terracotta':tile,finish:'warm',split:i===3,crown:'classic'})
  canopy(admin.at(x,-23),5,'bricks')
  p.ground(x-13,-22,x+13,-13,'stone_bricks')
  p.ground(x-3,-22,x+3,-13,stone)
  for(const k of [-1,1])p.ground(x+k*4,-22,x+k*4,-13,'polished_granite')
  if(i===1)lettering(admin.at(x,-22),10,'一棉厂',red)
  if(i===3)for(let y=5;y<25;y+=5){
   admin.box(x-12,y,-22,x+12,y,-21,stone)
   admin.box(x-12,y+1,-21,x+12,y+1,-21,railX)
  }
 }
 for(const [i,x] of [-77,-19].entries())for(const [j,z] of [-141,-81].entries()){
  weaving(s.layer(['清花车间','纺纱车间','织造车间','整理车间'][2*j+i]+' · 锯齿顶与机列').at(x,z),
   j?'cyan_terracotta':'green_terracotta')
  p.ground(x-24,z+1,x+24,z+7,'andesite')
  p.ground(x-2,z+1,x+2,z+7,stone)
  p.ground(x-24,z+6,x+24,z+6,grey)
  for(const k of [-1,1]){
   p.ground(x+3*k,z+1,x+3*k,z+7,'yellow_concrete')
   for(let h=0;h<4;h++)g.box(x+k*(9+3*h),1,z+2,x+k*(10+3*h),1+h%2,z+4,'hay_block')
  }
 }
 for(const [i,z] of [-144,-85].entries()){
  s.building(i?'成品仓库':'动力车间',61,z,43,23,2,
   {style:'warehouse',wall:'bricks',trim:grey,glass:'glass',roof:'gray_concrete',facade:'frame',
    bay:5,finish:'industrial',furnished:false,crown:'plant',use:'auto'})
  p.ground(39,z+1,83,z+10,'andesite')
  for(let j=65;j<=81;j+=4)g.box(j,1,z+2,j+2,2,z+4,'spruce_planks')
 }
 chimney(s.layer('动力车间 · 红砖烟囱').at(31,-158))
 waterTower(s.layer('高架水塔').at(31,-97))
 for(const x of [-6,74]){
  s.building(x<0?'质检楼':'机修间',x,-54,25,13,2,{rotation:180,style:x<0?'shop':'warehouse',
   facade:'frame',wall:'bricks',roof:'gray_concrete',use:x<0?'office':'auto',finish:'industrial',crown:'plant'})
  p.ground(x-12,-62,x+12,-55,'andesite')
 }
 const pipe=s.layer('跨路蒸汽管架')
 for(let j=-94;j<=26;j+=12){
  if(j===14)continue
  pipe.post(j,-118,1,8,'stone_bricks')
  pipe.box(j,8,-120,j,8,-116,grey)
 }
 for(const z of [-119,-117]){
  pipe.box(-96,9,z,31,9,z,iron)
  pipe.box(31,9,-157,31,9,z,iron)
 }
 pipe.post(31,-139,1,8,grey);pipe.post(31,-150,1,8,grey)
 pipe.box(-48,9,-175,-48,9,-80,iron)
 for(const z of [-170,-148,-114,-82])pipe.post(-48,z,1,8,grey)
 for(const x of [-73,-25])pipe.box(x,9,-141,x,9,-113,iron)
 staffWalk(p,17,[[-174,-134],[-122,-74],[-62,-13]],false)
 // Break the row at the pipe rack, water tower and loading aprons.
 const walk=s.layer('一棉 · 职工大道与休息庭')
 for(const z of [-164,-146,-109,-94,-80,-26])shade(walk,17,-1,z,false)
 for(const z of [-140,-84,-42,-27])shade(walk,17,1,z,false)
 // Standard texture rails on a ballasted spur, at grade beside the hall.
 p.ground(-108,-179,-104,-79,'gravel')
 g.box(-106,1,-179,-106,1,-79,'rail[shape=north_south]')
 for(let z=-170;z<=-92;z+=14)g.post(-109,z,1,4,'polished_basalt[axis=y]')
 for(const x of [-83,-42,44])bikes(g.at(x,-58),16,'dark_prismarine')
 parking(g.at(-98,-55),6,['',red,'',grey])
 // A brick-edged rest garden between the bicycle sheds and the gate.
 p.ground(-18,-40,6,-21,'stone_bricks')
 p.ground(-18,-33,9,-29,stone)
 for(const [z,k] of [[-37,1],[-25,-1]]){
  p.ground(-17,z-2,5,z+2,'moss_block')
  for(const x of [-15,-5,4])g.tree(x,z)
  for(const x of [-10,0]){
   walk.at(x,z+3*k,k===1?0:180).bench(0,0)
   walk.box(x-3,1,z,x+3,1,z,hedge)
  }
 }
 walk.box(-16,1,-21,4,1,-21,'bricks')
 walk.box(-15,2,-21,3,2,-21,'flowering_azalea_leaves[persistent=true]')
 for(const z of [-171,-155,-141,-112,-99,-84,-56,-42])g.tree(89,z,true)
 gate(front.at(17,-16),10,red)
 for(const x of [-96,-69,-57,-28,39,57,69,89])g.tree(x,-15)
 return s
}

export function van(a:Layer,color:string){
 for(const z of [1,6])a.box(-1,1,z,1,1,z,'black_concrete')
 a.box(-1,2,0,1,5,5,white)
 a.box(-1,2,6,1,4,7,color)
 a.box(-1,4,7,1,4,7,'gray_stained_glass')
 a.box(-1,5,6,1,5,7,iron)
 a.box(-1,2,0,1,4,0,'light_gray_concrete')
 for(const x of [-1,1])a.dot(x,2,7,light)
}

function loading(a:Layer,h:number,trim:string){
 // The warehouse has a five-wide south opening slightly west of centre.
 a.box(-19,7,1,1,7,6,trim)
 a.box(-19,7,7,1,7,7,slab)
 for(const x of [-18,0]){
  a.post(x,5,1,6,iron)
  for(let y=1;y<=3;y++)a.dot(x,y,5,y%2?'yellow_concrete':'black_concrete')
 }
 for(const x of [-12,-2]){
  a.ground(x,1,x,7,'yellow_concrete')
  a.box(x,6,2,x,6,5,light)
 }
 a.box(10,1,1,16,h+3,2,white)
 a.box(11,1,3,15,h+2,3,trim)
 for(let i=3;i<h;i+=5)a.box(11,i,3,15,i+1,3,blue)
 a.box(9,h+3,1,17,h+3,4,slab)
 for(let i=10;i<=h;i+=5)a.box(-21,i,1,8,i,1,slab)
 a.box(-21,h+1,1,21,h+2,1,trim)
 for(const j of [-17,-10,-3,4]){
  a.box(j,h+1,-12,j+4,h+3,-8,'light_gray_concrete')
  a.box(j+1,h+4,-11,j+3,h+4,-9,'polished_blackstone')
  a.dot(j+2,h+4,-10,iron)
 }
}

export function industrial(){
 const s=new Site(),{paving:p,green:g}=s
 const front=street(s,'创业路 · 电子工业园','科技二路',9,true,[-57],7,4)
 s.road('园区主路',[[9,0],[9,-176]],11,2,true)
 s.road('货运专道',[[-57,0],[-57,-178]],5,2)
 const lines=['装配','测试','包装']
 for(let i=0;i<3;i++){
  const z=-153+i*43
  const l=s.layer(lines[i]+'楼 · 卸货廊、货梯井和冷却机组')
  s.road(lines[i]+'路',[[-108,z+14],[101,z+14]],7,2,false,'andesite')
  for(const [j,x] of [-84,-29].entries()){
   const n=5-(i===2?1:0),trim=['blue_concrete','cyan_concrete','light_blue_terracotta'][i]
   s.building(i+j===0?'海丰工业园 · A1 装配楼':(j?'B':'A')+(i+1)+' · '+lines[i]+'楼',x,z,43,21,n,
    {style:'warehouse',wall:'white_concrete',glass:blue,trim,roof:'light_gray_concrete',crown:'parapet',
     finish:'industrial',bay:5,use:'office',facade:'ribbon',furnished:false})
   loading(l.at(x,z),n*5,trim)
   p.ground(x-21,z+1,x+21,z+8,grey)
   for(let t=3;t<=18;t+=5){
    p.ground(x+t-1,z+2,x+t-1,z+8,white)
    if((t+i+j)%3===0)van(g.at(x+t+1,z+1),i===0?'red_concrete':'blue_concrete')
   }
  }
 }
 for(const [i,x] of [39,76].entries()){
  s.building((i?'二':'一')+'号职工宿舍',x,-153,29,17,6,
   {style:'residential',facade:'loggia',wall:'white_terracotta',use:'apartment',trim:white,roof:grey,split:true})
  p.ground(x-15,-152,x+15,-145,'stone_bricks')
  p.ground(x-3,-152,x+3,-145,stone)
  for(const k of [-1,1]){
   g.ground(x+6*k,-151,x+13*k,-148,'moss_block')
   g.tree(x+11*k,-150)
   g.bench(x+7*k,-148)
  }
  canopy(g.at(x,-153),4)
  for(let j=-10;j<=10;j+=10)g.tree(x+j,-175,true)
 }
 court(g.at(75,-117,90),true)
 s.building('职工食堂',38,-109,31,19,3,{use:'cafe',facade:'frame',glass:sky,wall:tile,roof:'cyan_concrete'})
 canopy(g.at(38,-109),6,'cyan_concrete')
 p.ground(22,-108,54,-102,'stone_bricks')
 s.building('品管中心',39,-68,31,15,4,{use:'meeting',bay:4,facade:'frame',glass:sky,trim:grey})
 p.ground(23,-67,55,-59,stone)
 for(const j of [-82,-74,-66])bikes(g.at(75,j),16,'light_blue_concrete')
 const office=s.layer('研发办公楼 · 湖蓝幕墙和格栅')
 for(const [i,x] of [-84,-25,47,79].entries()){
  const n=[2,7,5,3][i]
  s.building(['物流中心','行政办公楼','研发楼','产品展厅'][i],x,-23,i<2?35:25,15,n,
   {style:i?'shop':'warehouse',glass:blue,trim:i?white:grey,roof:'cyan_concrete',wall:tile,crown:'plant',
    use:i===3?'retail':i?'office':'auto',floorPlans:i?{0:{use:'lobby',facade:'frame'}}:undefined})
  p.ground(x-16,-22,x+16,-13,'polished_diorite')
  if(!i)continue
  p.ground(x-4,-22,x+4,-13,stone)
  for(const k of [-1,1]){
   p.ground(x+5*k,-22,x+5*k,-13,grey)
   g.ground(x+8*k,-20,x+12*k,-16,'moss_block')
   g.tree(x+10*k,-18)
   g.box(x+8*k,1,-16,x+12*k,1,-16,hedge)
  }
  const l=office.at(x,-23)
  canopy(l)
  l.box(-4,5,1,4,n*5+1,1,blue)
  for(const j of [-5,0,5])l.post(j,2,5,n*5+2,iron)
  l.box(-7,n*5+2,1,7,n*5+2,3,white)
 }
 for(const x of [-101,-42,36,68])parking(g.at(x,-47),5,['','gray_concrete',white,'',red])
 staffWalk(p,9,[[-174,-145],[-133,-102],[-90,-59],[-47,-13]],true)
 const walk=s.layer('海丰 · 园区树池、午休座椅与花坛')
 for(const k of [-1,1]){
  // Alternate the crowns instead of building two matching ranks.
  for(const z of [-164,-150,-126,-110,-82,-68,-39,-27])shade(walk,9,k,z+k,true)
 }
 for(const z of [-116,-73,-34]){
  const seat=walk.at(21,z,90)
  seat.ground(-5,-1,5,1,'stone_bricks')
  seat.bench(0,0)
  for(const j of [-4,4]){
   seat.post(j,0,1,2,grey)
   seat.dot(j,3,0,light)
   seat.dot(j,4,0,slab)
  }
 }
 gate(front.at(9,-17),10,'cyan_concrete',true)
 gate(front.at(-57,-16),7,'blue_concrete',true)
 for(const [a,b] of [[-73,-68],[-41,-30],[-19,-8],[29,39],[55,71],[86,91]])front.box(a,1,-13,b,1,-13,hedge)
 return s
}
