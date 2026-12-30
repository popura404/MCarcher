import {buildingEntries,buildingGroundY,buildingEntrances,buildingGeometry,buildingPlan,generate,FLOOR_HEIGHT,makeBuilding,quarter,transformState,type Building,type DetailBox} from '../engine/index.ts'
import {floorLayout} from '../engine/buildings.ts'
import {foundationSurvey,terrainBase} from '../engine/foundation.ts'
import {inverseXZ,isAir} from '../engine/states.ts'
import {auditBuilding,isInteriorLamp} from './building-audit'

const H=FLOOR_HEIGHT,MAX_AREA=8192,MAX_AXIS=128
type Segment=[number,number,number,number]
type Door={x:number,z:number,facing:'south'|'east',kind:'inner'|'entry'|'service'}

// Segment endpoints are inclusive. Split each wall at its actual opening so
// the agent can distinguish free passages from protected structural cells.
function geometry(b:Building,index:number){
  const {width:w,depth:d,doorX,doorWidth,doorOfficeX,westDoorZ,partitionX:divider,
    passageZ,stairX:sx,stairZ:sz}=buildingPlan(b)
  const a=floorLayout(b,index)
  const partitions:Segment[]=[],doors:Door[]=[]
  function wall(x:number,z:number,X:number,Z:number){
    if(X>=x&&Z>=z)partitions.push([x,z,X,Z])
  }
  function across(z:number,end:number){
    wall(divider+1,z,a.doorX-1,z)
    wall(a.doorX+1,z,end,z)
    doors.push({x:a.doorX,z,kind:'inner',facing:'south'})
  }
  if(index===0){
    if(divider){
      doors.push({x:doorOfficeX,z:d-1,kind:'service',facing:'south'})
      for(let i=0;i<2;i++)doors.push({x:0,z:westDoorZ+i,kind:'service',facing:'east'})
    }else for(let i=0;i<doorWidth;i++)doors.push({x:doorX+i,z:d-1,kind:'entry',facing:'south'})
  }
  if(divider){
    if(index)wall(divider,1,divider,d-2)
    else{
      wall(divider,1,divider,passageZ-1)
      wall(divider,passageZ+2,divider,d-2)
    }
  }
  if(a.split){
    across(a.frontZ,w-2)
    if(a.kind==='office'){
      across(a.backZ,a.sideX)
      wall(a.sideX,a.backZ+1,a.sideX,a.doorZ-1)
      wall(a.sideX,a.doorZ+1,a.sideX,d-2)
      doors.push({x:a.sideX,z:a.doorZ,kind:'inner',facing:'east'})
    }
  }
  const stairs=b.floors>1?{
    up:index+1<b.floors,down:index>0,ascent:'-Z',
    shaft:[sx,sz,sx+1,sz+H-1] as Segment,
    lowerLanding:[sx,sz+H,sx+1,sz+H] as Segment,
    upperLanding:[sx,sz-1,sx+1,sz-1] as Segment
  }:null
  const settings=b.floorPlans?.[index]
  return {entry:{level:0,x:doorX,z:d-1,width:doorWidth},stairs,doors,partitions,
    layout:{split:a.split,furnished:a.furnished,partitionOffset:a.partitionOffset,doorOffset:a.doorOffset,
      partitionRange:a.partitionRange,doorRange:a.doorRange,facade:settings?.facade??b.facade??'classic',
      use:settings?.use??b.use??'auto',finish:settings?.finish??b.finish??'auto',
      floor:settings?.floor??b.floor,partition:settings?.partition??b.partition}}
}

const legend:Record<string,string>={
  '#':'外墙','W':'外墙窗材','E':'主入口','D':'木门','|':'内隔墙','=':'玻璃护栏或隔挡',
  '^':'上行梯道，朝 -Z','v':'下行梯道顶部，朝 +Z','~':'挑空或无支撑',
  '.':'脚部和头部为空','F':'家具或双格净空内的阻挡','+':'双格净空以上有方块','L':'净空上方有灯'
}

