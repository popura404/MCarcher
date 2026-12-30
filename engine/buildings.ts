import type { Bounds,Building,Emit,DetailBox } from './model.ts'
import { AIR, limitInt, makeBuilding, point, quarter, FLOOR_HEIGHT } from './model.ts'
import {baseBlock,footing,validateFoundation} from './foundation.ts'
import { interiorPalette, makeInterior } from './interiors.ts'
import { makeFacade } from './facades.ts'
import { inverseXZ, transformState, transformXZ } from './states.ts'
import { buildingGeometry, type BuildingGeometry } from './building-geometry.ts'
import {generatePorch,localEntries,mainOpening} from './entrance.ts'

export interface BuildingPlan {
  width:number
  depth:number
  floors:number
  /** 0 for the buildings without a full-height dividing wall. */
  partitionX:number
  stairX:number
  stairZ:number
  /** The opening occupies [doorX,doorX+doorWidth) along the local south wall. */
  doorX:number
  doorWidth:number
  westDoorZ:number
  doorOfficeX:number
  passageZ:number
}

export interface BuildingEntrance { x:number; z:number; dx:number; dz:number }
const outward=[[0,1],[-1,0],[0,-1],[1,0]]

/** Keep the requested number of lanes even if several local cells would
 * round to the same voxel. Each threshold must lead directly outside. */
function opening(b:Building,g:BuildingGeometry,u:number,v:number,count:number,west=false,
  reserved?:Map<number,number>):BuildingEntrance[]{
  const [dx,dz]=outward[(quarter(b.rotation)+Number(west))%4]
  const [px,pz]=g.project(u,v)
  let best=Infinity,result:BuildingEntrance[]=[]
  // Local +X (or +Z on the west wall) points along the opening.
  const tx=dz,tz=-dx
  const range=g.oblique?4:0
  for(let shift=-range;shift<=range;shift++){
    const row:BuildingEntrance[]=[]
    let cost=0
    for(let i=0;i<count;i++){
      const a=Math.round(px)+tx*(shift+i),c=Math.round(pz)+tz*(shift+i)
      let x=a,z=c
      if(g.oblique){
        let n=range+count
        while(n>=-range-count&&!g.contains(a+n*dx,c+n*dz))n--
        x=a+dx*n;z=c+dz*n
        if(n< -range-count||!g.contains(x-2*dx,z-2*dz)||g.contains(x+dx,z+dz)
          ||reserved?.has(z*g.width+x))break
        const [ix,iz]=g.toLocal(x-dx,z-dz)
        if(!g.contains(x-dx+tx,z-dz+tz)||!g.contains(x-dx-tx,z-dz-tz))break
        if(ix===0||ix===b.width-1||iz===0||iz===b.depth-1)cost+=30
      }
      const [sx,sz]=g.project(west?u:u+i,west?v+i:v)
      cost+=(x-sx)**2+(z-sz)**2
      row.push({x:b.x+x,z:b.z+z,dx,dz})
    }
    if(row.length===count&&cost<best){best=cost;result=row}
  }
  return result
}

/** World XZ coordinates in local left-to-right order, plus the outward
 * cardinal step used by the door block and pedestrian routing. */
export function buildingEntrances(input:Building):BuildingEntrance[]{
  const b=makeBuilding(input.id,input.x,input.y,input.z,input)
  const p=buildingPlan(b)
  return opening(b,buildingGeometry(b),p.doorX,p.depth-1,p.doorWidth)
}

export function buildingEntries(input:Building){
  const b=makeBuilding(input.id,input.x,input.y,input.z,input),g=buildingGeometry(b)
  return localEntries(b).map(({key,role,x,width,minWidth,required})=>({
    key,role,required,minWidth,lanes:opening(b,g,x,b.depth-1,width)
  }))
}

/** Architecture decisions use the complete building's coordinates even when
 * rendering a single section or floor. All dimensions are in blocks. */
