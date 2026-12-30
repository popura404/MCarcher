import type {GradedCell,RoadNetwork} from './road-types.ts'
import {readSidewalkProfile,sidewalkAllowance,validateSidewalk,validateSidewalkDetail,type SidewalkDetail,type SidewalkProfile} from './sidewalk.ts'
import {buildingGeometry,normalizeBuildingRotation} from './building-geometry.ts'
import {entranceDesign,porchParts,validateEntrance,type EntranceDesign} from './entrance.ts'
import {foundationBottom} from './foundation.ts'
/** Integer world block coordinates. All range endpoints are inclusive. */
export interface Point { x:number; y:number; z:number }
export interface Bounds { minX:number; minY:number; minZ:number; maxX:number; maxY:number; maxZ:number }
export type Clip = Partial<Bounds>
/** source is optional. The desktop compiler uses it to track which design
 * owns the last write at a position, without duplicating geometry rules. */
export type RoadSurface = Point & {roadId:string,kind:'lane'|'sidewalk'|'lamp_base',cell?:GradedCell,drain?:true}
export type Emit = ((x:number, y:number, z:number, state:string) => void) & {
  source?:(id:string)=>void
  /** Merged road tops only. Subsequent design layers can still cover these. */
  roadSurface?:(surface:RoadSurface)=>void
}
export type ReadBlock = (x:number, y:number, z:number) => string | undefined
interface Common { id:string; name:string }
export interface Road extends Common {
  kind:'road'
  /** Legacy roads omit this property and retain their original rasterizer. */
  network?:RoadNetwork
  /** Y is the top road block, directly below the player's feet. */
  points:Point[]
  width:number
  /** Width of each sidewalk. */
  sidewalk:number
  /** Ordinary roads only. Omitted for the original single-material edge. */
  sidewalkProfile?:SidewalkProfile
  sidewalkDetail?:SidewalkDetail
  markings:boolean
  lamps:boolean
  material:string
  sidewalkMaterial:string
  markingMaterial:string
  clearance?:number
  foundation?:number
  lampSpacing?:number
  lampMaterial?:string
  poleMaterial?:string
  plinthMaterial?:string
}
export type BuildingStyle = 'warehouse'|'residential'|'shop'
/** The absence of architecture options leaves older projects byte-for-byte equivalent. */
export const FACADES=['classic','frame','ribbon','masonry','loggia'] as const
export const CROWNS=['classic','parapet','plant','garden'] as const
export const FLOOR_USES=['auto','lobby','retail','office','meeting','apartment','cafe','library'] as const
export const FINISHES=['auto','warm','cool','industrial'] as const
export type Facade=typeof FACADES[number]
export type Crown=typeof CROWNS[number]
export type FloorUse=typeof FLOOR_USES[number]
export type Finish=typeof FINISHES[number]
/** Inclusive [x1,y1,z1,x2,y2,z2,state] in the original storey, 1-4 above its slab. */
export type DetailBox=[number,number,number,number,number,number,string]
export interface FloorPlan {
  /** Authored furniture stays attached to this level. Last box wins. */
  details?:DetailBox[]
  /** Inherit each absent field individually, including after a building-wide edit. */
  facade?:Facade
  use?:FloorUse
  finish?:Finish
  /** Interior surface materials. Do not recolor exterior walls, stairs or lights. */
  floor?:string
  partition?:string
  /** Explicit per-storey choices override the building defaults. */
  split?:boolean
  furnished?:boolean
  /** Move room walls perpendicular to their length in the local X/Z plan. */
  partitionOffset?:number
  /** Move internal doors along those walls. Does not move exterior doors. */
  doorOffset?:number
}
export interface Building extends Common, Point {
  kind:'building'
  style:BuildingStyle
  /** Original footprint. x,z anchor the rotated bounding box. */
  width:number
  depth:number
  floors:number
  rotation:number
  wall:string
  roof:string
  floor:string
  glass:string
  facade?:Facade
  bay?:number
  trim?:string
  crown?:Crown
  use?:FloorUse
  finish?:Finish
  /** A style change may recolor automatic furniture without selecting a
   * different layout. Absent on older and manually configured buildings. */
  autoLayout?:'classic'|'program'
  partition?:string
  /** Signed offset of the main door from its default local x-coordinate. */
  doorOffset:number
  /** y remains the floor block, independent of the exposed plinth. */
  entranceDesign?:EntranceDesign
  /** Surveyed grade minus entrance datum in local Z-major order. Omitted on level ground. */
  foundationTerrain?:number[]
  furnished:boolean
  split:boolean
  /** Sparse, zero-based overrides. Storey zero is the ground floor. */
  floorPlans?:Record<number,FloorPlan>
}
export interface Template {
  name:string
  width:number
  depth:number
  height:number
  palette:string[]
  /** Sparse ordered pairs [linearIndex,paletteIndex,...]. X fastest, then Z, then Y. */
  blocks:number[]
  warnings:string[]
  /** Original offset, for reference. Insertion anchors at min corner. */
  offset?:Point
  dataVersion?:number
}
export interface Prefab extends Common, Point {
  kind:'prefab'
  rotation:number
  mirror:boolean
  includeAir:boolean
  template:Template
}
export type SceneObject = Road | Building | Prefab
export const AIR = 'minecraft:air'
export const FLOOR_HEIGHT = 5
export const TEMPLATE_LIMIT = 4_194_304
export const BUILD_LIMIT = 512
export const MAX_FLOORS = 48

