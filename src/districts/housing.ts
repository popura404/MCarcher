import {Layer,Site,white,tile,stone,grey,red,blue,sky,slab,light,railX,railZ,hedge} from './site'
import {street,shops,bikes,gate,canopy} from './street'
import {parking,kiosk} from './details'
import {streetTree} from './shaded-trees'

// South-facing enclosed bays, clothes rails, rainwater pipes and the odd
// external compressor give the repeated six-storey slab a lived-in frontage.
export function bays(a:Layer,n:number,index:number){
 const trim=index%3?'white_terracotta':white
 a.box(-17,n*5,1,17,n*5,2,slab)
 for(const x of [-15,-4,4,15])a.post(x,1,1,n*5-1,'light_gray_concrete')
 for(let i=0;i<n;i++){
  const y=i*5
  for(const x of [-10,10]){
   const enclosed=(i+x+index)%4!==0
   a.box(x-3,y+1,1,x+3,y+1,2,trim)
   a.box(x-3,y+2,2,x+3,y+3,2,enclosed?((index+i)%3?sky:'glass'):railX)
   for(const j of [x-3,x+3])a.box(j,y+2,1,j,y+3,1,enclosed?sky:railZ)
   a.box(x-3,y+4,1,x+3,y+4,2,i===0?'cyan_terracotta':slab)
   if(enclosed)a.post(x,2,y+2,y+3,white)
  }
  if(i>0){
   const j=(index+i)%2?-6:6
   a.dot(j,y+2,1,'iron_block')
   a.dot(j,y+1,1,'smooth_stone_slab[type=top]')
   if((i+index)%3)a.box(-1,y+3,1,1,y+3,1,railX)
  }
 }
 a.box(-2,4,1,2,4,3,index%2?'dark_prismarine':'red_terracotta')
 a.box(-2,3,1,-2,3,2,tile);a.box(2,3,1,2,3,2,tile)
 a.dot(0,3,1,light)
}

function laundry(a:Layer,alternate:boolean){
 for(const i of [-4,4])a.post(i,0,1,3,'polished_andesite')
 a.box(-3,3,0,3,3,0,railX)
 a.box(-3,2,0,-2,3,0,alternate?'light_blue_wool':'orange_wool')
 a.box(0,1,0,2,3,0,alternate?'white_wool':'pink_wool')
}

// On either side of the 11-block drive are four blocks of pavement,
// then a three-block planted margin with breaks at crossings and gates.
function avenue(a:Layer,centre:number,side:number,z:number,modern:boolean){
 const pit=a.at(centre+side*10,z,side>0?90:270)
 pit.ground(-3,-2,3,0,modern?'polished_granite':'stone_bricks')
 pit.ground(-2,-1,2,0,'moss_block')
 for(const j of [-1,1]){
  pit.dot(j*2,1,-1,hedge)
  if(modern)pit.dot(j,1,-1,'flowering_azalea_leaves[persistent=true]')
 }
 streetTree(pit,modern?(z%3?'camphor':'flame'):'banyan',1999+z*361+side*17)
}

function chess(a:Layer){
 a.ground(-3,-1,3,2,'stone_bricks')
 a.dot(0,1,0,'chiseled_sandstone')
 a.dot(0,2,0,'polished_blackstone_pressure_plate')
 for(const i of [-2,2])a.dot(i,1,0,'smooth_stone_slab')
}

function landing(a:Layer,modern:boolean){
 const border=modern?'polished_granite':'stone_bricks'
 a.ground(-3,1,3,7,border)
 a.ground(-2,1,2,7,modern?'polished_diorite':stone)
 for(const i of [-1,1]){
  a.dot(i*2,0,5,border)
  a.dot(i*3,0,7,'chiseled_stone_bricks')
 }
 a.ground(-1,1,1,1,grey)
}