export function buildingPlan(input:Building):BuildingPlan {
  const b=makeBuilding(input.id,input.x,input.y,input.z,input)
  const {width:w,depth:d,floors}=b
  const warehouse=b.style==='warehouse'
  const {partitionX,doorWidth,doorX}=mainOpening(b)
  const stairX=w-4,stairZ=Math.floor((d-5)/2)
  const westDoorZ=warehouse?Math.min(d-3,stairZ+7):-1
  const passageZ=Math.min(stairZ+6,d-3)
  const doorOfficeX=warehouse?partitionX+2:-1
  return {width:w,depth:d,floors,partitionX,stairX,stairZ,doorX,doorWidth,westDoorZ,doorOfficeX,passageZ}
}

/** Effective layout in unrotated coordinates. kind describes available
 * partitions, even if split is off. Nonexistent walls/doors use -1. */
export interface FloorLayout {
  kind:'none'|'single'|'office'
  split:boolean
  furnished:boolean
  partitionRange:[number,number]
  doorRange:[number,number]
  partitionOffset:number
  doorOffset:number
  frontZ:number
  backZ:number
  sideX:number
  doorX:number
  doorZ:number
}

function resolveFloor(b:Building,plan:BuildingPlan,index:number):FloorLayout {
  const {width:w,depth:d,partitionX:divider,stairX:sx,stairZ:sz}=plan
  const overrides=b.floorPlans
  const local=overrides&&Object.hasOwn(overrides,index)?overrides[index]:undefined
  const furnished=typeof local?.furnished==='boolean'?local.furnished:b.furnished
  if(sz<4)return {kind:'none',split:false,furnished,partitionRange:[0,0],doorRange:[0,0],
    partitionOffset:0,doorOffset:0,frontZ:-1,backZ:-1,sideX:-1,doorX:-1,doorZ:-1}

  // Leave shops and the warehouse open downstairs unless the user explicitly
  // asks for a partition. In a warehouse this only affects the office wing.
  const split=typeof local?.split==='boolean'?local.split:b.split&&(index>0||b.style==='residential')
  const width=w-divider-2
  const full=index>0&&sz>=5&&width>=8
  const front=sz-(full?3:2),side=sx-2
  // A single offset moves all adjustable walls. Each stops independently
  // at the landing, stair railing or minimum clear room/corridor width.
  const partitionRange:[number,number]=full?[Math.min(4-sz,divider+4-side),4]:[2-front,0]
  const partitionOffset=limitInt(local?.partitionOffset,...partitionRange,0)
  const frontZ=limitInt(front+partitionOffset,2,sz-2)
  const backZ=full?limitInt(sz+partitionOffset,Math.max(4,frontZ+2),sz+4):-1
  const sideX=full?limitInt(side+partitionOffset,divider+4,side):-1

  const baseX=divider+Math.min(3,width-3),baseZ=Math.min(d-2,sz+8)
  const minX=divider+2,maxX=full?sideX-1:sx-1
  const minZ=sz+6,maxZ=d-2
  const doorRange:[number,number]=full?
    [Math.min(minX-baseX,minZ-baseZ),Math.max(maxX-baseX,maxZ-baseZ)]:[minX-baseX,maxX-baseX]
  const doorOffset=limitInt(local?.doorOffset,...doorRange,0)
  const doorX=limitInt(baseX+doorOffset,minX,maxX)
  const doorZ=full?limitInt(baseZ+doorOffset,minZ,maxZ):-1
  return {kind:full?'office':'single',split,furnished,partitionRange,doorRange,
    partitionOffset,doorOffset,frontZ,backZ,sideX,doorX,doorZ}
}

/** The inspector and renderer can use the same dimension-dependent limits. */
export function floorLayout(input:Building,index:number):FloorLayout {
  const b=makeBuilding(input.id,input.x,input.y,input.z,input)
  if(!Number.isInteger(index)||index<0||index>=b.floors)throw Error('楼层编号超出建筑范围。')
  return resolveFloor(b,buildingPlan(b),index)
}

