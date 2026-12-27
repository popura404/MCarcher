import type {Bounds,Point} from '../model'
import type {Heightfield} from '../heightfield'
import type {ExtensionRef,Recipe} from './recipe-types'

export interface Mask {
 width:number
 depth:number
 heights:Uint16Array
 sampling?:'nearest'|'linear'
 unknown?:number
}
type Masks={zone?:Mask,wet?:Mask,preserve?:Mask,weight?:Mask}
export type SnapshotSource={
 kind:'snapshot'|'surface'
 bounds:Bounds
 /** Translation from source to destination, in integer blocks. */
 offset?:Point
 depth?:number
 keepWater?:boolean
 keepVegetation?:boolean
 excludeArtificial?:boolean
 lossless?:boolean
 copyBiomes?:boolean
}
export type HeightSource=Masks&{
 kind:'heightmap'
 field:Heightfield
 crop?:{x:number,z:number,width:number,depth:number}
 baseY:number
 relative?:boolean
 recipe?:Recipe
 waterY?:number
}
export type StrataSource=Masks&{
 kind:'strata'
 recipe:Recipe
 baseY:number
 /** Repaint just these roles, e.g. ['rock']. */
 roles?:Recipe['layers'][number]['role'][]
}
export type SourceSpec=SnapshotSource|HeightSource|StrataSource|({kind:'extension'}&ExtensionRef)
export interface SourceReport {
 columns:number
 copied:number
 unknown:number
 protected:number
 unmatched:number
 artificial:number
 vegetation:number
 biomes:number
 /** Count of omitted cells by reason. */
 losses:Record<string,number>
 /** First world coordinate supplied for each reason. */
 first:Record<string,Point>
 coverage:Record<string,number>
}