export function limitInt(n:number|undefined, lo:number, hi:number, fallback=lo):number {
  return Number.isFinite(n) ? Math.max(lo, Math.min(hi, Math.round(n!))) : fallback
}
export function quarter(rotation:number):number {
  return ((Math.round((rotation || 0) / 90) % 4) + 4) % 4
}
export function point(p:Point):Point {
  if (![p.x,p.y,p.z].every(Number.isFinite)) throw new Error('坐标必须是有限数值')
  if (![p.x,p.y,p.z].every(v=>Math.abs(v)<=30_000_000)) throw new Error('坐标超出世界范围')
  return { x:Math.round(p.x), y:Math.round(p.y), z:Math.round(p.z) }
}
export function makeRoad(id:string, points:readonly Point[], options:Partial<Road>={}):Road {
  const profile=options.sidewalkProfile===undefined?undefined:readSidewalkProfile(options.sidewalkProfile)
  const sidewalk=options.sidewalk===undefined?profile?.width??2:options.sidewalk
  validateSidewalk(options.sidewalkProfile,sidewalk,options.network)
  const road:Road={
    name:'道路',markings:true, lamps:false, material:'minecraft:black_concrete',
    sidewalkMaterial:profile?.material??'minecraft:smooth_stone', markingMaterial:'minecraft:yellow_concrete',
    ...options, kind:'road', id, points:points.map(point),
    width:limitInt(options.width,1,255,7), sidewalk
  }
  validateSidewalkDetail(road)
  return road
}
const MATERIALS:Record<BuildingStyle,Pick<Building,'wall'|'floor'|'roof'|'glass'>> = {
  warehouse:{wall:'minecraft:light_gray_concrete',floor:'minecraft:smooth_stone',roof:'minecraft:blue_concrete',glass:'minecraft:light_blue_stained_glass'},
  residential:{wall:'minecraft:white_concrete',floor:'minecraft:oak_planks',roof:'minecraft:bricks',glass:'minecraft:glass'},
  shop:{wall:'minecraft:smooth_sandstone',floor:'minecraft:polished_andesite',roof:'minecraft:orange_terracotta',glass:'minecraft:glass'}
}
export function makeBuilding(id:string,x:number,y:number,z:number,
 options:Omit<Partial<Building>,'entranceDesign'>&{entranceDesign?:unknown}={}):Building {
  const style=options.style==='shop'||options.style==='residential'?options.style:'warehouse'
  const [width,depth,floors,name]=style==='warehouse'?[31,21,2,'仓库'] as const:
    style==='residential'?[17,17,3,'住宅'] as const:[19,15,2,'商铺'] as const
  const {entranceDesign:raw,...settings}=options
  const b:Building={
    name,...MATERIALS[style],furnished:true,split:true,...settings,style,kind:'building',id,...point({x,y,z}),
    width:limitInt(options.width,11,BUILD_LIMIT,width),depth:limitInt(options.depth,11,BUILD_LIMIT,depth),
    floors:limitInt(options.floors,1,MAX_FLOORS,floors),
    doorOffset:limitInt(options.doorOffset,-BUILD_LIMIT,BUILD_LIMIT,0), rotation:normalizeBuildingRotation(options.rotation??0)
  }
  if(raw!==undefined){
    const design=entranceDesign(raw)
    if(design){b.entranceDesign=design;validateEntrance(b)}
  }
  return b
}
export function makePrefab(id:string,x:number,y:number,z:number,template:Template,options:Partial<Prefab>={}):Prefab {
  return {
    name:template.name,mirror:false,includeAir:false,
    ...options,kind:'prefab',id,...point({x,y,z}),template,rotation:quarter(options.rotation??0)*90
  }
}
export function roadRadius(r:Road):number {
  if(r.network){
    const width=r.width+2*r.sidewalk
    const bulb=r.network.ports.some(p=>p.end==='circle'||p.end==='tee')
    // The spatial index uses this radius for individual sampled edges.
    // Structure margins are symmetric even when an even-width section
    // itself is offset half a block to the positive side.
    if(r.network.works?.length)return (bulb?width:Math.floor(width/2))+3.5
    return bulb?width+.5:width/2
  }
  const width=limitInt(r.sidewalk,0,64,2)
  return limitInt(r.width,1,255,7)/2+Math.max(r.lamps?1:0,width+sidewalkAllowance(r.sidewalkDetail,width))
}

