import {FLOOR_HEIGHT} from '../../engine/model.ts'
import {Layer,Site,grey,hedge,iron,light,railX,railZ,slab,stone,tile,white} from './site'

// Local X offsets from the middle of the street wall. The stair flight at
// +9/+10 belongs to the flats. None of the four shops opens onto its lobby.
import {shopDoorOffsets,lobbyDoorOffset} from '../../engine/entrance.ts'
export {shopDoorOffsets,lobbyDoorOffset}

// The shelf, display and shop colour travel together, including on the
// opposite pavement. Keep saturated colours below the first balcony.
const shops=[
 ['red_concrete','bookshelf','heavy_weighted_pressure_plate','birch_planks'],
 ['green_concrete','oak_planks','melon','composter'],
 ['blue_concrete','note_block','observer[facing=south]','iron_block'],
 ['orange_concrete','bricks','cake','spruce_planks'],
 ['lime_terracotta','white_concrete','lime_stained_glass','smooth_quartz'],
 ['cyan_concrete','light_blue_wool','yellow_wool','oak_planks'],
 ['brown_terracotta','spruce_planks','crafting_table','bookshelf'],
 ['red_terracotta','bookshelf','orange_stained_glass','polished_granite']
] as const

function storefront(a:Layer,id:number){
 const [paint,shelf,stock,counter]=shops[id]
 // A 4 × 11 interior with a full-length clear aisle at x=0,1. Dividing
 // walls and oak doors replace only the shop portion of the ground storey.
 a.box(-2,1,-11,-2,4,0,'light_gray_concrete')
 a.box(-1,1,0,2,3,0,'glass')
 a.box(-1,4,0,2,4,0,stone)
 a.dot(0,1,0,'oak_door[facing=south,half=lower,hinge=left,open=false,powered=false]')
 a.dot(0,2,0,'oak_door[facing=south,half=upper,hinge=left,open=false,powered=false]')
 // Keep the first two rows and the rear window completely open. Put
 // displays against party walls so you can see both windows from inside.
 a.box(-1,1,-5,-1,1,-3,counter)
 a.dot(-1,2,-4,stock)
 for(const z of [-8,-3])a.box(0,4,z,1,4,z,light)
 if(id===0){ // Bookshop, window seat and a low checkout
  a.dot(-1,2,-5,'potted_fern')
  a.box(2,1,-9,2,2,-4,shelf)
  a.box(2,3,-9,2,3,-4,'spruce_slab')
  a.box(-1,1,-9,-1,1,-8,'birch_stairs[facing=west]')
 }else if(id===1){ // Fruit crates
  a.box(2,1,-9,2,1,-5,shelf)
  for(const z of [-9,-8,-6,-5])a.dot(2,2,z,z%2?'pumpkin':stock)
  a.box(-1,1,-9,-1,1,-8,'hay_block')
 }else if(id===2){ // Hi-fi shop, paired speakers flanking the CRT
  a.box(2,1,-8,2,1,-4,counter)
  a.box(2,2,-8,2,2,-4,shelf)
  a.box(2,2,-7,2,2,-5,'black_concrete')
  a.box(-1,1,-9,-1,1,-8,shelf)
 }else if(id===3){ // Confectioner's counter and brick oven
  a.box(2,1,-10,2,3,-9,shelf)
  a.box(2,1,-7,2,1,-4,tile)
  for(const z of [-7,-5])a.dot(2,2,z,stock)
 }else if(id===4){ // Medicine cabinets
  a.box(2,1,-9,2,3,-4,shelf)
  a.box(2,2,-8,2,2,-5,stock)
  a.dot(-1,1,-9,'cauldron')
 }else if(id===5){ // Bolts of cloth
  a.box(2,1,-9,2,1,-4,counter)
  for(let z=-9;z<=-4;z++)a.post(2,z,2,z%2?2:3,z%3?z%2?shelf:stock:'red_wool')
  a.dot(-1,1,-9,'crafting_table')
 }else if(id===6){ // Repair bench
  a.box(2,1,-9,2,1,-5,shelf)
  a.dot(2,2,-8,'grindstone[face=floor,facing=west]')
  a.dot(2,2,-6,'stonecutter[facing=west]')
  a.dot(-1,1,-9,stock)
 }else{ // Tea shop with a pair of two-seat booths
  for(const z of [-8,-4]){
   a.dot(2,1,z-1,'spruce_stairs[facing=north]')
   a.dot(2,1,z,'birch_planks')
   a.dot(2,1,z+1,'spruce_stairs[facing=south]')
  }
  a.box(-1,1,-9,-1,2,-8,shelf)
 }

 // Shopfronts alternate full-height glass and display sills. Merchandise
 // stays in the plane of the window, clear of both the aisle and the walk.
 if(id===0)a.box(1,1,0,2,1,0,'bookshelf')
 if(id===1){
  a.box(1,1,0,2,1,0,'oak_planks')
  a.dot(2,2,0,'melon')
 }
 if(id===4){
  a.box(1,1,0,2,1,0,white)
  a.dot(2,2,0,'lime_stained_glass')
 }
 if(id===6)a.dot(2,1,0,'crafting_table')
 if(id===7){
  a.box(1,1,0,2,1,0,'dark_oak_planks')
  a.dot(-1,1,0,'dark_oak_planks')
 }
 if(id===2||id===5||id===7)a.box(-1,3,0,2,3,0,id===7?'brown_stained_glass':'light_blue_stained_glass')
 fascia(a,id,paint)
}