// Inverse sampling is continuous for the shell, but may duplicate or lose a
// one-block door and cannot keep successive stair treads face-adjacent. Place
// those features once on the destination lattice, before applying any clip.
function accessPlan(b:Building,g:BuildingGeometry,p:BuildingPlan,layouts:FloorLayout[]){
  const cells=new Map<number,number>(),flights=new Map<number,number>(),portals=new Set<number>()
  const stride=g.width*g.depth
  const [fx,fz]=outward[quarter(b.rotation)]
  function door(x:number,z:number,f:number,side:boolean,hinge:number,exterior=false,loading=false){
    const key=f*stride+z*g.width+x
    const delta=side?fz-g.width*fx:-fx-g.width*fz
    if(loading)portals.add(key)
    cells.set(key,loading?-1:(side?2:0)+hinge)
    for(const dir of exterior?[1]:[-1,1]){
      for(let i=1;i<=(exterior?2:1);i++){
        const target=key+i*dir*delta
        if(exterior&&i===2){
          const [u,v]=g.toLocal(target%g.width,Math.floor(target/g.width))
          if(!u||!v||u===b.width-1||v===b.depth-1)continue
        }
        if(!cells.has(target))cells.set(target,-1)
      }
    }
  }
  const warehouse=b.style==='warehouse'
  opening(b,g,p.doorX,b.depth-1,p.doorWidth).forEach(({x,z},i)=>door(x-b.x,z-b.z,0,false,i,true,warehouse))
  if(warehouse){
    opening(b,g,p.doorOfficeX,b.depth-1,1,false,cells).forEach(({x,z})=>door(x-b.x,z-b.z,0,false,0,true))
    opening(b,g,0,p.westDoorZ,2,true,cells).forEach(({x,z},i)=>door(x-b.x,z-b.z,0,true,i,true))
  }
  if(b.floors>1)for(let lane=-1;lane<2;lane++)for(let k=0;k<=6;k++){
    const [x,z]=g.stair(p.stairX+lane,p.stairZ+5-k)
    flights.set(z*g.width+x,lane<0?-1:k)
  }
  layouts.forEach((a,f)=>{
    if(!a.split)return
    const front=g.door(a.doorX,a.frontZ)
    door(...front,f,false,0)
    if(a.kind==='office'){
      const close=a.backZ-a.frontZ===2
      const back=g.door(a.doorX,a.backZ,false,close)
      door(...back,f,false,0)
      if(close&&Math.abs(front[0]-back[0])===2&&Math.abs(front[1]-back[1])===2)
        cells.set(f*stride+((front[1]+back[1])/2)*g.width+(front[0]+back[0])/2,-1)
      door(...g.door(a.sideX,a.doorZ,true),f,true,0)
    }
  })
  // A sparse local lamp grid can miss all destination centres at once on
  // compact rotated plans. Hang a fixture inside the occupied wing.
  function sampledLamp(){
    for(let v=3;v<b.depth-1;v+=7)for(let u=3;u<b.width-1;u+=8){
      if(u<=p.partitionX)continue
      const [x,z]=g.toWorld(u,v),[i,j]=g.toLocal(x,z),key=z*g.width+x
      if(i===u&&j===v&&!flights.has(key)&&!portals.has(key))return true
    }
    return false
  }
  const lit=sampledLamp(),lamps:number[]=[]
  layouts.forEach((a,f)=>{
    if(lit&&(f<b.floors-1||!b.crown||b.crown==='classic'))return
    for(let v=2;v<b.depth-1;v++)for(let u=p.partitionX+2;u<b.width-2;u++){
      const [x,z]=g.toWorld(u,v),[i,j]=g.toLocal(x,z),key=z*g.width+x
      if(flights.has(key)||portals.has(key)||i<=p.partitionX||i>=b.width-1||j<=0||j>=b.depth-1)continue
      if(a.split&&(j===a.frontZ||a.kind==='office'&&(j===a.backZ||i===a.sideX)))continue
      lamps[f]=key;return
    }
  })
  return {cells,flights,portals,stride,lamps}
}

