import type {TerrainGrid,TerrainSink} from './types'
import type {NatureTool,NatureReport} from './tool-types'
import {validateNatureTool} from './tool-schema'
import {applyBrush} from './brushes'
import {applyWater} from './water'
import {applyShore} from './shore'
import {applyPlants} from './plants'
import {paintBiomes} from './biomes'

export type * from './tool-types'
export {validateNatureTool}

export function applyNatureTool(grid:TerrainGrid,sink:TerrainSink,raw:NatureTool):NatureReport{
 sink.check()
 const spec=validateNatureTool(raw,grid.catalog)
 let result:NatureReport
 switch(spec.kind){
  case 'brush':result=applyBrush(grid,sink,spec);break
  case 'river':case 'lake':case 'coast':result=applyWater(grid,sink,spec);break
  case 'shore':result=applyShore(grid,sink,spec);break
  case 'plants':result=applyPlants(grid,sink,spec);break
  case 'biome':result=paintBiomes(grid,sink,spec);break
 }
 sink.check()
 return result
}