interface RoadRun {
  minX:number; minZ:number; maxX:number; maxZ:number
  start:number; end:number; arc:number
}
interface RoadPath {
  points:Point[]
  bounds:Bounds
  runs:RoadRun[]
  vertical:boolean
  length:number
}
const paths=new WeakMap<Point[],RoadPath>()

/** Keep range checks cheap during repeated 16x16 worker requests. The 32-edge
 * runs include cumulative distances so dashes and lamp positions never restart
 * at the viewport boundary. Detect in-place control point changes as well. */
export function roadPath(points:Point[]):RoadPath {
  const cache=paths.get(points)
  if(cache&&cache.points.length===points.length){
    let i=0
    for(;i<points.length;i++){
      const p=points[i],q=cache.points[i]
      if(p.x!==q.x||p.y!==q.y||p.z!==q.z)break
    }
    if(i===points.length)return cache
  }
  const normalized:Point[]=[],runs:RoadRun[]=[]
  let minX=Infinity,minY=Infinity,minZ=Infinity,maxX=-Infinity,maxY=-Infinity,maxZ=-Infinity
  let length=0,vertical=false
  for(let i=0;i<points.length;i++){
    const a=point(points[i])
    normalized.push(a)
    minX=Math.min(minX,a.x);maxX=Math.max(maxX,a.x)
    minY=Math.min(minY,a.y);maxY=Math.max(maxY,a.y)
    minZ=Math.min(minZ,a.z);maxZ=Math.max(maxZ,a.z)
    if(!i)continue
    const p=normalized[i-1]
    if((i-1)%32===0)runs.push({start:i,end:i,arc:length,minX:p.x,maxX:p.x,minZ:p.z,maxZ:p.z})
    const run=runs[runs.length-1]
    run.end=i
    run.minX=Math.min(run.minX,a.x);run.maxX=Math.max(run.maxX,a.x)
    run.minZ=Math.min(run.minZ,a.z);run.maxZ=Math.max(run.maxZ,a.z)
    if(a.x===p.x&&a.z===p.z&&a.y!==p.y)vertical=true
    length+=Math.hypot(a.x-p.x,a.z-p.z)
  }
  const data={points:normalized,bounds:{minX,minY,minZ,maxX,maxY,maxZ},runs,length,vertical}
  paths.set(points,data)
  return data
}

/** The front projection must never move the body's minimum corner. */
export function buildingRegions(b:Building,includeLanding=false){
  const {width,depth}=buildingGeometry(b)
  const body={minX:b.x,maxX:b.x+width-1,minZ:b.z,maxZ:b.z+depth-1,minY:foundationBottom(b),maxY:b.y+b.floors*FLOOR_HEIGHT+2}
  return [body,...porchParts(b).filter(r=>includeLanding||r.kind!=='landing')]
}