const pipe='andesite_wall[up=true]'
const vent='iron_trapdoor[open=true,facing=south,half=bottom]'
const walls=['white_terracotta','smooth_sandstone','smooth_quartz','calcite'] as const

// A one-block fascia leaves the second block for thin projecting blades
// and the occasional striped awning. The emblems use no sign entities.
function fascia(a:Layer,id:number,paint:string){
 a.box(-2,4,1,2,4,1,paint)
 if(id===0){ // Enamel panels frame a row of book spines.
  a.dot(0,4,1,'bookshelf')
  for(const x of [-1,1])a.dot(x,4,2,'birch_trapdoor[open=true,facing=south]')
 }else if(id===1||id===3){
  // Fresh produce and the bakery have deeper canvas shades.
  const stripe=id===1?'dark_prismarine_slab':'brick_slab'
  for(let x=-2;x<=2;x++)a.dot(x,4,2,x%2?'quartz_slab':stripe)
  a.dot(0,4,1,'glowstone')
 }else if(id===2){
  for(const x of [-1,1]){
   a.dot(x,4,1,'note_block')
   a.dot(x,4,2,vent)
  }
  a.dot(0,4,1,light)
 }else if(id===4){
  // A backlit pharmacy panel with a green centre and pale enamel returns.
  a.box(-1,4,1,1,4,1,white)
  a.dot(0,4,1,'verdant_froglight')
  a.dot(0,4,2,'lime_stained_glass_pane[east=true,west=true]')
  for(const x of [-1,1])a.dot(x,4,2,'dark_prismarine_slab')
 }else if(id===5){
  a.dot(-1,4,1,'loom[facing=south]')
  a.dot(0,4,1,'light_blue_wool')
  a.dot(1,4,1,'yellow_wool')
  a.box(-2,4,2,2,4,2,'birch_trapdoor[half=top]')
 }else if(id===6){
  a.box(-1,4,1,1,4,1,grey)
  a.dot(0,4,2,'grindstone[face=wall,facing=south]')
 }else{
  a.box(-1,4,1,1,4,1,'dark_oak_planks')
  for(const x of [-1,1]){
   a.dot(x,4,1,'shroomlight')
   a.dot(x,4,2,'acacia_trapdoor[open=true,facing=south]')
  }
  a.dot(0,4,1,'yellow_terracotta')
 }
}

