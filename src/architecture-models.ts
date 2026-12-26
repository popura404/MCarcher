// This table is shared by the mesher and viewport. A one-byte temporary
// tag never leaves the renderer. Slots 1–64 belong to imported JAR models.
export const FIRST_PART=65, FIRST_PANE=200
export type Cuboid=[number,number,number,number,number,number,number]
type Drawing={kind:'solid'|'books'|'light';boxes:Cuboid[];triangles:number}
const solids:Drawing[]=[]
const keys=new Map<string,number>()
const dirs=['north','east','south','west']
const steps:Record<string,number>={
 oak:0xb68c53,spruce:0x855c36,birch:0xd5c28a,dark_oak:0x5c3f26,quartz:0xece9df,
 polished_deepslate:0x55565c,stone_brick:0x929699,smooth_quartz:0xe4ded0,brick:0xb96950
}
const slabs={...steps,smooth_stone:0xb4b4ad,stone:0x959697}
const glass:Record<string,number>={
 glass:0x96d4dd,light_blue_stained_glass:0x55b1cd,light_gray_stained_glass:0x90abb9,
 blue_stained_glass:0x365a9f,gray_stained_glass:0x557085,cyan_stained_glass:0x2f8b97,
 white_stained_glass:0xceeaef,black_stained_glass:0x38424b,tinted_glass:0x51475e
}
const hues=Object.values(glass)
for(const [i,name] of Object.keys(glass).entries())keys.set(name,FIRST_PANE+6*i)
function add(name:string,boxes:Cuboid[],kind:Drawing['kind']='solid'){
 const n=FIRST_PART+solids.length
 if(n>=FIRST_PANE)throw Error('超出建筑预览模型数量')
 solids.push({kind,boxes,triangles:boxes.length*12})
 keys.set(name,n)
}
function turn(boxes:Cuboid[],q:number):Cuboid[]{
 return boxes.map(b=>{
  let [x,y,z,X,Y,Z,c]=b
  for(let i=0;i<q;i++)[x,z,X,Z]=[16-Z,x,16-z,X]
  return [x,y,z,X,Y,Z,c]
 })
}
for(const [name,color] of Object.entries(steps))for(const [q,facing] of dirs.entries()){
 for(const top of [true,false]){
  const y=top?8:0
  add(name+'_stairs:'+facing+':'+(top?'top':'bottom'),turn([
   [0,y,0,16,y+8,16,color],[0,8-y,0,16,16-y,8,color]
  ],q))
 }
}
for(const [name,color] of Object.entries(slabs)){
 add(name+'_slab:top',[[0,8,0,16,16,16,color]])
 add(name+'_slab:bottom',[[0,0,0,16,8,16,color]])
}
for(const [q,face] of dirs.entries())for(const hinge of ['left','right']){
 // The northern-facing door is flush with the southern edge. Turn
 // both halves about the same pivot so the frame stays continuous.
 const wood=0xab773f,rail=0x79502b,handle=hinge==='left'?12:2
 const frame:Cuboid[]=[[0,0,13,2,16,16,rail],[14,0,13,16,16,16,rail]]
 add('oak_door:'+face+':'+hinge+':lower',turn([
  ...frame,[2,0,13.5,14,16,15.5,wood],[2,0,13,14,2,16,rail],
  [2,12,13,14,14,16,rail],[handle,10,12.5,handle+2,12,16,0xffd569]
 ],q))
 add('oak_door:'+face+':'+hinge+':upper',turn([
  ...frame,[2,0,13,14,2,16,wood],[2,14,13,14,16,16,rail],
  [7,2,13.5,9,14,15.5,wood],[2,7,13.5,14,9,15.5,wood]
 ],q))
}
// A shrub has a short stem, lobed foliage and small clusters of pink blooms.
add('flowering_azalea',[
 [7,0,7,9,5,9,0x876441],[1,4,1,15,12,15,0x567c36],[3,10,3,13,14,13,0x7f9f4c],
 [1,11,4,5,14,7,0xd08aba],[9,13,6,12,15,9,0xf0b0d1],[7,10,12,10,13,15,0xcc88b0]
])
add('bookshelf',[[0,0,0,16,16,16,0xffffff]],'books')
for(const [name,color] of Object.entries({sea_lantern:0xc4f9ee,ochre_froglight:0xffdfa5,pearlescent_froglight:0xffdeee,verdant_froglight:0xc3f2c9}))
 add(name,[[0,0,0,16,16,16,color]],'light')
export const drawing=(id:number)=>solids[id-FIRST_PART] as Drawing|undefined
export const paneColor=(id:number)=>hues[Math.floor((id-FIRST_PANE)/6)]
const cache=new Map<string,number>()
function parse(state:string){
 if(!state.startsWith('minecraft:'))return 0
 const start=state.indexOf('[')
 const id=state.slice(10,start<0?state.length:start)
 const prop=(k:string,def:string)=>{
  const i=state.indexOf(k+'=',start)
  if(i<0)return def
  const j=i+k.length+1,e=state.indexOf(',',j)
  return state.slice(j,e<0?-1:e)
 }
 if(id.endsWith('_stairs')){
  if(prop('shape','straight')!=='straight')return 0
  return keys.get(id+':'+prop('facing','north')+':'+prop('half','bottom'))??0
 }
 if(id.endsWith('_slab'))return keys.get(id+':'+prop('type','bottom'))??0
 if(id==='oak_door'){
  if(prop('open','false')==='true')return 0
  return keys.get(id+':'+prop('facing','north')+':'+prop('hinge','left')+':'+prop('half','lower'))??0
 }
 return keys.get(id)??0
}
export function partId(state:string){
 let id=cache.get(state)
 if(id===undefined){
  id=parse(state)
  if(cache.size>=4096)cache.clear()
  cache.set(state,id)
 }
 return id
}
