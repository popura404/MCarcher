import type { Bounds,Building,Emit,DetailBox } from './model.ts'
import { AIR, limitInt, makeBuilding, point, quarter, FLOOR_HEIGHT } from './model.ts'
import { interiorPalette, makeInterior } from './interiors.ts'
import { makeFacade } from './facades.ts'
import { inverseXZ, transformState, transformXZ } from './states.ts'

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

/** Architecture decisions use the complete building's coordinates even when
 * rendering a single section or floor. All dimensions are in blocks. */
export function buildingPlan(input:Building):BuildingPlan {
  const b=makeBuilding(input.id,input.x,input.y,input.z,input)
  const {width:w,depth:d,floors}=b
  const warehouse=b.style==='warehouse'
  const partitionX=warehouse?Math.min(w-7,Math.round(w*.65)):0
  const stairX=w-4,stairZ=Math.floor((d-5)/2)
  const doorWidth=warehouse?Math.min(5,partitionX-1):b.style==='shop'?2:1
  const doorArea=partitionX||w-1
  const doorX=limitInt(Math.round((doorArea-doorWidth+1)/2)+b.doorOffset,1,doorArea-doorWidth)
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

export function generateBuilding(input:Building,emit:Emit,bounds:Bounds):void {
  const b=makeBuilding(input.id,input.x,input.y,input.z,input)
  const origin=point(b),turns=quarter(b.rotation)
  const [x1,z1]=inverseXZ(bounds.minX-origin.x,bounds.minZ-origin.z,b.width,b.depth,turns,false)
  const [x2,z2]=inverseXZ(bounds.maxX-origin.x,bounds.maxZ-origin.z,b.width,b.depth,turns,false)
  const xMin=Math.min(x1,x2),xMax=Math.max(x1,x2),zMin=Math.min(z1,z2),zMax=Math.max(z1,z2)
  const yMin=bounds.minY-origin.y,yMax=bounds.maxY-origin.y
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
  const details:(DetailBox[]|undefined)[]=[]
  const facade=b.facade&&b.facade!=='classic'||b.crown&&b.crown!=='classic'||
     b.floorPlans&&Object.values(b.floorPlans).some(p=>p.facade&&p.facade!=='classic')?makeFacade(b,plan):undefined
  for(let f=Math.max(0,Math.floor(yMin/FLOOR_HEIGHT));f<=Math.min(yFloor,Math.floor(yMax/FLOOR_HEIGHT));f++){
    const settings=b.floorPlans?.[f]
    const use=settings?.use??b.use??'auto',finish=settings?.finish??b.finish??'auto'
    layouts[f]=resolveFloor(b,plan,f)
    // Skip all boxes outside the requested worker clip before transforming states.
    const boxes=settings?.details
    if(boxes?.length){
      const visible:DetailBox[]=[]
      for(let i=boxes.length-1;i>=0;i--){
        const [x,y,z,X,Y,Z,state]=boxes[i]
        if(x>xMax||X<xMin||z>zMax||Z<zMin||y+f*FLOOR_HEIGHT>yMax||Y+f*FLOOR_HEIGHT<yMin)continue
        visible.push([x,y,z,X,Y,Z,oriented(state)])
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

  function furniture(x:number,z:number,sy:number,f:number,layout:FloorLayout):string {
    // Internal walls, doors, stairs and their railings have already taken
    // priority. Explicit objects may replace auto furniture, even if turned off.
    const boxes=details[f]
    if(boxes&&x>divider)for(const a of boxes){
      if(x>=a[0]&&x<=a[3]&&sy>=a[1]&&sy<=a[4]&&z>=a[2]&&z<=a[5])return a[6]
    }
    if(!layout.furnished)return AIR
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

  function interior(x:number,z:number,y:number,f:number,sy:number):string {
    if(warehouse&&x<divider&&f>0)return AIR
    if(sx<=x&&x<sx+2&&z>=sz&&z<sz+5&&b.floors>1){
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
    if(f>0&&sy===1){
      if(z>=sz&&z<sz+5&&(x===sx-1||x===sx+2))return glass
      if(f===yFloor&&z===sz+5&&(x===sx||x===sx+1))return glass
    }
    const layout=layouts[f]
    if(layout.split&&x>divider){
      const office=layout.kind==='office'
      if(z===layout.frontZ||office&&z===layout.backZ&&x<=layout.sideX){
        if(x===layout.doorX&&sy<=2)return door[0][sy-1]
        return partitions[f]
      }
      if(office&&x===layout.sideX&&z>layout.backZ){
        if(z===layout.doorZ&&sy<=2)return door[1][sy-1]
        return partitions[f]
      }
    }
    return furniture(x,z,sy,f,layout)
  }
  for(let z=zMin;z<=zMax;z++)for(let x=xMin;x<=xMax;x++){
    const [xx,zz]=transformXZ(x,z,w,d,turns,false),wx=origin.x+xx,wz=origin.z+zz
    const edge=x===0||z===0||x===w-1||z===d-1
    for(let y=yMin;y<=yMax;y++){
      const f=Math.floor(y/FLOOR_HEIGHT),sy=y%FLOOR_HEIGHT
      let material:string
      if(y===0)material=flooring[0]
      else if(y>=high)material=facade?.at(x,y,z)??rooftop(x,y,z)
      else if(!edge)material=interior(x,z,y,f,sy)
      else if(warehouse&&z===d-1&&inEntry(x)&&y<=6)material=AIR
      else {
        const cladding=facade&&!entryCell(x,z,y)?facade.at(x,y,z):undefined
        material=cladding??(!sy?ceiling(x,y,z):shell(x,y,z,f,sy))
      }
      emit(wx,origin.y+y,wz,material)
    }
  }
}