function balcony(a:Layer,y:number,kind:number,trim:string){
 // Two blocks deep. A low parapet, welded cage or enclosed window is
 // selected per household, while the slab lines belong to the whole block.
 a.box(-3,y,1,3,y,2,trim)
 const glazed=kind===0||kind===3,screen=kind===1||kind===4
 const window=glazed?(kind===0?'light_gray_stained_glass':'glass'):railX
 const sill=kind===2||kind===4?railX:kind===1?stone:trim
 a.box(-3,y+1,2,3,y+1,2,sill)
 for(const x of [-3,3]){
  a.dot(x,y+1,1,sill===railX?railZ:sill)
  if(glazed||screen)a.post(x,1,y+2,y+3,glazed?window:railZ)
 }
 if(glazed||screen){
  a.box(-3,y+2,2,3,y+3,2,window)
  if(glazed){
   a.post(0,2,y+2,y+3,white)
   // Partially drawn curtains visible behind the aluminium glazing.
   const edge=kind===3?2:-2
   a.post(edge,1,y+2,y+3,kind===3?'birch_trapdoor[open=true,facing=north]':'light_blue_stained_glass')
  }
  a.box(-3,y+4,2,3,y+4,2,kind===4?'warped_trapdoor[half=top]':'smooth_stone_slab[type=top]')
 }else{
  if(kind===2){
   a.box(-2,y+1,1,-1,y+1,1,hedge)
   a.dot(2,y+1,1,'flowering_azalea_leaves[persistent=true]')
  }else{
   a.box(-2,y+3,1,2,y+3,1,railX)
   a.dot(-1,y+2,1,'white_wool')
   a.dot(1,y+2,1,'light_blue_wool')
  }
 }
}

// Native floor details are relative to the rear-left corner, before
// rotation. The 2-wide corridor at X 18–19 joins both stair landings.
// Keeping this layout on the building makes the furniture editable by floor.
export function flat(index:number){
 const a=new Layer(),plaster=index%2?'white_terracotta':white
 const wood=index%2?'spruce_planks':'jungle_planks'
 const bedding=['cyan_wool','red_wool','light_blue_wool','green_wool']
 function door(x:number,z:number,facing='east'){
  for(const half of ['lower','upper'])
   a.dot(x,half==='lower'?1:2,z,'oak_door[facing='+facing+',half='+half+',hinge=left,open=false,powered=false]')
  a.dot(x,3,z,wood)
  a.dot(x,4,z,'white_stained_glass')
 }
 a.box(17,1,1,17,4,11,plaster)
 door(17,6)
 // Two 6 × 5 bedrooms. Beds use wool quilts and pillows to avoid block
 // entities and bed-half updates at chunk edges in an exported world.
 a.box(7,1,1,7,4,11,plaster)
 a.box(1,1,6,6,4,6,plaster)
 for(const front of [false,true]){
  const z=front?9:2,desk=front?11:1,stand=front?8:4,back=front?7:5
  door(7,stand)
  a.box(1,1,z,1,1,z+1,'white_wool')
  a.box(2,1,z,3,1,z+1,bedding[(index+Number(front))%4])
  a.dot(1,1,stand,wood)
  a.dot(1,2,stand,'lantern')
  a.box(1,1,back,3,2,back,wood)
  a.box(2,2,back,3,2,back,'bookshelf')
  a.box(5,1,desk,6,1,desk,'oak_planks')
  a.dot(6,2,desk,front?'potted_red_tulip':'potted_fern')
  a.dot(5,1,front?10:2,front?'spruce_stairs[facing=north]':'spruce_stairs[facing=south]')
  a.dot(4,4,front?9:3,'ochre_froglight')
 }
 // A compact washroom, then a window-facing kitchen and dining table.
 a.box(13,1,1,13,4,4,tile)
 a.box(14,1,4,16,4,4,tile)
 door(15,4,'south')
 a.dot(14,1,1,'quartz_stairs[facing=north]')
 a.dot(16,1,2,'cauldron')
 a.dot(15,4,2,light)
 a.box(8,1,1,12,1,1,tile)
 a.post(8,1,1,2,iron)
 a.dot(10,1,1,'cauldron')
 a.dot(12,1,1,'polished_blackstone')
 a.dot(12,2,1,'heavy_weighted_pressure_plate')
 a.box(10,1,3,11,1,3,wood)
 a.dot(11,2,3,'potted_bamboo')
 a.dot(10,1,2,'spruce_stairs[facing=north]')
 a.dot(11,1,4,'spruce_stairs[facing=south]')
 a.box(10,4,3,11,4,3,light)
 // A two-wide cross aisle at Z 5–6. Keep the console, speakers and
 // potted plant against an internal wall so daylight reaches the sofa.
 a.box(10,1,7,10,1,10,'spruce_stairs[facing=west]')
 a.dot(11,1,10,'spruce_stairs[facing=south]')
 a.box(13,1,8,13,1,9,'dark_oak_slab')
 a.box(16,1,7,16,1,10,wood)
 a.box(16,2,7,16,2,10,'note_block')
 a.box(16,2,8,16,2,9,'black_concrete')
 a.box(16,3,7,16,3,10,'dark_oak_slab')
 a.dot(16,1,11,'composter')
 a.dot(16,2,11,hedge)
 a.box(12,4,8,13,4,8,'ochre_froglight')
 return {furnished:false,split:false,details:a.boxes}
}

