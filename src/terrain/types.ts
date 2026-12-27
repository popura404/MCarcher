import type {Bounds,CatalogData,Point} from '../model'
import type {LayerRole} from './recipe-types'

/** Heights refer to occupied block positions, never the player's feet.
 * null = no such surface. Unknown columns must also supply a reason. */
export interface GroundColumn {
 top:number|null
 ground:number|null
 water:number|null
 depth:number
 cover?:string
 artificial?:boolean
 vegetation?:boolean
 unknown?:string
}

/** All lookups take global block coordinates, including biome(). Undefined
 * is unknown, not air. Algorithms can inspect neighbours outside area. */
export interface TerrainGrid {
 area:Bounds
 minY:number
 maxY:number
 catalog?:CatalogData
 block(x:number,y:number,z:number):string|undefined
 biome(x:number,y:number,z:number):string|undefined
 entity(x:number,y:number,z:number):string|undefined
 rule?(x:number,y:number,z:number):string|undefined
 role?(x:number,y:number,z:number):LayerRole|undefined
 blockedBox?(bounds:Bounds):string|undefined
 column(x:number,z:number):GroundColumn
 blocked(x:number,y:number,z:number):string|undefined
}

/** Changes are staged independently of the snapshot used for reading.
 * Both endpoints of fill are inclusive. An issue is fatal by default. */
export interface TerrainSink {
 set(x:number,y:number,z:number,state:string,rule?:string):void
 fill(x:number,z:number,lo:number,hi:number,state:string,rule?:string):void
 setBiome(x:number,y:number,z:number,id:string):void
 issue(reason:string,point:Point,fatal?:boolean):void
 skip(reason:string,point:Point):void
 check():void
}

export type TerrainProblem={reason:string,point:Point,fatal:boolean,count:number}
export interface NatureStats {
 changed:number
 columns:number
 biomes:number
 filled:number
 cut:number
 replaced:number
 skipped:number
 chunks:number
 batches:{chunks:number,writes:number,estimated:number}[]
 problems:TerrainProblem[]
 rules:Record<string,number>
 materials:Record<string,number>
}

/** Packed immutable tile. The first 257 entries index the 256 columns.
 * Nonempty columns have three cached surface Ys followed by inclusive
 * quadruples [low,high,palette,rule]. Gaps mean pass-through. */
export interface NatureChunk {
 cx:number
 cz:number
 palette:string[]
 rules:string[]
 columns:Int32Array
 /** Run-length pairs [length, palette index] in the same order as the
  * actual writes, without recording any gaps or untouched columns. */
 originals?:Int32Array
 /** One previous biome palette index per edited quart. */
 originalBiomes?:Int32Array
 biomePalette:string[]
 /** Local quart column (0..15), absolute quart Y, biome palette index. */
 biomes:Int32Array
}
export interface NatureLayer {
 version:1
 operation:string
 seed:number
 revision:number
 area:Bounds
 /** Data-only input, no paths or arbitrary code. */
 parameters:Record<string,unknown>
 chunks:NatureChunk[]
}