function floorMap(b:Building,index:number,y:number,g:ReturnType<typeof geometry>){
  const {width:w,depth:d}=b,n=w*d,turn=quarter(b.rotation)
  const glass=transformState(b.glass,b.rotation)
  // Store only references to the palette strings for this floor, including
  // the ceiling (last upward tread). Do not construct a full-building map.
  const grid=new Array<string>(n*(H+1))
  generate([b],(x,Y,z,state)=>{
    const [u,v]=inverseXZ(x-b.x,z-b.z,w,d,turn,false)
    if(u<0||u>=w||v<0||v>=d)return
    grid[(Y-y)*n+v*w+u]=state
  },{minY:y,maxY:y+H})
  const partition=new Uint8Array(n)
  for(const [x,z,X,Z] of g.partitions)for(let v=z;v<=Z;v++)partition.fill(1,v*w+x,v*w+X+1)
  const symbol=(x:number,z:number)=>{
    const i=z*w+x,floor=grid[i],foot=grid[n+i],head=grid[2*n+i]
    const door=foot.startsWith('minecraft:oak_door[')&&foot.includes('half=lower')&&
      head===foot.replace('half=lower','half=upper')
    if(index===0&&z===g.entry.z&&x>=g.entry.x&&x<g.entry.x+g.entry.width&&
      (door||isAir(foot)&&isAir(head)))return 'E'
    if(door)return 'D'
    if(x===0||z===0||x===w-1||z===d-1){
      if(!isAir(glass))for(let dy=1;dy<H;dy++)if(grid[dy*n+i]===glass)return 'W'
      return '#'
    }
    if(partition[i])return '|'
    if(g.stairs){
      const [x0,z0,x1,z1]=g.stairs.shaft
      if(x>=x0&&x<=x1&&z>=z0&&z<=z1){
        if(g.stairs.up&&grid[(z1-z+1)*n+i].startsWith('minecraft:oak_stairs['))return '^'
        if(g.stairs.down&&floor.startsWith('minecraft:oak_stairs['))return 'v'
      }
    }
    if(isAir(floor)||/^minecraft:(?:lava|water|bubble_column|light|structure_void)(?:\[|$)/.test(floor))return '~'
    if(!isAir(foot)||!isAir(head))return !isAir(glass)&&(foot===glass||head===glass)?'=':'F'
    for(let dy=3;dy<=H;dy++){
      const state=grid[dy*n+i]
      if(isInteriorLamp(state))return 'L'
      if(dy<H&&!isAir(state))return '+'
    }
    return '.'
  }
  const ascii:string[]=[],used=new Set<string>()
  for(let z=0;z<d;z++){
    let row=''
    for(let x=0;x<w;x++){
      const cell=symbol(x,z)
      row+=cell
      used.add(cell)
    }
    ascii.push(row)
  }
  return {ascii,legend:Object.fromEntries([...used].map(k=>[k,legend[k]]))}
}

function levelPlan(b:Building,index:number,complete:boolean){
  const {width,depth}=b,turn=quarter(b.rotation),y=b.y+index*H
  const geo=buildingGeometry(b)
  const [dx,dz]=geo.project(0,0)
  const step=(x:number,z:number)=>{
    const [ax,az]=geo.project(x,z)
    return {x:ax-dx,z:az-dz}
  }
  const g=geometry(b,index)
  const details:DetailBox[]=[]
  for(const [x,h,z,X,Y,Z,state] of b.floorPlans?.[index]?.details??[]){
    if(details.length===128||typeof state!=='string'||state.length>256)throw Error('每层精修最多 128 个长方体，单个方块状态最多 256 字符')
    // Large plans skip generation, so validate a state even when the
    // renderer never sees it. Preserve the user's local (unrotated) value.
    try{transformState(state)}catch{throw Error('楼层精修包含无效方块状态')}
    details.push([x,h,z,X,Y,Z,state])
  }
  const omitted=!complete?'整栋超过巡检上限，不展开平面图。':
    width*depth>MAX_AREA||Math.max(width,depth)>MAX_AXIS?'平面图上限为 '+MAX_AREA+' 格，单边最多 '+MAX_AXIS+' 格。':undefined
  // The authoring grid has one cell per local coordinate. A rotated raster
  // can omit or duplicate a local cell, so never backfill it by last write.
  const local=geo.oblique?{...b,rotation:0}:b
  const map:{ascii?:string[],legend?:Record<string,string>,omitted?:string}=omitted?{omitted}:floorMap(local,index,y,g)
  return {index,y,width,depth,height:H,origin:{x:b.x+dx,y,z:b.z+dz},xStep:step(1,0),zStep:step(0,1),
    worldFront:['south','west','north','east'][turn],
    ...(geo.oblique?{frontVector:{x:geo.forward[0],z:geo.forward[1]},worldEntrances:buildingEntrances(b)}:{}),
    orientation:'旋转前本层坐标，左上为 (0,0)，列向右 +X，行向下 +Z 朝主入口。世界 XZ = origin.xz + x × xStep + z × zStep，世界 Y = origin.y + 局部 Y。段和矩形为 [x1,z1,x2,z2]，含两端。'+
      (geo.oblique?'平面图为旋转前的设计图，世界 XZ 为连续坐标。实际方块按格心取样，门和楼梯会就近对齐。worldFront 为门扇朝向，worldEntrances 为首层实际门格。':''),
    ...g,details,
    editing:'details 为本层 [x1,y1,z1,x2,y2,z2,方块状态]，Y 为地板上 1–4，含两端。方块朝向按旋转前填写。数组完整替换，后写优先，须避开隔墙、门口、楼梯和平台。',
    ...map}
}

/** Bounded, read-only MCP output. Never spread the original object or floor
 * overrides, which can include unrelated custom blocks and private labels. */
export function inspectBuilding(input:Building,level?:number){
  const b=makeBuilding(input.id,input.x,input.y,input.z,input)
  if(level!==undefined&&(!Number.isInteger(level)||level<0||level>=b.floors))
    throw Error('level 需为 0 至 '+(b.floors-1)+' 的整数')
  const {issues,levels,...audit}=auditBuilding(b)
  const ordered=level===undefined?issues:[...issues.filter(i=>i.index===level),...issues.filter(i=>i.index!==level)]
  const locations=ordered.slice(0,8).map(i=>{
    const [x,z]=buildingGeometry(b).toLocal(i.at.x-b.x,i.at.z-b.z)
    return {...i,local:{x,y:i.at.y-b.y-i.index*H,z}}
  })
  return {width:b.width,depth:b.depth,style:b.style,rotation:b.rotation,...audit,
    ...(terrainBase(b)?{foundation:foundationSurvey(b)}:{}),
    ...(b.entranceDesign?{entranceDesign:b.entranceDesign,groundY:buildingGroundY(b),floorY:b.y,entries:buildingEntries(b)}:{}),
    levels:level===undefined?levels:levels.filter(l=>l.index===level),issueCount:issues.length,issues:locations,
    ...(level===undefined?{}:{plan:levelPlan(b,level,audit.complete)})}
}