export function shopGroundFloor(){
 return {use:'retail',facade:'frame',floor:'polished_andesite',furnished:false,split:false} as const
}

export function shopBody(index:number){
 return {
  style:'residential',use:'apartment',split:true,finish:'warm',doorOffset:lobbyDoorOffset,
  facade:index%3===1?'frame':'ribbon',bay:5,wall:walls[index%walls.length],
  trim:index%3===0?'light_gray_concrete':tile,glass:index%2?'glass':'light_gray_stained_glass',
  crown:index%3===1?'plant':'parapet',roof:'light_gray_concrete',floor:'birch_planks'
 } as const
}

/** A 25 × 13 walk-up. x,z is the centre of its front wall, not the
 * residential door. The sole overlay touches the body at y=1…4, x=-12…8,
 * z=-11…0 only. Anything above the shops is on the street side z=1…2.
 */
export function shopHouse(s:Site,x:number,z:number,rotation:number,levels:number,index:number):void{
 const n=index+1
 s.building('榕荫路 · '+n+'号商住楼',x,z,25,13,levels,{
  rotation,...shopBody(index),
  floorRanges:[{from:1,to:levels-1,set:flat(index)}],
  floorPlans:{0:shopGroundFloor()}
 })
 drawShopFront(s.layer(n+'号 · 四铺门面与住户阳台').at(x,z,rotation),levels,index)
}

export function drawShopFront(a:Layer,levels:number,index:number){
 const {trim}=shopBody(index)
 for(const [i,offset] of shopDoorOffsets.entries())storefront(a.at(offset,0),(index*3+i*5)%shops.length)
 a.box(8,1,-11,8,4,0,'light_gray_concrete')
 // Residential lobbies share a shallow, lit concrete hood and blue plaque.
 a.box(8,4,1,12,4,1,stone)
 a.dot(10,4,1,light)
 a.dot(9,4,1,'blue_concrete')
 a.box(8,4,2,12,4,2,'smooth_stone_slab[type=top]')

 const h=levels*FLOOR_HEIGHT
 const left=index%2?-7:-8,right=index%2?5:4
 for(const u of [-12,12])a.post(u,1,5,h,pipe)
 // One blade on selected end bays, visible to someone walking parallel
 // to the shops. Its back hugs the end pipe, clear of the balcony windows.
 const first=index*3%shops.length
 if(first===0||first===4||first===7){
  a.post(-12,2,5,7,shops[first][0])
  a.dot(-12,6,2,first===4?'verdant_froglight':first===0?light:'shroomlight')
 }
 for(let f=1;f<levels;f++){
  const y=f*FLOOR_HEIGHT
  balcony(a.at(left,0),y,(index*3+f*5)%6,trim)
  balcony(a.at(right,0),y,(index+f*5+2)%6,trim)
  if((index+f)%3!==0)a.box(-2,y+2,1,0,y+3,1,railX)
  if((index+f)%4!==1){
   const u=(index+f)%2?10:-2
   a.dot(u,y+1,1,'smooth_stone_slab[type=top]')
   a.dot(u,y+2,1,iron)
   a.dot(u,y+2,2,vent)
  }
  if((index+f)%3===0)a.box(9,y+4,1,11,y+4,1,slab)
 }
 a.box(-12,h,1,12,h,1,trim)
 for(const u of [left,right])a.box(u-3,h,2,u+3,h,2,slab)
}