export function workers(){
 const s=new Site(),{green:g,paving:verge}=s
 const front=street(s,'工人路 · 职工新村','水塔东路',-8,false,[],9)
 s.road('新村中路',[[-8,0],[-8,-143]],11,4,true)
 const lines=['榆树里','友爱里','建设里','团结里']
 for(let row=0;row<4;row++){
  const z=-155+row*36
  const l=s.layer(lines[row]+' · 阳台、院坪与树池')
  s.road(lines[row]+'巷',[[-104,z+12],[101,z+12]],3,2)
  for(const [j,x] of [-84,-39,23,68].entries()){
   const k=row*4+j,n=[6,7,6,5][row]
   s.building(k?lines[row]+' · '+(k+1)+'号楼':'机电新村 · 1号楼',x,z,33,13,n,
    {style:'residential',use:'apartment',split:true,facade:row%2?'frame':'ribbon',crown:'classic',
     finish:'warm',bay:4,trim:row%2?'light_gray_concrete':'white_terracotta',
     roof:row%2?'bricks':'gray_concrete',glass:row===2?'glass':sky,
     wall:row===2?'bricks':row===3?'terracotta':'white_terracotta',floor:'birch_planks'})
   bays(l.at(x,z),n,k)
   l.ground(x-17,z+1,x+17,z+8,'andesite')
   landing(l.at(x,z),false)
   l.dot(x-3,2,z+1,row%2?'blue_terracotta':'dark_prismarine')
   l.dot(x-3,1,z+1,'smooth_stone_slab[type=top]')
   for(const i of [-1,1]){
    const t=x+i*11,a=l.at(t,z+5)
    a.ground(-7,-2,7,2,'stone_bricks')
    a.ground(-6,-2,6,1,'moss_block')
    a.box(-5,1,-2,5,1,-2,hedge)
    a.box(-6*i,1,-1,-5*i,1,-1,(k+i)%3?'oak_leaves[persistent=true]':'flowering_azalea_leaves[persistent=true]')
    a.dot(-5*i,1,1,k%2?'dandelion':'poppy')
    if(i===(row%2?1:-1))laundry(a,j%2===0)
    else if((k+row)%3===0)chess(a)
    else{
     a.ground(-3,-1,3,2,grey)
     a.bench(0,1)
    }
    if(i===-1)streetTree(a.at(5*i,0),k%2?'camphor':'flame',248+k*883)
    else a.tree(5*i,0,true)
    g.tree(x+i*17,z-16)
   }
   if(row===0||row===3)for(let h=-12;h<=12;h+=8)g.tree(x+h,z-17)
   if(row===1||row===2)bikes(g.at(x,z-19),12,j%2?'cyan_terracotta':'dark_prismarine')
  }
  for(const i of [-1,1]){
   const x=-8+i*10
   verge.ground(x,z-16,x+i*2,z+6,'andesite')
   verge.ground(x+i*2,z-16,x+i*2,z+6,'stone_bricks')
   for(const dz of [-9,3])avenue(verge,-8,i,z+dz+i,false)
   if(row===3)avenue(verge,-8,i,z+19,false)
  }
 }
 for(const k of [-1,1]){
  const x=k<0?-46:33
  shops(s,g,x,-17,k<0?'新村粮店':'职工服务部',2,k<0?'green_concrete':'red_concrete',29)
  front.ground(x-16,-16,x+16,-13,'stone_bricks')
  front.ground(x-3,-16,x+3,-13,stone)
  const i=k<0?-102:55
  parking(front.at(i,-29),6,['',red,'','light_gray_concrete','','blue_terracotta'])
  bikes(front.at(i+14,-18),12)
  g.box(i,1,-19,i+30,1,-19,hedge)
 }
 gate(front.at(-8,-17),12,red)
 // A low boundary wall opens onto the shop fronts and the garage drive.
 for(const [a,b] of [[-108,-63],[-29,-20],[9,16],[50,89]]){
  front.box(a,1,-13,b,1,-13,'bricks')
  front.box(a,2,-13,b,2,-13,railX)
  for(let x=a;x<=b;x+=8)front.post(x,-13,1,3,'bricks')
 }
 g.box(-109,1,-179,-109,2,-30,'bricks')
 g.box(-109,3,-179,-109,3,-30,'stone_brick_slab')
 for(let x=-100;x<88;x+=8)g.tree(x,-177,true)
 kiosk(g.at(-25,-23),'green_concrete')
 return s
}

