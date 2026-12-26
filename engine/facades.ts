import {AIR,FLOOR_HEIGHT,limitInt,type Building,type Facade,type FloorUse} from './model.ts'
import type {BuildingPlan} from './buildings.ts'
import {transformState} from './states.ts'

type Shell={at:(x:number,y:number,z:number)=>string|undefined}
const classic:Shell={at:()=>undefined}
const light='minecraft:sea_lantern',stone='minecraft:polished_deepslate',brick='minecraft:bricks'
const pale='minecraft:smooth_quartz',copper='minecraft:waxed_cut_copper',patina='minecraft:waxed_oxidized_cut_copper'
const moss='minecraft:moss_block',deck='minecraft:spruce_planks'

// Centre whole roof units. The last bay must not be cut in half by the edge
// of an irregular footprint. The returned local coordinate is -1 in a gap.
function row(size:number,length:number,gap:number,margin:number){
  const count=Math.floor((size-2*margin+gap)/(length+gap))
  const start=Math.floor((size-count*length-(count-1)*gap)/2)
  return (p:number)=>{
    const k=p-start
    if(k<0||k>=count*(length+gap)-gap)return -1
    const i=k%(length+gap)
    return i<length?i:-1
  }
}

function storey(b:Building,i:number){
  const local=b.floorPlans&&Object.hasOwn(b.floorPlans,i)?b.floorPlans[i]:undefined
  const style:Facade=local?.facade??b.facade??'classic'
  let use:FloorUse=local?.use??b.use??'auto'
  const freight=use==='auto'&&b.style==='warehouse'&&!i
  if(use==='auto'){
    if(b.style==='residential')use=!i&&b.floors>1?'lobby':'apartment'
    else if(b.style==='shop')use=i?'office':'retail'
    else use='office'
  }
  return {style,use,freight,showcase:use==='retail'||use==='lobby'||use==='cafe'}
}

/** Exterior only. All positions are relative to the unrotated footprint.
 * undefined delegates to the original shell, including doors and loading bays.
 * AIR denotes an intentional opening and is distinct from that delegation. */
