/** Data-only contract shared by the editor, worker and MCP. No embedded
 * functions or paths are ever accepted from a project or recipe. */
export type MaterialMix=Array<{state:string,weight:number}>
export type MaterialChoice=MaterialMix|{ref:string}
export type LayerRole='cover'|'surface'|'soil'|'rock'|'deep'|'bed'|'water'|'bank'
export type Thickness=number|[number,number]|{toY:number}|'base'
export type Interval=[number,number]
export type ExtensionParams=Record<string,number|string|boolean>
export type ExtensionRef={id:string,version:number,params:ExtensionParams}
export interface Conditions {
 elevation?:Interval
 /** In degrees, north is 0, increasing clockwise.  [330,30] crosses north. */
 aspect?:Interval
 slope?:Interval
 depth?:Interval
 distance?:Interval
 biome?:string[]
 original?:string[]
 zone?:number[]
 weight?:Interval
 noise?:{scale:number,range:Interval}
 extensions?:ExtensionRef[]
}
export interface LayerRule {
 id:string
 priority:number
 when:Conditions
 material:MaterialChoice
 enabled?:boolean
 /** Fade immediately outside a matching interval. The blend value in
  * [0,1] also controls patchiness within the matching range. */
 transition?:number
 blend?:number
}
export interface RecipeLayer {
 id:string
 role:LayerRole
 material:MaterialChoice
 thickness:Thickness
 when?:Conditions
 rules?:LayerRule[]
 enabled?:boolean
}
export interface Recipe {
 format:'mc-terrain-recipe-1'
 id:string
 name:string
 revision:number
 seed:number
 /** Canonical namespaced block IDs, recalculated when the recipe is edited. */
 dependencies?:string[]
 groups?:Record<string,MaterialChoice>
 layers:RecipeLayer[]
 /** No fallback means leave an uncovered stratum untouched. */
 fallback?:MaterialChoice
}
export interface RulePoint {
 x:number
 z:number
 elevation:number
 slope:number
 aspect:number
 depth:number
 distance:number
 original?:string
 biome?:string
 zone?:number
 weight?:number
}
export interface ExtractOptions {
 id?:string
 name?:string
 seed?:number
 depth?:number
 /** Cut points (ascending). The final bins are closed at their upper end. */
 bins?:Partial<Record<'elevation'|'slope'|'depth'|'distance',number[]>>
 byBiome?:boolean
 includeArtificial?:boolean
 includeWater?:boolean
 extendLast?:boolean
}