// Stepped red gables, ivory eaves and shallow dormers on a shared 15-deep
// section. The ridge stays at an ordinary residential storey height.
function roof(a:Layer,w:number,n:number,color:string){
 const h=n*5
 for(let i=0;i<=7;i++){
  const y=h+2+Math.floor(i/2)
  a.box(-w,h+1,-14+i,w,y,-14+i,tile)
  a.box(-w,h+1,-i,w,y,-i,tile)
  for(const z of [-14+i,-i])a.box(-w-1,y,z,w+1,y,z,color)
 }
 a.box(-w-1,h+1,-15,w+1,h+1,-15,color)
 a.box(-w-1,h+1,1,w+1,h+1,1,color)
 a.box(-w-1,h+6,-7,w+1,h+6,-7,'brick_slab')
 for(const k of [-1,1]){
  a.box(k*8-2,h+3,-5,k*8+2,h+4,-2,white)
  a.box(k*8-1,h+3,-2,k*8+1,h+4,-2,sky)
  a.box(k*8-2,h+5,-5,k*8+2,h+5,-2,color)
 }
 for(const x of [-w+1,w-1]){
  a.post(x,1,1,h,white)
  a.box(x-1,1,1,x+1,1,2,'polished_granite')
 }
 for(let i=1;i<n;i++){
  const y=i*5
  for(const k of [-1,1]){
   const x=(w-7)*k
   a.box(x-3,y,1,x+3,y,2,white)
   a.box(x-3,y+1,2,x+3,y+1,2,railX)
   for(const j of [-3,3])a.dot(x+j,y+1,1,railZ)
   if((k+i)%3===0)a.box(x-1,y+1,1,x+1,y+1,1,'flowering_azalea_leaves[persistent=true]')
  }
 }
 canopy(a,4)
}

// Lower crowns let residents see across the central footbridge.
function osmanthus(a:Layer,x:number,z:number,bloom=false){
 const leaves='oak_leaves[persistent=true]'
 a.post(x,z,1,2,'oak_log')
 a.box(x-1,3,z-1,x+1,4,z+1,leaves)
 a.box(x-2,4,z,x+2,4,z,leaves)
 a.box(x,4,z-2,x,4,z+2,bloom?'flowering_azalea_leaves[persistent=true]':leaves)
 a.box(x-1,5,z,x+1,5,z,leaves)
}

