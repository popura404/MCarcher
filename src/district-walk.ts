import {inBounds,type Point} from '../engine/index.ts'
import {isAir} from '../engine/states.ts'
import {blockIndex} from './registry'
import {SearchLimit,type DistrictCell,type DistrictGrid} from './district-sample'

export const normals=[[0,-1],[1,0],[0,1],[-1,0]]
const axis=(d:number)=>1<<(d&1)
const facing=(s:string)=>['north','east','south','west'].indexOf(/\bfacing=(\w+)/.exec(s)?.[1]??'')
// The registry validates names but does not specify collision shapes. Be
// conservative about unfamiliar geometry (especially mods and partial slabs).
const cubes=new Set([
 'stone','smooth_stone','dirt','bedrock','coarse_dirt','rooted_dirt','podzol','mycelium','deepslate','cobbled_deepslate',
 'gravel','sand','red_sand','netherrack','end_stone','tuff','calcite','clay','bricks','terracotta','glass','tinted_glass',
 'ice','packed_ice','blue_ice','obsidian','glowstone','sea_lantern','blackstone','basalt','polished_basalt','prismarine',
 'dark_prismarine','smooth_quartz','bookshelf','barrier','furnace','crafting_table','barrel','polished_deepslate',
 'quartz_pillar'
])
const cubeFamily=/^(?:(?:polished_)?(?:andesite|diorite|granite)|(?:mossy_)?cobblestone|(?:[a-z_]+_)?sandstone|[a-z_]+_(?:concrete|planks|ore|wool|log|wood|bricks|terracotta|stained_glass|block))$/
type Shape='air'|'solid'|'obstacle'|'door'|'stairs'|'unknown'
function shape(state:string):Shape{
 if(isAir(state))return 'air'
 const id=state.split('[',1)[0]
 if(!blockIndex().has(id))return 'unknown'
 const name=id.slice('minecraft:'.length)
 if(name==='honey_block')return 'unknown'
 if(cubes.has(name)||cubeFamily.test(name)||name.endsWith('_slab')&&state.includes('type=double'))return 'solid'
 if(name.endsWith('_stairs')&&state.includes('half=bottom')&&state.includes('shape=straight')&&
    facing(state)>=0&&!state.includes('waterlogged=true'))return 'stairs'
 if(name.endsWith('_door'))return name==='iron_door'&&!state.includes('open=true')?'obstacle':'door'
 if(/^(?:water|lava|bubble_column|iron_bars|[a-z_]+_(?:fence|wall|pane))$/.test(name))return 'obstacle'
 return 'unknown'
}
export type Obstruction={code:'ENTRY_BLOCKED'|'ENTRY_UNSUPPORTED'|'UNKNOWN_CHUNK'|'UNKNOWN_COLLISION'|'SEARCH_LIMIT',at:Point}
export const uncertain=({code}:Obstruction)=>code==='UNKNOWN_CHUNK'||code==='UNKNOWN_COLLISION'||code==='SEARCH_LIMIT'
type Standing={axis:number,stairs:number}
type Node={at:Point,stand:Standing,distance:number,parent?:Node}

