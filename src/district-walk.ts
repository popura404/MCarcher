import {inBounds,type Point} from '../engine/index.ts'
import {isAir} from '../engine/states.ts'
import {rampSlab} from '../engine/porch-run.ts'
import {materialResolver,waterloggedProperty,type MaterialResolver} from './terrain/properties'
import {SearchLimit,type DistrictCell,type DistrictGrid} from './district-sample'

export const normals=[[0,-1],[1,0],[0,1],[-1,0]]
const axis=(d:number)=>1<<(d&1)
const facing=(s:string)=>['north','east','south','west'].indexOf(/\bfacing=(\w+)/.exec(s)?.[1]??'')
type Shape='air'|'solid'|'obstacle'|'door'|'stairs'|'unknown'
function shape(state:string,resolve:MaterialResolver):Shape{
 if(isAir(state))return 'air'
 const m=resolve(state)
 if(!m.registered)return 'unknown'
 const name=m.id.startsWith('minecraft:')?m.id.slice('minecraft:'.length):''
 if(name.endsWith('_stairs')&&state.includes('half=bottom')&&state.includes('shape=straight')&&
    facing(state)>=0&&!waterloggedProperty.test(state))return 'stairs'
 if(name.endsWith('_door'))return name==='iron_door'&&!state.includes('open=true')?'obstacle':'door'
 if(m.support)return 'solid'
 if(m.walkThrough)return 'air'
 if(m.fluid||m.verified)return 'obstacle'
 if(/^(?:water|lava|bubble_column|iron_bars|[a-z_]+_(?:fence|wall|pane))$/.test(name))return 'obstacle'
 return 'unknown'
}
export type Obstruction={code:'ENTRY_BLOCKED'|'ENTRY_UNSUPPORTED'|'OBJECT_OVERWRITE'|'UNKNOWN_CHUNK'|'UNKNOWN_COLLISION'|'UNKNOWN_ROAD'|'SEARCH_LIMIT',at:Point,roadId?:string}
export const uncertain=({code}:Obstruction)=>code==='UNKNOWN_CHUNK'||code==='UNKNOWN_COLLISION'||code==='UNKNOWN_ROAD'||code==='SEARCH_LIMIT'
type Standing={axis:number,stairs:number}
type Node={at:Point,stand:Standing,distance:number,parent?:Node}