export function garden(){
 const s=new Site(),{green:g,paving:p}=s
 const front=street(s,'春晖路 · 花园商街','湖滨东路',-11,true,[],9)
 s.road('林荫中街',[[-11,0],[-11,-169]],11,4,false,grey)
 const courts=['海棠苑','玉兰苑','紫藤苑','桂花苑']
 for(let row=0;row<2;row++){
  const z=-158+row*73
  s.road(row?'会所街':'花园横街',[[-104,z+51],[101,z+51]],5,2)
  for(const [i,x] of [-63,41].entries()){
   const id=row*2+i,c=courts[id],n=[10,11,7,6][id],l=s.layer(c+' · 瓦脊、老虎窗与花台')
   const roofColor=i===row?'bricks':'red_terracotta'
   const wall=['white_terracotta','smooth_sandstone','smooth_sandstone','white_terracotta'][id]
   s.building(id?c+' · 北座':'晴岚花园 · 海棠苑北座',x,z,35,15,n,
    {style:'residential',use:'apartment',split:true,wall,trim:white,glass:sky,finish:'warm',
     facade:'loggia',crown:n>=10?'garden':'classic',roof:roofColor,floor:'oak_planks'})
   if(n>=10)canopy(g.at(x,z),6)
   else roof(l.at(x,z),17,n,roofColor)
   s.road(c+' · 入户路',[[x-14,z+51],[x-14,z+12],[x+14,z+12],[x+14,z+51]],3,2,false,'andesite')
   g.ground(x-20,z+1,x+20,z+8,'stone_bricks')
   landing(g.at(x,z),true)
   for(const k of [-1,1]){
    const a=x+k*25,b=z+22,rotation=k<0?270:90
    s.building(c+(k<0?' · 西座':' · 东座'),a,b,29,15,row?5:6,
     {rotation,style:'residential',use:'apartment',wall,glass:blue,trim:white,finish:'warm',
      crown:'classic',facade:'frame',bay:5,roof:roofColor,floor:'birch_planks',split:true})
    roof(l.at(a,b,rotation),14,row?5:6,roofColor)
    const step=l.at(a,b,rotation)
    step.ground(-15,1,15,7,stone)
    landing(step,true)
    for(const j of [-1,1]){
     step.ground(6*j,3,13*j,5,'moss_block')
     step.box(7*j,1,3,12*j,1,3,hedge)
     step.box(8*j,1,4,10*j,1,4,'flowering_azalea_leaves[persistent=true]')
     step.dot(12*j,1,4,id%2?'oxeye_daisy':'red_tulip')
    }
    g.ground(a+k*2,z+39,a+k*2+9,z+46,'moss_block')
    osmanthus(g,a+k*2+2,z+41)
    osmanthus(g,a+k*2+7,z+43,true)
    osmanthus(g,x+k*19,z+4,true)
    if((k<0)===(i===0)){
     osmanthus(g,x+k*43,z+8)
     osmanthus(g,x+k*43,z+29)
    }
   }
   // A footbridge bisects the pond. The promenade encircles the water.
   const park=g.at(x,z+31)
   park.ground(-10,-15,10,15,'moss_block')
   park.oval(0,0,9,13,0,'polished_granite')
   park.oval(0,0,7,11,0,'smooth_sandstone')
   park.oval(0,0,6,10,0,'water[level=0]')
   for(const side of [-1,1]){
    park.dot(3*side,1,7*side,'lily_pad')
    park.dot(4*side,1,6*side,'lily_pad')
   }
   park.ground(-10,-1,10,1,'spruce_planks')
   for(const k of [-1,1]){
    park.box(-7,1,2*k,7,1,2*k,railX)
    park.at(0,13*k,k>0?180:0).bench(0,0)
    park.ground(-6,2*k,6,2*k,'dark_oak_planks')
    for(const j of [-1,1]){
     osmanthus(park,k*8,j*11,j>0)
     park.box(k*6,1,j*13,k*8,1,j*13,hedge)
     park.dot(k*7,1,j*12,'flowering_azalea_leaves[persistent=true]')
     park.post(8*k,j*2,1,2,'stone_bricks')
     park.dot(8*k,3,j*2,light)
     park.dot(8*k,4,j*2,'stone_brick_slab')
    }
   }
  }
 }
 gate(front.at(-11,-16),12,blue,true)
 for(const k of [-1,1]){
  const x=-11+k*24
  front.ground(x-5,-29,x+5,-13,'polished_diorite')
  front.box(x-4,1,-14,x+4,1,-13,hedge)
  front.box(x-4,2,-14,x+4,2,-14,'flowering_azalea_leaves[persistent=true]')
  front.bench(x,-17)
  for(const j of [-3,3])front.tree(x+j,-25)
 }
 for(const z of [-161,-88]){
  g.box(87,1,z,90,1,z+43,hedge)
  for(let i=0;i<=40;i+=8)osmanthus(g,89,z+i)
 }
 for(const [i,x] of [-90,-55,34,70].entries()){
  shops(s,g,x,-17,['面包房','社区会所','物业中心','花店'][i],i===1||i===2?3:2,i%2?'dark_prismarine':'bricks',27)
  front.ground(x-14,-16,x+14,-13,'polished_granite')
  front.ground(x-3,-16,x+3,-13,stone)
 }
 for(const side of [-1,1]){
  const x=-11+side*10
  for(const [u,v] of [[-170,-112],[-102,-39],[-29,-25]]){
   p.ground(x,u,x+side*2,v,'stone_bricks')
   p.ground(x,u,x+side,v,stone)
  }
  for(const z of [-161,-148,-133,-119,-94,-80,-66,-51])avenue(p,-11,side,z+2*side,true)
 }
 for(let x=-104;x<=86;x+=9)if(Math.abs(x+11)>8)osmanthus(g,x,-177)
 return s
}
