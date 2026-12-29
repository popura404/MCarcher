import type {Building,DetailBox,FloorPlan} from '../../engine/model.ts'
import {transformState} from '../../engine/states.ts'
import type {Assembly} from '../assembly-data'

// One neighbourhood = 224 × 192 blocks. X east, Z south. The origin is on
// the southern avenue. The eastern cross street joins the next avenue north.
export const frontage=224,depth=192
export type Pair=[number,number]
type Options=Partial<Pick<Building,'style'|'rotation'|'facade'|'use'|'finish'|'crown'|'floorPlans'|'doorOffset'|
 'wall'|'roof'|'floor'|'trim'|'glass'|'split'|'bay'|'furnished'>>&{
 floorRanges?:{from:number,to:number,set:FloorPlan}[]
 assembly?:Pick<Assembly,'recipe'|'version'>
}

export const white='white_concrete',tile='smooth_quartz',stone='smooth_stone',grey='polished_andesite',
 red='red_terracotta',blue='cyan_stained_glass',sky='light_blue_stained_glass',iron='iron_block',
 slab='smooth_stone_slab',light='sea_lantern',hedge='azalea_leaves[persistent=true]',
 railX='iron_bars[east=true,west=true]',railZ='iron_bars[north=true,south=true]'

// Draw relative to the centre of a facade. Positive local Z always points
// outside. Directional blocks turn with the axes, including panes and stairs.
export class Layer{
 constructor(readonly boxes:DetailBox[]=[],private x=0,private z=0,private turn=0){}
 private pos(x:number,z:number):Pair{
  switch(this.turn){
   case 1:return [this.x-z,this.z+x]
   case 2:return [this.x-x,this.z-z]
   case 3:return [this.x+z,this.z-x]
   default:return [this.x+x,this.z+z]
  }
 }
 at(x:number,z:number,degrees=0){
  return new Layer(this.boxes,...this.pos(x,z),(this.turn+degrees/90)%4)
 }
 box(x:number,y:number,z:number,X:number,Y:number,Z:number,state:string){
  const [a,c]=this.pos(x,z),[d,f]=this.pos(X,Z)
  this.boxes.push([Math.min(a,d),Math.min(y,Y),Math.min(c,f),Math.max(a,d),Math.max(y,Y),Math.max(c,f),
   this.turn&&state.includes('[')?transformState(state,this.turn*90,false):state])
 }
 ground(x:number,z:number,X:number,Z:number,state=stone){this.box(x,0,z,X,0,Z,state)}
 post(x:number,z:number,y:number,Y:number,state:string){this.box(x,y,z,x,Y,z,state)}
 dot(x:number,y:number,z:number,state:string){this.post(x,z,y,y,state)}
 outline(x:number,z:number,X:number,Z:number,y:number,state:string){
  this.box(x,y,z,X,y,z,state);this.box(x,y,Z,X,y,Z,state)
  this.box(x,y,z,x,y,Z,state);this.box(X,y,z,X,y,Z,state)
 }
 // Concentric scanlines make real rings, including the curves of a track.
 oval(x:number,z:number,rx:number,rz:number,y:number,state:string,straight=0){
  for(let i=-rz;i<=rz;i++){
   const r=Math.round(rx*Math.sqrt(1-i*i/(rz*rz)))
   this.box(x-r,y,z+i-(i<=0?straight:0),x+r,y,z+i+(i>=0?straight:0),state)
  }
 }
 tree(x:number,z:number,poplar=false){
  const leaves=poplar?'spruce_leaves[persistent=true]':'oak_leaves[persistent=true]'
  const h=5+Math.abs(x+z)%2
  this.post(x,z,1,h-1,poplar?'spruce_log':'oak_log')
  if(poplar){
   this.box(x-1,4,z-1,x+1,h+2,z+1,leaves)
   this.post(x,z,h+3,h+3,leaves)
  }else{
   this.box(x-2,h-1,z-1,x+2,h,z+1,leaves)
   this.box(x-1,h-1,z-2,x+1,h,z+2,leaves)
   this.box(x-1,h+1,z-1,x+1,h+1,z+1,leaves)
  }
 }
 grove(x:number,z:number,X:number,Z:number,spacing=10,poplar=false){
  this.ground(x,z,X,Z,'moss_block')
  for(let i=x+2;i<=X-2;i+=spacing)for(let j=z+2;j<=Z-2;j+=spacing)this.tree(i,j,poplar)
 }
 bench(x:number,z:number){
  this.box(x-2,1,z,x+2,1,z,'spruce_slab')
  this.box(x-2,1,z-1,x+2,1,z-1,'spruce_planks')
  this.box(x-2,2,z-1,x+2,2,z-1,'spruce_slab')
 }
}

export class Site{
 private buildings:object[]=[]
 private roads:object[]=[]
 private layers:{name:string,boxes:DetailBox[]}[]=[]
 readonly paving=this.layer('步道、院坪与铺地')
 readonly green=this.layer('庭院绿化与街道设施')
 layer(name:string){
  const layer=new Layer()
  this.layers.push({name,boxes:layer.boxes})
  return layer
 }
 // All facades have odd widths, so their centreline and door axis are integral.
 building(name:string,x:number,z:number,width:number,depth:number,floors:number,opts:Options={}){
  const {rotation=0}=opts,w=(width-1)/2
  const [a,b]=rotation===0?[x-w,z-depth+1]:rotation===90?[x,z-w]:rotation===180?[x-w,z]:[x-depth+1,z-w]
  this.buildings.push({type:'building.add',name,x:a,y:0,z:b,width,depth,floors,
   style:'shop',use:'office',wall:white,trim:tile,roof:'light_gray_concrete',floor:'polished_diorite',
   glass:sky,facade:'ribbon',crown:'parapet',bay:4,finish:'cool',split:false,...opts})
 }
 road(name:string,line:Pair[],width=5,sidewalk=2,markings=false,material='gray_concrete'){
  this.roads.push({type:'road.add',name,points:line.map(([x,z])=>[x,0,z]),width,sidewalk,
   markings,lamps:false,material,markingMaterial:'yellow_concrete',sidewalkMaterial:stone,clearance:0,foundation:0})
 }
 operations(){
  const structures=this.layers.filter(l=>l.boxes.length).map(l=>({type:'structure.add',x:0,y:0,z:0,...l}))
  return [...this.buildings,...this.roads,...structures]
 }
}