/** One-cell objects can be missed or duplicated during inverse sampling.
 * Assign each a single nearest free centre. Resolve all competing anchors
 * before applying the worker clip, with the same last-authored precedence
 * as boxes. Multi-cell boxes still use the common inverse transform. */
function detailAnchors(b:Building,g:BuildingGeometry,access:ReturnType<typeof accessPlan>,
  plan:BuildingPlan,layout:FloorLayout,f:number,boxes:DetailBox[]){
  const targets=new Map<number,number>(),used=new Set<number>()
  for(let i=boxes.length-1;i>=0;i--){
    const [x,,z,X,,Z]=boxes[i],local=z*b.width+x
    if(x!==X||z!==Z||targets.has(local))continue
    const [px,pz]=g.project(x,z),a=Math.round(px),c=Math.round(pz)
    let best=Infinity,key=-1
    for(let u=a-1;u<=a+1;u++)for(let v=c-1;v<=c+1;v++){
      const candidate=v*g.width+u,error=(u-px)**2+(v-pz)**2
      if(error>=best||used.has(candidate)||access.flights.has(candidate)||
        access.cells.has(f*access.stride+candidate))continue
      const [i,j]=g.toLocal(u,v)
      if(i<=plan.partitionX||j<=0||i>=b.width-1||j>=b.depth-1)continue
      if(layout.split&&(j===layout.frontZ||layout.kind==='office'&&(
        j===layout.backZ&&i<=layout.sideX||i===layout.sideX&&j>layout.backZ)))continue
      key=candidate;best=error
    }
    used.add(key);targets.set(local,key)
  }
  return targets
}