export function makeFacade(b:Building,plan:BuildingPlan):Shell{
  const crown=b.crown??'classic'
  if(crown==='classic'&&(b.facade??'classic')==='classic'&&!b.floorPlans)return classic
  const {width:w,depth:d,floors,doorX,doorWidth,partitionX,doorOfficeX,westDoorZ}=plan
  const high=floors*FLOOR_HEIGHT,warehouse=b.style==='warehouse'
  const levels=Array.from({length:floors},(_,i)=>storey(b,i))
  if(crown==='classic'&&levels.every(s=>s.style==='classic'))return classic
  const pitch=limitInt(b.bay,3,9,5)
  const orient=(s:string)=>transformState(s,b.rotation)
  const wall=orient(b.wall),glass=orient(b.glass),roof=orient(b.roof),trim=orient(b.trim??'minecraft:gray_concrete')
  const woodX=orient('minecraft:stripped_spruce_log[axis=x]'),woodZ=orient('minecraft:stripped_spruce_log[axis=z]')
  const basaltX=orient('minecraft:polished_basalt[axis=x]'),basaltZ=orient('minecraft:polished_basalt[axis=z]')
  const unitX=row(w,7,4,2),unitZ=row(d,7,4,2)
  const skylightLength=Math.min(7,d-6)
  const skyX=row(w,5,5,3),skyZ=row(d,skylightLength,5,3)

  function rooftop(x:number,a:number,z:number):string|undefined{
    if(crown==='classic')return undefined
    const u=Math.min(x,w-1-x),v=Math.min(z,d-1-z)
    const edge=u===0||v===0,corner=u===0&&v===0
    const lamp=x%8===3&&z%7===3
    if(edge){
      const post=corner||(u===0?v:u)%pitch===0
      if(a===0)return trim
      if(a===1)return post?wall:crown==='plant'?stone:crown==='garden'?deck:roof
      if(corner)return crown==='garden'?light:trim
      return post&&crown==='parapet'?pale:AIR
    }

    if(crown==='parapet'){
      // Raised glazed monitors, with a continuous sealed ceiling under them.
      const i=skyX(x),j=skyZ(z)
      if(i>=0&&j>=0){
        const end=j===0||j===skylightLength-1
        if(a===2)return i===2?(end?trim:glass):AIR
        if(i===0||i===4||end)return a===0?roof:trim
        return glass
      }
    }else if(crown==='plant'){
      // Each service island has two square extractors, a transverse duct
      // and a bank of blue collector panels. A clear path surrounds it.
      const i=unitX(x),j=unitZ(z)
      if(a>0&&i>=0&&j>=0){
        if(j===3&&i<=4)return a===1?basaltX:AIR
        if(i<3){
          const centre=i===1&&(j===1||j===5)
          if(a===1)return centre?stone:'minecraft:iron_block'
          if(centre)return 'minecraft:polished_basalt[axis=y]'
          return i===1||j===1||j===5?'minecraft:light_gray_concrete':AIR
        }
        if(i>=4&&j>=1&&j<=5){
          if(a===1)return trim
          if(j===1||j===5)return patina
          return i===4?copper:'minecraft:blue_stained_glass'
        }
      }
    }else if(crown==='garden'){
      // Perimeter walk and two uninterrupted central paths divide the beds
      // into four mirrored quadrants, even on the minimum 11 x 11 roof.
      const path=u===1||v===1||Math.abs(2*x-w+1)<=1||Math.abs(2*z-d+1)<=1
      const i=(u-2)%7,j=(v-2)%7
      if(a===0)return lamp?light:path?deck:roof
      if(path||i>=5||j>=5)return AIR
      if(i===0&&j<2)return a===1?woodZ:AIR
      if(a===1)return moss
      if((i+j)%3===1)return 'minecraft:flowering_azalea'
      if(i===0||j===0||i===4||j===4)return 'minecraft:azalea_leaves[distance=7,persistent=true,waterlogged=false]'
      return AIR
    }
    return a===0?(lamp?light:roof):AIR
  }

function at(x:number,y:number,z:number):string|undefined{
    if(x<0||x>=w||z<0||z>=d||y<1||y>high+2)return undefined
    if(y>=high)return rooftop(x,y-high,z)
    const front=z===d-1,across=front||z===0
    if(!across&&x!==0&&x!==w-1)return undefined
    const f=Math.floor(y/FLOOR_HEIGHT),sy=y%FLOOR_HEIGHT
    const {style,use,freight,showcase}=levels[f]
    if(style==='classic')return undefined
    const h=across?x:z
    const corner=across&&(x===0||x===w-1)
    const timber=across?woodX:woodZ

    // A portal can span the floor line at y=5. Keep the opening and the
    // game's paired doors under the existing building generator's control.
    if(warehouse&&front&&x>=doorX-1&&x<=doorX+doorWidth&&y<=7){
      const jamb=x===doorX-1||x===doorX+doorWidth
      if(y<7){
        if(!jamb)return undefined
        return y===1||y===3?'minecraft:yellow_concrete':trim
      }
      return jamb?trim:x===doorX||x===doorX+doorWidth-1?light:roof
    }
    if(y<=4&&(front||warehouse&&x===0)){
      const start=front?(warehouse?doorOfficeX:doorX):westDoorZ
      const count=front?(warehouse?1:doorWidth):2
      if(h>=start-1&&h<=start+count){
        const jamb=h===start-1||h===start+count
        if(y<=2&&!jamb)return undefined
        if(y===3)return jamb?light:style==='masonry'?pale:style==='loggia'?timber:trim
        if(y===4)return jamb?trim:showcase?glass:roof
        return style==='masonry'?'minecraft:cut_sandstone':style==='loggia'?deck:trim
      }
    }

    // Balance bays between real corners instead of leaving a tiny window
    // at the end. The office wing and loading hall have independent grids.
    const split=warehouse&&across
    const span=across?(split?x<partitionX?partitionX:w-1-partitionX:w-1):d-1
    const u=split&&x>=partitionX?x-partitionX:h
    const bays=Math.max(1,Math.min(Math.floor(span/3),Math.round(span/pitch)))
    const bay=Math.min(bays-1,Math.floor(u*bays/span))
    const left=Math.round(bay*span/bays),right=Math.round((bay+1)*span/bays)
    const inset=Math.min(u-left,right-u),post=inset===0
    const centre=Math.abs(2*u-left-right)<=1
    const width=right-left
    // A high sill protects the loading hall while the office wing has
    // standard windows. An explicit storey use overrides this default.
    const privacy=use==='meeting'||freight&&x<partitionX
    const narrow=use==='library'||use==='apartment'
    const base=f===0,top=f===floors-1
    const band=use==='cafe'?timber:use==='retail'?roof:use==='lobby'?pale:wall

    if(style==='frame'){
      // Exposed vertical grid, horizontal spandrels and full-height shopfronts.
      if(post)return corner&&sy===0?roof:trim
      if(sy===0)return across?basaltX:basaltZ
      if(sy===4)return top?roof:band
      if(sy===1&&!showcase)return base?stone:wall
      if(privacy&&sy===2||narrow&&inset===1&&width>=5)return wall
      return glass
    }
    if(style==='ribbon'){
      // Turn the glass continuously around corners. The darker courses run
      // horizontally, with only sparse mullions along long window strips.
      if(sy===0)return trim
      if(sy===4)return top?roof:band
      if(sy===1&&!showcase)return base?stone:band
      if(split&&x===partitionX)return trim
      const strips=Math.max(1,Math.round(span/(2*pitch)))
      const nearest=Math.round(u*strips/span)
      if(!corner&&(narrow?post:u===Math.round(nearest*span/strips)))return trim
      if(privacy&&sy===2)return wall
      if(use==='library'&&inset===1&&sy===2)return wall
      return glass
    }
    if(style==='masonry'){
      // Brick piers and stepped arches: wide lower lights, narrower heads,
      // pale voussoirs and an individual keystone above each aperture.
      if(sy===0)return post?brick:trim
      if(post)return base&&sy===1?stone:brick
      if(sy===4)return centre?pale:brick
      if(sy===3)return centre?glass:inset===Math.floor(width/2)-1?wall:brick
      const arch=Math.abs(2*u-left-right)<=3
      if(sy===1)return showcase&&arch?glass:base?stone:arch?wall:brick
      if(privacy)return centre?trim:brick
      return (use==='library'?centre:arch)?glass:brick
    }
    // Loggias have full-block planters and a one-block eye-level opening
    // below a solid transom. No two-high gap leads out of an upper storey.
    if(sy===0)return trim
    if(post)return corner?pale:wall
    if(sy===4)return top?roof:timber
    if(base){
      if(sy===1&&!showcase)return stone
      if(sy===2&&privacy)return deck
      return sy===3&&!centre?timber:glass
    }
    const sheltered=privacy||use==='library'||(bay+f)%3===0
    if(sy===1)return sheltered?band:centre?moss:deck
    if(sy===3)return centre?glass:timber
    return sheltered?glass:AIR
  }
  return {at}
}
