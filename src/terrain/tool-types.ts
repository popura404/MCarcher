import type {Bounds,Point} from '../model'
import type {MaterialMix,Recipe} from './recipe-types'

/** Control points use block coordinates. In the X/Z plane north is -Z. */
export type XZ=Pick<Point,'x'|'z'>
export type Stroke={path:XZ[],radius:number,shape?:'circle'|'square'}
type Seeded={seed?:number}
type SiteFilter={
 /** Inclusive ranges. Slope is in degrees from the horizontal. */
 elevation?:[number,number]
 slope?:[number,number]
 original?:string[]
}
export type TerrainBrush=Seeded&SiteFilter&Stroke&{
 kind:'brush'
 mode:'raise'|'lower'|'smooth'|'flatten'|'grade'|'noise'|'paint'
 /** Fraction of the requested displacement and hard core radius, 0..1. */
 strength?:number
 hardness?:number
 falloff?:'linear'|'smooth'
 /** Displacement in blocks for raise, lower and noise. */
 amount?:number
 noiseScale?:number
 targetY?:number
 /** Grade uses exactly two path points. If omitted, sample their ground. */
 startY?:number
 endY?:number
 /** Paint from offset (0 = surface) down by thickness blocks. */
 material?:MaterialMix
 thickness?:number
 offset?:number
}

export type RiverPoint=XZ&{
 width:number
 depth:number
 /** Maximum bed depth gained per block inward from the waterline. */
 bankSlope?:number
 /** An explicit fall starts at this control point. */
 level?:number
 drop?:boolean
}
/** Inclusive interval along one side of the selection. X along N/S,
 * Z along W/E. Other low banks are never treated as authorised outlets. */
export type Outlet={edge:'north'|'south'|'east'|'west',min:number,max:number}
export type ShoreSettings={
 width:number
 thickness:number
 material?:MaterialMix
 side?:'both'|'left'|'right'
 bend?:'both'|'inner'|'outer'
 maxSlope?:number
 /** Omit to keep steep rock intact. */
 steep?:MaterialMix
 /** Optional overrides for inside and outside bends. */
 inner?:MaterialMix
 outer?:MaterialMix
 /** Optional wet strip, excludes the deeper bed. */
 shallows?:MaterialMix
 shallowDepth?:number
}
type WaterBody=Seeded&{
 level:number
 outlets?:Outlet[]
 bed?:MaterialMix
 fluid?:string
 /** Optional bed, water and bank layers from a saved recipe snapshot. */
 recipe?:Recipe
 fillWater?:boolean
 shore?:ShoreSettings
 /** Optional, restricted to the surface of wet columns. */
 biome?:string
}
/** A bank is relative to the direction of drawing. Width zero preserves
 * the shore. Without a grade or steps, height zero follows the ground. */
export type RiverBank={
 width:number
 height:number
 material:MaterialMix
 /** Rise per outward block. Explicit steps take precedence, water to land. */
 slope?:number
 steps?:number[]
 cap?:MaterialMix
 wall?:MaterialMix
 base?:MaterialMix
 /** Spacings in blocks. Zero disables that fixture. */
 facilities?:{path:boolean,rail:boolean,lampSpacing:number,treeSpacing:number}
}
export type RiverSegment={
 preset:'natural'|'urban'|'canal'|'flood'|'irrigation'
 width:number
 depth:number
 bankSlope:number
 bed:MaterialMix
 left:RiverBank
 right:RiverBank
 /** Per-column depths, left to right facing downstream. */
 profile?:number[]
 nature?:{meander:number,erosion:number,bars:number}
}
/** With segments, points only specify the route and drops. Each adjacent
 * pair owns an immutable section snapshot. Old point-based rivers keep
 * their own interpolation, recipes and material rules unchanged. */
export type RiverTool=WaterBody&{kind:'river',points:RiverPoint[],segments?:RiverSegment[]}
export type BasinTool=WaterBody&{
 kind:'lake'|'coast'
 /** Last point connects back to the first, no repeated end required. */
 boundary:XZ[]
 origin:XZ
 /** Omit to flood only connected low points of the existing terrain. */
 depth?:number
 bankSlope?:number
}
export type ShoreTool=Seeded&ShoreSettings&{
 kind:'shore'
 /** Directed reference line permits side and bend selection. */
 line?:XZ[]
 recipe?:Recipe
}

export type PlantTool=Seeded&SiteFilter&{
 kind:'plants'
 mode:'tree'|'shrub'|'grass'|'erase'|'reseed'
 density?:number
 spacing?:number
 stroke?:Stroke
 trunk?:string
 leaves?:string
 grass?:MaterialMix
 height?:[number,number]
 crown?:number
}

export type BiomeTool={
 kind:'biome'
 id:string
 mode:'surface'|'band'|'column'
 /** Vertical limits for band. The selection always remains a hard clip. */
 minY?:number
 maxY?:number
 stroke?:Stroke
 /** Treat any partially selected or blocked quart as fatal. */
 required?:boolean
}

export type NatureTool=TerrainBrush|RiverTool|BasinTool|ShoreTool|PlantTool|BiomeTool

/** Bounded detail for the inspector. Exact counts of net writes and volume
 * belong to the shared TerrainSink and stay independent of tool geometry. */
export interface NatureReport {
 samples?:{x:number,z:number,before:number,after:number}[]
 wetColumns?:number
 maxDepth?:number
 shoreline?:number
 planted?:number
 erased?:number
 quartBounds?:Bounds
 quartSkipped?:number
 quartChanged?:number
}