export function generateBuilding(input:Building,emit:Emit,bounds:Bounds):void {
  const b=makeBuilding(input.id,input.x,input.y,input.z,input)
  validateFoundation(b)
  if(b.entranceDesign)generatePorch(b,emit,bounds)
  const origin=point(b),turns=quarter(b.rotation)
  const g=b.rotation%90?buildingGeometry(b):undefined
  const ax=bounds.minX-origin.x,az=bounds.minZ-origin.z,bx=bounds.maxX-origin.x,bz=bounds.maxZ-origin.z
  const unproject=g?g.toLocal:(x:number,z:number)=>inverseXZ(x,z,b.width,b.depth,turns,false)
  const [x1,z1]=unproject(ax,az),[x2,z2]=unproject(bx,bz)
  let xMin=Math.min(x1,x2),xMax=Math.max(x1,x2),zMin=Math.min(z1,z2),zMax=Math.max(z1,z2)
  if(g){
    const [x3,z3]=g.toLocal(ax,bz),[x4,z4]=g.toLocal(bx,az)
    xMin=Math.min(xMin,x3,x4);xMax=Math.max(xMax,x3,x4)
    zMin=Math.min(zMin,z3,z4);zMax=Math.max(zMax,z3,z4)
  }else if(b.entranceDesign){
    // Exterior parts expand the clip but never expand the interior raster.
    xMin=Math.max(xMin,0);xMax=Math.min(xMax,b.width-1)
    zMin=Math.max(zMin,0);zMax=Math.min(zMax,b.depth-1)
    if(xMin>xMax||zMin>zMax)return
  }
  const yMin=bounds.minY-origin.y,yMax=bounds.maxY-origin.y
  const thresholds=b.entranceDesign?localEntries(b):undefined
  const plan=buildingPlan(b)
  const {width:w,depth:d,partitionX:divider,stairX:sx,stairZ:sz,doorX:entry,doorWidth:doorW,passageZ}=plan
  const high=b.floors*FLOOR_HEIGHT,warehouse=b.style==='warehouse',shop=b.style==='shop'
  const officeWidth=w-divider-2
  const oriented=(s:string)=>transformState(s,b.rotation)
  const wall=oriented(b.wall),floor=oriented(b.floor),roof=oriented(b.roof),glass=oriented(b.glass)
  const beam=warehouse?'minecraft:polished_andesite':shop?'minecraft:brown_terracotta':'minecraft:stripped_dark_oak_log[axis=y]'
  const accent=warehouse?'minecraft:gray_concrete':shop?'minecraft:cut_sandstone':'minecraft:spruce_planks'
  const light='minecraft:sea_lantern'
  const stair=oriented('minecraft:oak_stairs[facing=north,half=bottom,shape=straight,waterlogged=false]')
  const chair=oriented('minecraft:spruce_stairs[facing=south,half=bottom,shape=straight,waterlogged=false]')
  const door:string[][]=[]
  for(const facing of ['south','east']){
    const pair:string[]=[]
    for(const hinge of ['left','right'])for(const half of ['lower','upper'])
      pair.push(oriented('minecraft:oak_door[facing='+facing+',half='+half+',hinge='+hinge+',open=false,powered=false]'))
    door.push(pair)
  }
  const gap=(pos:number,start:number,end:number)=>pos>=start&&pos<end
  const inEntry=(x:number)=>gap(x,entry,entry+doorW)
  const aisleX=divider+Math.min(3,officeWidth-3)
  const yFloor=b.floors-1
  const northDoor=divider+Math.min(3,officeWidth-4)
  const layouts:FloorLayout[]=[]
  const furnishings:(ReturnType<typeof makeInterior>|undefined)[]=[]
  const classicColors:(ReturnType<typeof interiorPalette>|undefined)[]=[]
  const partitions:string[]=[],flooring:string[]=[]
  type Placement=[...DetailBox,number?]
  const details:(Placement[]|undefined)[]=[]
  const first=Math.max(0,Math.floor(yMin/FLOOR_HEIGHT)),last=Math.min(yFloor,Math.floor(yMax/FLOOR_HEIGHT))
  for(let f=first;f<=last;f++)layouts[f]=resolveFloor(b,plan,f)
  const access=g&&accessPlan(b,g,plan,layouts)
  const facade=b.facade&&b.facade!=='classic'||b.crown&&b.crown!=='classic'||
     b.floorPlans&&Object.values(b.floorPlans).some(p=>p.facade&&p.facade!=='classic')?makeFacade(b,plan):undefined
  for(let f=first;f<=last;f++){
    const settings=b.floorPlans?.[f]
    const use=settings?.use??b.use??'auto',finish=settings?.finish??b.finish??'auto'
    // Skip all boxes outside the requested worker clip before transforming states.
    const boxes=settings?.details
    if(boxes?.length){
      const visible:Placement[]=[]
      const anchors=g&&access?detailAnchors(b,g,access,plan,layouts[f],f,boxes):undefined
      for(let i=boxes.length-1;i>=0;i--){
        const [x,y,z,X,Y,Z,state]=boxes[i]
        if(y+f*FLOOR_HEIGHT>yMax||Y+f*FLOOR_HEIGHT<yMin)continue
        const k=x===X&&z===Z?anchors?.get(z*w+x):undefined
        if(k!==undefined&&g){
          const u=k%g.width,v=Math.floor(k/g.width)
          if(u<ax||u>bx||v<az||v>bz)continue
        }else if(x>xMax||X<xMin||z>zMax||Z<zMin)continue
        visible.push([x,y,z,X,Y,Z,oriented(state),k])
      }
      if(visible.length)details[f]=visible
    }
    // Historically choosing a finish also switched the automatic furnishing
    // algorithm. A style preset recolors the existing algorithm instead.
    // Explicit per-level finishes and named uses retain their own behavior.
    const layout=use==='auto'&&settings?.finish===undefined?b.autoLayout:undefined
    if(layout==='classic'){
      if(finish!=='auto')classicColors[f]=interiorPalette(finish,b.rotation)
    }else if(layout==='program'||use!=='auto'||finish!=='auto')furnishings[f]=makeInterior(b,plan,layouts[f],f,use,finish)
    const partition=settings?.partition??b.partition
    partitions[f]=partition?oriented(partition):furnishings[f]?.partition??classicColors[f]?.partition??wall
    flooring[f]=settings?.floor?oriented(settings.floor):floor
  }
  // Openings are structural. The storefront keeps the legacy entry coordinates.
  function entryCell(x:number,z:number,y:number){
    if(y<=2&&warehouse&&x===0&&gap(z,plan.westDoorZ,plan.westDoorZ+2))return true
    if(z!==d-1)return false
    return inEntry(x)&&y<=(warehouse?6:2)||warehouse&&x===plan.doorOfficeX&&y<=2
  }
  function shell(x:number,y:number,z:number,f:number,sy:number):string {
    const front=z===d-1,back=z===0,across=front||back
    const h=across?x:z,corner=across&&(x===0||x===w-1)
    if(corner)return beam
    if(front&&inEntry(x)){
      if(warehouse){
        if(y<Math.min(high,7))return AIR
        if(y===7&&high>7)return beam
      } else if(f===0&&sy<=2)return door[0][(x-entry)*2+sy-1]
    }
    if(warehouse&&front&&(x===entry-1||x===entry+doorW)&&x<divider&&y<Math.min(high,7))
      return y%2?'minecraft:yellow_concrete':'minecraft:black_concrete'
    if(warehouse&&x===0&&f===0&&sy<=2&&gap(z,plan.westDoorZ,plan.westDoorZ+2))
      return door[1][2*(z-plan.westDoorZ)+sy-1]
    if(warehouse&&front&&x===plan.doorOfficeX&&f===0&&sy<=2)return door[0][sy-1]
    if(warehouse&&across&&x===divider)return beam
    if(shop&&f===0&&front){
      if(sy===4)return x%2?roof:'minecraft:white_concrete'
      if(x>1&&x<w-2&&x!==entry-1&&x!==entry+doorW)return glass
      return wall
    }
    if(shop&&f===0&&sy===4&&(x===0||x===w-1))return roof
    if(h%6===0&&warehouse)return beam
    if(sy===2||sy===3){
      if(front&&warehouse&&x>=entry-1&&x<=entry+doorW&&y<=7)return wall
      if(h%5===2||h%5===3||(!warehouse&&h%5===4))return glass
    }
    return sy===4&&warehouse?accent:wall
  }

  function ceiling(x:number,y:number,z:number):string {
    if(y===0)return flooring[0]
    if(x%8===3&&z%7===3)return light
    if(x===0||x===w-1||z===0||z===d-1)return accent
    return flooring[y/FLOOR_HEIGHT]
  }

  function rooftop(x:number,y:number,z:number):string {
    const a=y-high,edge=x===0||x===w-1||z===0||z===d-1
    if(a===0&&!edge&&x%8===3&&z%7===3)return light
    if(shop){
      if(a===0||a===1&&edge)return roof
      if(gap(x,w-6,w-3)&&gap(z,2,5))return a===2?'minecraft:iron_block':'minecraft:polished_andesite'
      return AIR
    }
    const top=Math.min(2,Math.floor(Math.min(x,w-1-x)/Math.max(1,Math.floor(w/6))))
    if(a>top)return AIR
    if(warehouse&&x>Math.floor(w/3)&&x<w-Math.floor(w/3)-1&&z>=2&&z<d-2&&z%6>=3)return glass
    if(!warehouse&&a===2&&x===w-4&&z===3)return 'minecraft:bricks'
    return roof
  }

  function furniture(x:number,z:number,sy:number,f:number,layout:FloorLayout,key:number):string {
    // Internal walls, doors, stairs and their railings have already taken
    // priority. Explicit objects may replace auto furniture, even if turned off.
    const boxes=details[f]
    if(boxes&&x>divider)for(const a of boxes){
      if(sy>=a[1]&&sy<=a[4]&&(a[7]===undefined?x>=a[0]&&x<=a[3]&&z>=a[2]&&z<=a[5]:key===a[7]))return a[6]
    }
    if(!layout.furnished)return AIR
    // A one-cell aisle sampled on the diagonal may join only at the
    // corners. Keep a second cell along the circulation spine so its
    // neighbours remain face-connected after rasterization.
    if(g&&layout.split&&z<layout.frontZ&&z>=layout.frontZ-2)return AIR
    if(g&&layout.split&&layout.kind==='office'&&z>layout.backZ&&z<=layout.backZ+2&&
      Math.abs(x-layout.doorX)<=1)return AIR
    if(warehouse&&x<divider){
      if(sy>2)return AIR
      if(f!==0||x<2||x>=divider-1||z<2||z>=passageZ-2||z>=plan.westDoorZ-1)return AIR
      if(x>=entry-1&&x<=entry+doorW)return AIR
      if((x-2)%4<=1&&z%4!==1)
        return sy===2&&(x+z)%3===0?'minecraft:oak_planks':'minecraft:stripped_spruce_wood[axis=y]'
      return AIR
    }
    const room=furnishings[f]
    if(room)return room.at(x,z,sy)
    if(sy>2)return AIR
    const colors=classicColors[f]
    // Reserve the new through aisle and the corridor from the stair landing.
    // Never put the shop counter or a bookcase across a moved doorway.
    if(layout.split&&(x===layout.doorX||z>=layout.frontZ&&z<sz-1))return AIR
    if(shop&&f===0){
      if(gap(x,entry-1,entry+doorW+1))return AIR
      if(z>=2&&z<sz-1&&x%4===2&&x>=2&&x<sx-1)return 'minecraft:bookshelf'
      if(z===sz+1&&x>1&&x<sx-2&&sy===1)
        return x===2?'minecraft:crafting_table':colors?.desk??'minecraft:polished_diorite'
      return AIR
    }
    // Keep both door approaches, the landings and the north/south aisle open.
    if(x===aisleX||x===northDoor||z>=d-3||z>=sz+4||z===passageZ||z===passageZ+1)
      return AIR
    if(x===divider+1&&sz>=6&&z>=sz&&z<sz+3&&officeWidth>=8)return 'minecraft:bookshelf'
    if(x<=divider+1||x>=w-2||z>=sz-3||z<1)return AIR
    if(x===sx||x===sx+1)return AIR
    if(z%4===1&&sy===1)return x%4===1?'minecraft:crafting_table':colors?.desk??'minecraft:oak_planks'
    if(z%4===2&&x%3===1&&sy===1)return colors?.south??chair
    if(!warehouse&&x===2&&sy===1&&z%4===3)return 'minecraft:bookshelf'
    return AIR
  }

  function interior(x:number,z:number,y:number,f:number,sy:number,key:number):string {
    if(warehouse&&x<divider&&f>0)return AIR
    if(!g&&sx<=x&&x<sx+2&&z>=sz&&z<sz+5&&b.floors>1){
      const step=sz+5-z
      // The uppermost step occupies the same Y as the upstairs landing floor.
      if(y>=step&&(y-step)%FLOOR_HEIGHT===0&&y-step<(b.floors-1)*FLOOR_HEIGHT)return stair
      return AIR
    }
    if(sy===0)return ceiling(x,y,z)
    if(warehouse&&x===divider){
      if(f===0&&z>=passageZ&&z<passageZ+2&&sy<=2)return AIR
      if(f>0&&z>=sz&&z<sz+5&&sy>=2&&sy<=3)return glass
      return wall
    }
    if(!g&&f>0&&sy===1){
      if(z>=sz&&z<sz+5&&(x===sx-1||x===sx+2))return glass
      if(f===yFloor&&z===sz+5&&(x===sx||x===sx+1))return glass
    }
    const layout=layouts[f]
    if(layout.split&&x>divider){
      const office=layout.kind==='office'
      if(z===layout.frontZ||office&&z===layout.backZ&&x<=layout.sideX){
        if(!g&&x===layout.doorX&&sy<=2)return door[0][sy-1]
        return partitions[f]
      }
      if(office&&x===layout.sideX&&z>layout.backZ){
        if(!g&&z===layout.doorZ&&sy<=2)return door[1][sy-1]
        return partitions[f]
      }
    }
    return furniture(x,z,sy,f,layout,key)
  }
  function column(x:number,z:number,xx:number,zz:number){
    const wx=origin.x+xx,wz=origin.z+zz
    const key=g?zz*g.width+xx:0,step=access?.flights.get(key)
    const edge=x===0||z===0||x===w-1||z===d-1
    const low=yMin<0?Math.max(yMin,(footing(b,x,z)??b.y)-b.y):yMin
    const basement=b.entranceDesign?.base.kind==='basement'&&x===1
    for(let y=low;y<=yMax;y++){
      const f=Math.floor(y/FLOOR_HEIGHT),sy=y%FLOOR_HEIGHT
      const slot=access&&sy>0&&sy<=2?access.cells.get(f*access.stride+key):undefined
      let material:string
      if(y<0)material=baseBlock(b,x,b.y+y,z)
      else if(basement&&y===0&&z===d-3)
        material=oriented('minecraft:oak_trapdoor[facing=east,half=top,open=false,powered=false,waterlogged=false]')
      else if(basement&&y>0&&y<=2&&(z===d-3||z===d-2))material=AIR
      else if(y===0)material=z===d-1?
        thresholds?.find(e=>x>=e.x&&x<e.x+e.width)?.porch?.thresholdMaterial??flooring[0]:flooring[0]
      else if(y>=high)material=facade?.at(x,y,z)??rooftop(x,y,z)
      else if(access&&y<=6&&access.portals.has(key))material=AIR
      else if(step!==undefined&&step>=1&&step<=5){
        material=y>=step&&(y-step)%FLOOR_HEIGHT===0&&y-step<high-FLOOR_HEIGHT?stair:AIR
      }
      else if(slot!==undefined)material=slot<0?AIR:door[slot>>1][(slot%2)*2+sy-1]
      else if(step!==undefined)material=sy?AIR:ceiling(x,y,z)
      else if(!edge)material=interior(x,z,y,f,sy,key)
      else if(g&&entryCell(x,z,y))material=sy?wall:accent
      else if(warehouse&&z===d-1&&inEntry(x)&&y<=6)material=AIR
      else {
        const cladding=facade&&!entryCell(x,z,y)?facade.at(x,y,z):undefined
        material=cladding??(!sy?ceiling(x,y,z):shell(x,y,z,f,sy))
      }
      if(access&&sy===4&&key===access.lamps[f]&&material===AIR)material=light
      emit(wx,origin.y+y,wz,material)
    }
  }
  if(g){
    // One inverse sample per destination column. Exterior AABB corners must
    // not emit even AIR, since they may belong to neighbouring buildings.
    for(let zz=az;zz<=bz;zz++)for(let xx=ax;xx<=bx;xx++){
      const [x,z]=g.toLocal(xx,zz)
      if(x>=0&&x<w&&z>=0&&z<d)column(x,z,xx,zz)
    }
  }else{
    for(let z=zMin;z<=zMax;z++)for(let x=xMin;x<=xMax;x++)
      column(x,z,...transformXZ(x,z,w,d,turns,false))
  }
}