export function objectBounds(obj:SceneObject):Bounds {
  if (obj.kind==='road') {
    if (!obj.points.length) return {minX:0,minY:0,minZ:0,maxX:-1,maxY:-1,maxZ:-1}
    const {minX,minY,minZ,maxX,maxY,maxZ}=roadPath(obj.points).bounds
    if(obj.network){
      const width=obj.width+2*obj.sidewalk,radius=width/2,neg=Math.ceil(radius)-1,pos=Math.floor(radius)
      let clear=limitInt(obj.clearance,0,64)
      for(const span of obj.network.spans)if(span.clearance!==undefined)clear=Math.max(clear,span.clearance)
      const b={minX:minX-neg,maxX:maxX+pos,minZ:minZ-neg,maxZ:maxZ+pos,
        minY:minY-limitInt(obj.foundation,0,64),maxY:maxY+Math.max(obj.lamps?5:0,clear)}
      for(const q of obj.network.ports)if(q.end==='circle'||q.end==='tee'){
        b.minX=Math.min(b.minX,q.x-width);b.maxX=Math.max(b.maxX,q.x+width)
        b.minZ=Math.min(b.minZ,q.z-width);b.maxZ=Math.max(b.maxZ,q.z+width)
      }
      for(const w of obj.network.works??[]){
        b.minX=Math.min(b.minX,w.x);b.maxX=Math.max(b.maxX,w.x)
        b.minZ=Math.min(b.minZ,w.z);b.maxZ=Math.max(b.maxZ,w.z)
        b.minY=Math.min(b.minY,w.lo);b.maxY=Math.max(b.maxY,w.hi)
      }
      return b
    }
    // Integer-width even roads are offset half a block in the positive
    // direction. Their negative margin is one cell smaller.
    const radius=roadRadius(obj),neg=Math.ceil(radius)-1,pos=Math.floor(radius)
    return {minX:minX-neg,maxX:maxX+pos,minZ:minZ-neg,maxZ:maxZ+pos,
      minY:minY-limitInt(obj.foundation,0,64), maxY:maxY+Math.max(obj.lamps?5:0,limitInt(obj.clearance,0,64))}
  }
  const prefab=obj.kind==='prefab'
  const w=prefab?obj.template.width:limitInt(obj.width,11,BUILD_LIMIT,31)
  const d=prefab?obj.template.depth:limitInt(obj.depth,11,BUILD_LIMIT,21)
  const h=prefab?obj.template.height:limitInt(obj.floors,1,MAX_FLOORS,2)*FLOOR_HEIGHT+3
  const swapped=quarter(obj.rotation)%2===1
  const {x,y,z}=point(obj)
  if(!prefab&&obj.rotation%90!==0){
    const {width,depth}=buildingGeometry({width:w,depth:d,rotation:obj.rotation})
    return {minX:x,minY:y,minZ:z,maxX:x+width-1,maxY:y+h-1,maxZ:z+depth-1}
  }
  const box={minX:x,minY:y,minZ:z,maxX:x+(swapped?d:w)-1,maxY:y+h-1,maxZ:z+(swapped?w:d)-1}
  if(!prefab&&obj.entranceDesign){
    box.minY=foundationBottom(obj)
    for(const a of porchParts(obj))if(a.kind!=='landing'){
      box.minX=Math.min(box.minX,a.minX);box.maxX=Math.max(box.maxX,a.maxX)
      box.minZ=Math.min(box.minZ,a.minZ);box.maxZ=Math.max(box.maxZ,a.maxZ)
    }
  }
  return box
}

export function clipBounds(b:Bounds,c?:Clip):Bounds {
  if (!c) return b
  return {
    minX:Math.max(b.minX,Math.ceil(c.minX??-Infinity)),maxX:Math.min(b.maxX,Math.floor(c.maxX??Infinity)),
    minY:Math.max(b.minY,Math.ceil(c.minY??-Infinity)),maxY:Math.min(b.maxY,Math.floor(c.maxY??Infinity)),
    minZ:Math.max(b.minZ,Math.ceil(c.minZ??-Infinity)),maxZ:Math.min(b.maxZ,Math.floor(c.maxZ??Infinity)),
  }
}
export const nonempty=(b:Bounds):boolean=>b.minX<=b.maxX&&b.minY<=b.maxY&&b.minZ<=b.maxZ
export const inBounds=(b:Bounds,x:number,y:number,z:number):boolean=>
  x>=b.minX&&x<=b.maxX&&y>=b.minY&&y<=b.maxY&&z>=b.minZ&&z<=b.maxZ