export function walkers(g:DistrictGrid){
 const shapes=new Map<string,Shape>()
 function classify(cell:DistrictCell){
  const s=cell.state
  if(!s||cell.baseUnknown)return 'unknown'
  if(!shapes.has(s))shapes.set(s,shape(s))
  return shapes.get(s)!
 }
 function unknown(at:Point,cell:DistrictCell):Obstruction{
  return {at,code:cell.baseUnknown||!cell.state?'UNKNOWN_CHUNK':'UNKNOWN_COLLISION'}
 }
 // A known obstruction takes precedence over an unrelated unknown sample.
 // The two door halves must describe the same door, including its hinge.
 function stand(at:Point,normal?:number,requireDoor=false):Standing|Obstruction{
  const {x,y,z}=at,low=g.get(x,y,z),high=g.get(x,y+1,z),base=g.get(x,y-1,z)
  const feet=classify(low),head=classify(high),floor=classify(base)
  const above={x,y:y+1,z},below={x,y:y-1,z}
  const obstructs=(s:Shape)=>s==='solid'||s==='obstacle'||s==='stairs'
  if(obstructs(feet))return {code:'ENTRY_BLOCKED',at}
  if(obstructs(head))return {code:'ENTRY_BLOCKED',at:above}
  if(floor==='air'||floor==='obstacle'||floor==='door')return {code:'ENTRY_UNSUPPORTED',at:below}
  if(feet==='unknown')return unknown(at,low)
  if(head==='unknown')return unknown(above,high)
  let allowed=3
  if(feet==='door'||head==='door'||requireDoor){
   const lower=low.state!,upper=high.state!,dir=facing(lower)
   if(feet!=='door'||!lower.includes('half=lower')||dir<0||normal!==undefined&&dir!==normal)
    return {code:'ENTRY_BLOCKED',at}
   if(lower.replace('half=lower','half=upper')!==upper)return {code:'ENTRY_BLOCKED',at:above}
   allowed=axis(dir)
  }
  if(floor==='unknown')return unknown(below,base)
  const stairs=floor==='stairs'?facing(base.state!):-1
  if(stairs>=0)allowed&=axis(stairs)
  if(normal!==undefined&&!(allowed&axis(normal)))return {code:'ENTRY_BLOCKED',at:below}
  return {axis:allowed,stairs}
 }
 async function search(starts:Point[],goals:Map<number,string>,budget:{visited:number},pause:()=>Promise<void>){
  const seen=new Uint8Array(g.cells.length),queue:Node[]=[]
  let doubt:Obstruction|undefined,obstacle:Obstruction|undefined
  const reject=(issue:Obstruction)=>{
   if(uncertain(issue))doubt??=issue
   else obstacle??=issue
  }
  function add(at:Point,parent?:Node,dir?:number){
   const {x,y,z}=at
   if(!inBounds(g.box,x,y-1,z)||!inBounds(g.box,x,y+1,z)){
    reject({code:'SEARCH_LIMIT',at});return
   }
   const index=g.index(x,y,z)
   if(seen[index])return
   const cell=stand(at)
   if('code' in cell){reject(cell);return}
   if(g.interior[index])return
   if(dir!==undefined){
    if(!(cell.axis&axis(dir)))return
    // Enter a stair's high edge at the same height or from the step above.
    if(cell.stairs>=0&&cell.stairs!==(parent!.at.y<y?dir:dir^2))return
   }
   seen[index]=1
   queue.push({at,stand:cell,distance:parent?parent.distance+1:0,parent})
  }
  for(const start of starts)add(start)
  for(let i=0;i<queue.length;i++){
   if(budget.visited>=100000)throw new SearchLimit()
   if(!(budget.visited++%256))await pause()
   const node=queue[i],{x,y,z}=node.at,roadId=goals.get(g.index(x,y,z))
   if(roadId)return {found:node,roadId}
   for(const [dir,[dx,dz]] of normals.entries()){
    if(!(node.stand.axis&axis(dir)))continue
    const nx=x+dx,nz=z+dz
    if(!inBounds(g.box,nx,y,nz)){reject({code:'SEARCH_LIMIT',at:{x:nx,y,z:nz}});continue}
    // Only a straight stair can change height. The taller of the two head
    // positions must sweep across the low side without hitting a soffit.
    const next=g.get(nx,y,nz),down=node.stand.stairs===(dir^2)
    const up=!down&&classify(next)==='stairs'&&facing(next.state!)===dir
    if(up||down){
     const at=up?{x,y:y+2,z}:{x:nx,y:y+1,z:nz}
     if(!inBounds(g.box,at.x,at.y,at.z)){reject({code:'SEARCH_LIMIT',at});continue}
     const sweep=g.get(at.x,at.y,at.z),s=classify(sweep)
     if(s!=='air'){
      reject(s==='unknown'?unknown(at,sweep):{code:'ENTRY_BLOCKED',at});continue
     }
    }
    add({x:nx,y:y+(up?1:down?-1:0),z:nz},node,dir)
   }
  }
  return {doubt,obstacle}
 }
 return {stand,search}
}

/** Only direction changes go on the wire. Distance still counts every edge. */
export function turns(end:Node){
 const path=[end.at]
 let step:Point|undefined
 for(let n=end;n.parent;n=n.parent){
  const a=n.at,b=n.parent.at,v={x:b.x-a.x,y:b.y-a.y,z:b.z-a.z}
  if(step&&(step.x!==v.x||step.y!==v.y||step.z!==v.z))path.push(a)
  if(!n.parent.parent)path.push(b)
  step=v
 }
 return path.reverse()
}
