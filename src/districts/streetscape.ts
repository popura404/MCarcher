import {Layer,Site,grey,stone,slab,light,hedge} from './site'
import {streetTree,type TreeForm} from './shaded-trees'

const fleck='polished_diorite',warm='polished_granite'
const forms:TreeForm[]=['camphor','banyan','flame','camphor']

// Local origin at the kerb. The pavement runs towards -Z, traffic towards +Z.
// A standalone strip owns all seven rows. A road already supplies rows 0 and 1.
function edge(s:Site,z:-6|0|6,trees:number[],lamps:number[],seed:number){
 const strip=z===0,half=strip?16:40,side=strip?'街边':z<0?'北侧':'南侧'
 const local=(l:Layer)=>l.at(0,z,z>0?180:0)
 const at=local(s.layer((strip?'单侧林荫步道':side)+' · 铺地和灯臂'))
 at.ground(-half,-6,half,-6,warm)
 at.ground(-half,-5,half,-4,grey)
 at.ground(-half,-3,half,-2,stone)
 if(strip)at.ground(-half,-1,half,0,stone)
 for(let x=-half;x<=half;x+=8)at.ground(x,-5,x,-2,fleck)
 at.ground(-2,-6,2,-2,fleck)
 at.ground(-2,-6,2,-6,'stone_bricks')
 // Keep individual trees movable without leaving a gap in the pavement.
 for(const [i,x] of trees.entries()){
  const tree=new Layer()
  streetTree(tree,forms[(i+seed)%forms.length],seed*613+i*43)
  const base=local(s.layer(side+' · 行道树 '+(i+1))).at(x,0)
  for(const [x,y,z,X,Y,Z,state] of tree.boxes)if(y>0)base.box(x,y,z,X,Y,Z,state)
  for(const k of [-1,1]){
   base.dot(k,1,0,'andesite_slab')
   base.dot(2*k,1,0,(i+seed)%2?'flowering_azalea_leaves[persistent=true]':hedge)
  }
  if(strip)at.ground(x-1,0,x+1,0,'chiseled_stone_bricks')
 }
 for(const x of lamps){
  const l=at.at(x,0)
  l.dot(0,1,0,'polished_basalt[axis=y]')
  l.post(0,0,2,6,'andesite_wall[up=true]')
  l.box(0,7,0,0,7,2,slab)
  l.dot(0,6,2,light)
 }
}

// New public street, or an infill strip for an existing straight edge.
export function boulevard(){
 const s=new Site()
 s.road('林荫主街 · 双侧步道',[[-40,0],[40,0]],11,2,true)
 edge(s,-6,[-32,-14,13,31],[-21,-6,6,22],0)
 edge(s,6,[-34,-16,11,29],[-23,-7,5,21],1)
 return s
}

export function sidewalk(){
 const s=new Site()
 edge(s,0,[-10,10],[-4],2)
 return s
}

// A walking court with an uninterrupted north–south axis and side entrances.
// Benches face the path. Low planting leaves the cross-axis visible at eye level.
export function court(){
 const s=new Site(),p=s.layer('林荫前庭 · 十字步道'),g=s.layer('两侧花池、树荫与坐凳')
 p.ground(-12,-32,12,0,grey)
 p.ground(-3,-32,3,0,stone)
 for(const k of [-1,1]){
  p.ground(k*4,-32,k*4,0,warm)
  p.ground(k*12,-32,k*12,0,'stone_bricks')
  for(const z of [-24,-8]){
   const a=g.at(9*k,z,k===1?90:270)
   p.ground(6*k,z-4,11*k,z+4,'moss_block')
   p.outline(6*k,z-4,11*k,z+4,0,'stone_bricks')
   a.box(-4,1,-2,4,1,-2,hedge)
   a.box(-4,1,-1,-3,1,2,hedge)
   a.box(3,1,-1,4,1,2,hedge)
   for(const x of [-2,2])a.dot(x,1,1,'flowering_azalea')
   a.bench(0,3)
   const h=(z+16)*k>0?6:7
   const wood='oak_wood',leaf='oak_leaves[persistent=true]'
   a.post(0,0,1,h-2,wood)
   a.box(-2,h-1,-1,2,h+1,2,leaf)
   a.box(-3,h,0,3,h+1,1,leaf)
   a.box(-1,h,-2,1,h+1,3,leaf)
   a.box(-1,h+2,-1,1,h+2,1,'birch_leaves[persistent=true]')
   a.box(-2,h,0,2,h,0,wood+'[axis=x]')
   a.post(0,0,h-1,h+1,wood)
  }
  for(const z of [-30,-19,-13,-2]){
   const a=g.at(5*k,z)
   a.post(0,0,1,2,'stone_bricks')
   a.dot(0,3,0,light)
   a.dot(0,4,0,slab)
  }
 }
 p.ground(-12,-17,12,-15,stone)
 for(let z=-32;z<=0;z+=8)p.ground(-3,z,3,z,fleck)
 p.outline(-3,-19,3,-13,0,warm)
 p.outline(-1,-17,1,-15,0,fleck)
 return s
}
