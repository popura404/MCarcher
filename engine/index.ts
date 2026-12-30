export * from './model.ts'
export {sidewalkProfiles,validateSidewalk,withSidewalkProfile,type SidewalkProfile} from './sidewalk.ts'
export {sidewalkDetails,validateSidewalkDetail,withSidewalkDetail,type SidewalkDetail} from './sidewalk.ts'
export * from './road-types.ts'
export * from './graded.ts'
export { buildingPlan, buildingEntrances, buildingEntries, type BuildingPlan, type BuildingEntrance } from './buildings.ts'
export { entranceDesign, buildingGroundY, entranceReach, porchParts, type EntranceDesign } from './entrance.ts'
export { buildingGeometry, normalizeBuildingRotation, type BuildingGeometry } from './building-geometry.ts'
export { validateTemplate } from './prefabs.ts'
export { captureTemplate } from './prefabs.ts'
export { importTemplate, exportSchem } from './schematics.ts'
export { transformState, canonicalState } from './states.ts'
import { clipBounds, objectBounds, nonempty } from './model.ts'
import type { SceneObject, Emit, Clip, Road } from './model.ts'
import { generateRoads } from './roads.ts'
import { generateBuilding } from './buildings.ts'
import { generatePrefab } from './prefabs.ts'

/** Merged road layer first, then buildings and prefabs in list order. Last write wins. */
export function generate(objects:readonly SceneObject[],emit:Emit,bounds?:Clip):void {
  const roads:Road[]=[]
  for (const o of objects) if (o.kind==='road') roads.push(o)
  if (roads.length) generateRoads(roads,emit,bounds)
  for (const o of objects) {
    if (o.kind==='road') continue
    const b=clipBounds(objectBounds(o),bounds)
    if (!nonempty(b)) continue
    emit.source?.(o.id)
    if (o.kind==='building') generateBuilding(o,emit,b)
    else if (o.kind==='prefab') generatePrefab(o,emit,b)
  }
}