// Only closure proofs use the optional probe. It records every unverified
// assumption on a potential crossing. Ordinary routes never assume clearance.
export function walkers(g:DistrictGrid,probe?:(issue:Obstruction)=>void){
 const shapes=new Map<string,Shape>()
 const resolve=materialResolver(g.blocks)
 function classify(cell:DistrictCell){
  const s=cell.state
  if(!s||cell.baseUnknown)return 'unknown'
  if(!shapes.has(s))shapes.set(s,shape(s,resolve))
  return shapes.get(s)!
 }
 function unknown(at:Point,cell:DistrictCell):Obstruction{
  return {at,code:cell.baseUnknown||!cell.state?'UNKNOWN_CHUNK':'UNKNOWN_COLLISION'}
 }
 // A known obstruction takes precedence over an unrelated unknown sample.
 // The two door halves must describe the same door, including its hinge.
 function stand(at:Point,normal?:number,requireDoor=false,rampOwner?:string):Standing|Obstruction{
  const {x,y,z}=at,low=g.get(x,y,z),high=g.get(x,y+1,z),base=g.get(x,y-1,z)
  const feet=classify(low),head=classify(high)
  const floor=rampOwner&&base.objectId===rampOwner&&base.state===rampSlab?'solid':classify(base)
  const above={x,y:y+1,z},below={x,y:y-1,z}
  const rule=g.restricted.get(g.index(x,y-1,z))
  if(rule?.code==='ACCESS_FORBIDDEN'&&rule.owner===base.objectId)return {code:'ENTRY_BLOCKED',at:below,roadId:rule.id}
  const obstructs=(s:Shape)=>s==='solid'||s==='obstacle'||s==='stairs'
  if(obstructs(feet))return {code:'ENTRY_BLOCKED',at}
  if(obstructs(head))return {code:'ENTRY_BLOCKED',at:above}
  if(floor==='air'||floor==='obstacle'||floor==='door')return {code:'ENTRY_UNSUPPORTED',at:below}
  if(feet==='unknown'){
   if(!probe)return unknown(at,low)
   probe(unknown(at,low))
  }
  if(head==='unknown'){
   if(!probe)return unknown(above,high)
   probe(unknown(above,high))
  }
  let allowed=3
  if(feet==='door'||head==='door'||requireDoor){
   const lower=low.state!,upper=high.state!,dir=facing(lower)
   if(feet!=='door'||!lower.includes('half=lower')||dir<0||normal!==undefined&&dir!==normal)
    return {code:'ENTRY_BLOCKED',at}
   if(lower.replace('half=lower','half=upper')!==upper)return {code:'ENTRY_BLOCKED',at:above}
   allowed=axis(dir)
  }
  if(floor==='unknown'){
   if(!probe)return unknown(below,base)
   if(base.state&&resolve(base.state).support===false)return {code:'ENTRY_UNSUPPORTED',at:below}
   probe(unknown(below,base))
  }
  const stairs=floor==='stairs'?facing(base.state!):-1
  if(stairs>=0)allowed&=axis(stairs)
  if(normal!==undefined&&!(allowed&axis(normal)))return {code:'ENTRY_BLOCKED',at:below}
  if(rule?.code==='UNKNOWN_ROAD'&&rule.owner===base.objectId){
   const issue:Obstruction={code:'UNKNOWN_ROAD',at:below,roadId:rule.id}
   if(!probe)return issue
   probe(issue)
  }
  return {axis:allowed,stairs}
 }
 // Both route search and the fixed porch/gate runs must follow the same
 // horizontal, stair-direction and head-sweep rules.
 function step(from:Point,standing:Standing,dir:number):Point|Obstruction{
  const {x,y,z}=from,[dx,dz]=normals[dir],nx=x+dx,nz=z+dz
  if(!(standing.axis&axis(dir)))return {code:'ENTRY_BLOCKED',at:from}
  if(!inBounds(g.box,nx,y,nz))return {code:'SEARCH_LIMIT',at:{x:nx,y,z:nz}}
  const next=g.get(nx,y,nz),down=standing.stairs===(dir^2)
  const up=!down&&classify(next)==='stairs'&&facing(next.state!)===dir
  if(up||down){
   const at=up?{x,y:y+2,z}:{x:nx,y:y+1,z:nz}
   if(!inBounds(g.box,at.x,at.y,at.z))return {code:'SEARCH_LIMIT',at}
   const sweep=g.get(at.x,at.y,at.z),s=classify(sweep)
   if(s==='unknown'){
    if(!probe)return unknown(at,sweep)
    probe(unknown(at,sweep))
   }else if(s!=='air')return {code:'ENTRY_BLOCKED',at}
  }
  return {x:nx,y:y+(up?1:down?-1:0),z:nz}
 }
 function arrival(at:Point,dir:number,from:Point):Standing|Obstruction{
  const cell=stand(at)
  if('code' in cell)return cell
  // Enter a stair's high edge at the same height or from the step above.
  if(!(cell.axis&axis(dir))||cell.stairs>=0&&cell.stairs!==(from.y<at.y?dir:dir^2))
   return {code:'ENTRY_BLOCKED',at:{...at,y:at.y-1}}
  return cell
 }
 async function search(runs:Point[][],goals:Map<number,string>,budget:{visited:number},pause:()=>Promise<void>,window=g.box,porchId?:string){
  const seen=new Uint8Array(g.cells.length),queue:Node[]=[]
  let doubt:Obstruction|undefined,obstacle:Obstruction|undefined
  const reject=(issue:Obstruction)=>{
   if(uncertain(issue))doubt??=issue
   else obstacle??=issue
  }
  function add(at:Point,parent?:Node,dir?:number){
   const {x,y,z}=at
   if(!inBounds(window,x,y-1,z)||!inBounds(window,x,y+1,z)){
    reject({code:'SEARCH_LIMIT',at});return
   }
   const index=g.index(x,y,z)
   if(seen[index])return
   const cell=dir===undefined?stand(at):arrival(at,dir,parent!.at)
   if('code' in cell){reject(cell);return}
   if(g.interior[index]||porchId&&g.get(x,y-1,z).objectId===porchId)return
   seen[index]=1
   queue.push({at,stand:cell,distance:parent?parent.distance+1:0,parent})
  }
  // checkLane has already proved every edge of the run. Keep this chain
  // in the evidence and expand only from the landing, never sideways off
  // the upper platform onto an unrelated elevated sidewalk.
  lane:for(const run of runs){
   let parent:Node|undefined
   for(const [distance,at] of run.slice(0,-1).entries()){
    const cell=stand(at,undefined,false,porchId)
    if('code' in cell){reject(cell);continue lane}
    parent={at,stand:cell,distance,parent}
   }
   add(run.at(-1)!,parent)
  }
  for(let i=0;i<queue.length;i++){
   if(budget.visited>=100000)throw new SearchLimit()
   if(!(budget.visited++%256))await pause()
   const node=queue[i],{x,y,z}=node.at,roadId=goals.get(g.index(x,y,z))
   if(roadId)return {found:node,roadId}
   for(let dir=0;dir<4;dir++){
    if(!(node.stand.axis&axis(dir)))continue
    const at=step(node.at,node.stand,dir)
    if('code' in at)reject(at)
    else add(at,node,dir)
   }
  }
  return {doubt,obstacle}
 }
 return {stand,search,step,arrival,classify,unknown}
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
