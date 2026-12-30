import {buildingEntrances,buildingGeometry,buildingPlan,FLOOR_HEIGHT,generate,makeBuilding,quarter,transformState,type Building,type Emit,type Point} from '../engine/index.ts'
import {floorLayout} from '../engine/buildings.ts'
import {isAir} from '../engine/states.ts'

export interface BuildingLevel {
  /** Zero-based storey and world Y of the supporting floor blocks. */
  index:number
  y:number
  /** Facade cells of the configured window material, and interior light blocks. */
  windows:number
  lights:number
  /** Interior floor cells with two blocks of clearance, excluding treads. */
  reachable:number
  walkable:number
  doors:number
  reachableDoors:number
  /** Complete lanes up to the next floor, not individual treads. */
  stairs:number
  reachableStairs:number
}
type IssueKind='entrance'|'door'|'stairs'|'windows'|'lights'|'space'|'basement'
export interface BuildingAudit {
  complete:boolean
  scope:string
  /** World feet position in the middle of the designed entrance. */
  entry:Point
  entryWidth:number
  floors:number
  reachableFloors:number
  levels:BuildingLevel[]
  checks:{pass:boolean,title:string,detail:string}[]
  issues:{index:number,kind:IssueKind,at:Point,detail:string}[]
}

const LIMIT=524288, H=FLOOR_HEIGHT
// Per-voxel codes. Direction indices follow N,E,S,W. Lower and upper halves
// use the same low bits (direction and hinge) to rule out mismatched doors.
const AIR=0,SOLID=1,UNSUPPORTED=2,LAMP=3,STAIR=4,LOWER=8,UPPER=16
const SEEN=4, BOTH=3
export const isInteriorLamp=(state:string)=>/^minecraft:(?:sea_lantern|glowstone|shroomlight|[a-z]+_froglight|(?:soul_)?(?:lantern|torch|wall_torch)|end_rod)(?:\[|$)/.test(state)
function classify(state:string){
  if(isAir(state))return AIR
  const id=state.split('[',1)[0]
  if(/^minecraft:(?:water|lava|bubble_column|light|structure_void)$/.test(id))return UNSUPPORTED
  if(isInteriorLamp(state))return LAMP
  if(id==='minecraft:oak_door'||id==='minecraft:oak_stairs'){
    const facing=/(?:\[|,)facing=(north|east|south|west)(?:,|\])/.exec(state)
    if(!facing)return UNSUPPORTED
    const dir=['north','east','south','west'].indexOf(facing[1])
    if(id==='minecraft:oak_stairs')return state.includes('half=bottom')&&state.includes('shape=straight')?STAIR+dir:UNSUPPORTED
    return (state.includes('half=lower')?LOWER:UPPER)+dir*2+Number(state.includes('hinge=right'))
  }
  return SOLID
}

/** Inspect one generated design. No project, world, or entity state is needed. */
export function auditBuilding(input:Building):BuildingAudit {
  const b=makeBuilding(input.id,input.x,input.y,input.z,input)
  const plan=buildingPlan(b),turn=quarter(b.rotation)
  const geo=buildingGeometry(b),{width,depth}=geo
  const size=width*depth,height=b.floors*H,volume=size*(height+1)
  const index=(x:number,y:number,z:number,stairs=false)=>{
    const [xx,zz]=stairs?geo.stair(x,z):geo.toWorld(x,z)
    return y*size+zz*width+xx
  }
  const feet=(p:number):Point=>({x:b.x+p%width,y:b.y+Math.floor(p/size)+1,z:b.z+Math.floor(p%size/width)})
  const entrances=buildingEntrances(b).map(p=>(p.z-b.z)*width+p.x-b.x)
  const entry=feet(entrances[Math.floor((plan.doorWidth-1)/2)]??index(plan.doorX,0,b.depth-1))
  const result:BuildingAudit={complete:volume<=LIMIT,entry,entryWidth:plan.doorWidth,floors:b.floors,reachableFloors:0,
    scope:'仅检查单栋草稿。按双格净空、可开木门和定向楼梯步行，不跳跃。窗材与灯具按格统计，未模拟光照、模组碰撞或周边阻挡。',
    levels:[],issues:[],checks:[]}
  if(!result.complete){
    result.checks.push({pass:false,title:'巡检范围过大',detail:'需检查 '+volume+' 格，单栋上限 '+LIMIT+' 格。请减少楼层或缩小占地后重试。'})
    return result
  }

  const {levels,issues,checks}=result
  for(let i=0;i<b.floors;i++)levels.push({index:i,y:b.y+i*H,windows:0,lights:0,walkable:0,reachable:0,
    doors:0,reachableDoors:0,stairs:i+1<b.floors?2:0,reachableStairs:0})
  const issue=(index:number,kind:IssueKind,p:number,detail:string)=>issues.push({index,kind,at:feet(p),detail})
  // Only the ceiling of the highest floor is needed. Six bytes per sampled
  // voxel at most, independent of the length of material names.
  const blocks=new Uint8Array(volume),walk=new Uint8Array(volume),queue=new Int32Array(volume)
  const exterior=new Uint8Array(size)
  for(let z=0;z<depth;z++)for(let x=0;x<width;x++){
    if(!geo.contains(x,z))continue
    const [u,v]=geo.toLocal(x,z)
    if(!u||!v||u===b.width-1||v===b.depth-1||
      !geo.contains(x-1,z)||!geo.contains(x+1,z)||!geo.contains(x,z-1)||!geo.contains(x,z+1))exterior[z*width+x]=1
  }
  const states=new Map<string,number>(),glass=transformState(b.glass,b.rotation)
  const read:Emit=(x,y,z,state)=>{
    const xx=x-b.x,zz=z-b.z,yy=y-b.y
    if(yy<0||xx<0||xx>=width||zz<0||zz>=depth)return
    let code=states.get(state)
    if(code===undefined){code=classify(state);states.set(state,code)}
    blocks[yy*size+zz*width+xx]=code
    if(!yy)return
    if(exterior[zz*width+xx]){
      if(yy%H&&state===glass&&code!==AIR)levels[Math.floor(yy/H)].windows++
    }else if(code===LAMP){
      // A roof light over the double-height loading hall serves the ground
      // floor. Do not count it as a fixture in an upstairs office.
      const hall=plan.partitionX&&geo.toLocal(xx,zz)[0]<plan.partitionX
      levels[hall?0:Math.floor((yy-1)/H)].lights++
    }
  }
  // The generator prefilters furniture boxes against its clip. For dense
  // authored plans avoid checking all 128 boxes for every cell of a floor.
  const details=levels.reduce((sum,l)=>sum+(b.floorPlans?.[l.index]?.details?.length??0),0)
  if(size*details>1000000){
    for(let z=0;z<depth;z+=32)for(let x=0;x<width;x+=32)
      generate([b],read,{minX:b.x+x,maxX:b.x+x+31,minZ:b.z+z,maxZ:b.z+z+31,maxY:b.y+height})
  }else generate([b],read,{maxY:b.y+height})

  // The two low bits allow travel along Z and X, respectively. A door
  // can be opened along its normal, never sideways through the doorjamb.
  function clearance(p:number){
    const floor=blocks[p],lo=blocks[p+size],hi=blocks[p+2*size]
    if(floor===AIR||floor===UNSUPPORTED||floor>=LOWER)return 0
    if(lo===AIR&&hi===AIR)return BOTH
    if(lo>=LOWER&&lo<UPPER&&hi===lo+UPPER-LOWER)return 1<<((lo>>1)&1)
    return 0
  }
  const {stairX:sx,stairZ:sz}=plan
  const tread=(x:number,f:number,step:number)=>index(x,f*H+step,sz+H-step,true)
  const threshold=new Set(entrances)
  for(const level of levels){
    const base=level.index*H*size
    for(let z=1;z<depth-1;z++)for(let x=1,p=base+z*width+1;x<width-1;x++,p++){
      if(!base&&threshold.has(p))continue
      walk[p]=clearance(p)
      if(walk[p]&&blocks[p]<STAIR)level.walkable++
    }
    // Only the designed stair shafts may change elevation. Furniture made
    // from stair blocks cannot create a shortcut or count as a staircase.
    if(level.stairs)for(let x=sx;x<=sx+1;x++)for(let k=1;k<H;k++){
      const p=tread(x,level.index,k)
      if(blocks[p]===STAIR+turn)walk[p]=clearance(p)
    }
  }

  const offsets=[-width,1,width,-1],south=(turn+2)%4,east=(turn+1)%4
  const doorFaces=(p:number,dir:number)=>((blocks[p+size]-LOWER)>>1)===dir
  let head=0,tail=0,clearEntry=0
  function visit(p:number,axis:number){
    if((walk[p]&axis)&&!(walk[p]&SEEN)){walk[p]|=SEEN;queue[tail++]=p}
  }
  if(entrances.length!==plan.doorWidth)issue(0,'entrance',index(plan.doorX,0,b.depth-1),'主入口净宽不足。')
  for(const p of entrances){
    const inside=p-offsets[south],axis=1<<(south&1)
    if((clearance(p)&axis)&&(walk[inside]&axis)&&(b.style==='warehouse'||doorFaces(p,south))){
      clearEntry++
      visit(inside,axis)
    }else if(!issues.length)issue(0,'entrance',p,'检查门槛、门扇方向及门内一格的双格净空。')
  }
  // Exterior cells are never enqueued. Crossing the facade cannot wrap a
  // row or bypass internal doors by walking outside.
  while(head<tail){
    const p=queue[head++]
    if(blocks[p]<STAIR)levels[Math.floor(p/(size*H))].reachable++
    for(let dir=0;dir<4;dir++){
      const axis=1<<(dir&1)
      if(!(walk[p]&axis))continue
      const n=p+offsets[dir]
      visit(n,axis)
      if(blocks[n+size]===STAIR+dir)visit(n+size,axis)
      if(blocks[p]===STAIR+(dir^2))visit(n-size,axis)
    }
  }

  let doors=0,passedDoors=0,stairs=0,passedStairs=0,area=0,reached=0,windows=0,lights=0
  const seen=(p:number)=>!!(walk[p]&SEEN)
  // A sliver of free space behind a chair is common. Only flag a disconnected
  // room when it contains at least a 3x3 square of clear, supported floor.
  function isolatedRoom(f:number){
    const begin=f*H*size
    for(let p=begin+width+1;p<begin+size-width-1;p++){
      if(walk[p]!==BOTH||blocks[p]>=STAIR)continue
      let clear=true
      for(let z=-1;z<=1&&clear;z++)for(let x=-1;x<=1;x++){
        const q=p+z*width+x
        if(walk[q]!==BOTH||blocks[q]>=STAIR){clear=false;break}
      }
      if(clear)return p
    }
  }
  for(const level of levels){
    const f=level.index,y=f*H,layout=floorLayout(b,f)
    const landing=index(sx,y,sz-1,true)
    if(level.reachable){
      result.reachableFloors++
      if(level.walkable-level.reachable>=9){
        const room=isolatedRoom(f)
        if(room!==undefined)issue(f,'space',room,'此处至少 3×3 格有净空但无法从主入口走到，请为家具或隔断留出通道。')
      }
    }else issue(f,'space',landing,'检查本层地板、入口和楼梯平台是否连通。')
    if(!level.windows)issue(f,'windows',index(1,y+1,0),'调整本层立面，增加窗材并复核通透性。')
    if(!level.lights)issue(f,'lights',index(sx,y+H-1,sz-1),'复核室内顶灯，必要时增设灯具。')
    function inspectDoor(x:number,z:number,dir:number){
      level.doors++
      const [u,v]=geo.door(x,z,dir===east,z===layout.backZ&&layout.backZ-layout.frontZ===2)
      const p=y*size+v*width+u,d=offsets[dir],axis=1<<(dir&1)
      if(doorFaces(p,dir)&&seen(p)&&seen(p-d)&&seen(p+d)&&(walk[p-d]&walk[p+d]&axis))level.reachableDoors++
      else issue(f,'door',p,'检查内门配对、朝向及两侧净空，试着移动门或摆件。')
    }
    if(layout.split){
      inspectDoor(layout.doorX,layout.frontZ,south)
      if(layout.kind==='office'){
        inspectDoor(layout.doorX,layout.backZ,south)
        inspectDoor(layout.sideX,layout.doorZ,east)
      }
    }
    for(let lane=0;lane<level.stairs;lane++){
      const x=sx+lane,axis=1<<(turn&1)
      let p=tread(x,f,0),ok=seen(p)&&!!(walk[p]&axis)
      for(let k=1;k<=H&&ok;k++){
        p=tread(x,f,k)
        ok=seen(p)&&!!(walk[p]&axis)&&blocks[p]===STAIR+turn
      }
      if(ok){p=index(x,y+H,sz-1,true);ok=seen(p)&&!!(walk[p]&axis)}
      if(ok)level.reachableStairs++
      else issue(f,'stairs',p,'检查上行踏步方向、上下平台和连续双格净空。')
    }
    area+=level.walkable;reached+=level.reachable
    doors+=level.doors;passedDoors+=level.reachableDoors
    stairs+=level.stairs;passedStairs+=level.reachableStairs
    windows+=level.windows;lights+=level.lights
  }
  const check=(kind:IssueKind,title:string,summary:string)=>{
    const first=issues.find(i=>i.kind===kind)
    let detail=summary
    if(first){
      const {x,y,z}=first.at
      detail+='　'+(first.index+1)+' 层 ('+x+', '+y+', '+z+') '+first.detail
    }
    checks.push({pass:!first,title,detail})
  }
  check('entrance','主入口净空',clearEntry+' / '+plan.doorWidth+' 格可通行')
  check('space','楼层通达',result.reachableFloors+' / '+b.floors+' 层，室内可达 '+reached+' / '+area+' 格')
  check('stairs','楼梯与平台',stairs?passedStairs+' / '+stairs+' 条上行梯道贯通':'单层建筑，无需楼梯')
  check('door','室内门通行',doors?passedDoors+' / '+doors+' 扇内门两侧可达':'无内门')
  check('windows','立面窗材',windows+' 格，'+levels.filter(l=>l.windows).length+' / '+b.floors+' 层设窗')
  check('lights','室内照明',lights+' 格灯具，'+levels.filter(l=>l.lights).length+' / '+b.floors+' 层有灯')
  if(b.entranceDesign?.base.kind==='basement'){
    const hatch=index(1,0,b.depth-3)
    if(!seen(hatch)||!seen(index(1,0,b.depth-2)))issue(0,'basement',hatch,'请清理首层活板门与梯口前的通道。')
    check('basement','半地下室梯口','核验主入口至活板门及其前方的双格净空')
  }
  return result
}
