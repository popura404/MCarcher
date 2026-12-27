import {box,at,seed} from './nature.mjs'
import assert from 'node:assert/strict'
import {gunzipSync} from 'node:zlib'
import {bundle} from '../bundle.mjs'

/** The integration fixture always starts from an empty grass plain. The
 * server may pre-generate a larger square but never uses a player's save. */
export function forgeTerrainScene(){
 return {
  area:box(-48,47,-48,47),ground:64,
  lake:{kind:'lake',seed,level:63,depth:4,origin:at(-24,-24),
   boundary:[at(-32,-32),at(-16,-32),at(-16,-16),at(-32,-16)],
   bed:[{state:'minecraft:clay',weight:1}],
   shore:{width:3,thickness:2,material:[{state:'minecraft:sand',weight:1}]}},
  biomeArea:box(0,7,0,7,64,71),
  biome:{kind:'biome',id:'minecraft:river',mode:'band',minY:64,maxY:71,required:true}
 }
}

/** The expected eight cells are defined independently from the editor's
 * block-to-quart conversion so a shared rounding error cannot pass T10. */
export function referenceQuarts(){
 const rows=[]
 for(let qy=16;qy<=17;qy++)for(let qz=0;qz<=1;qz++)for(let qx=0;qx<=1;qx++)
  rows.push([qx,qy,qz,0,-1])
 return rows
}

/** Build the actual block/biome batch from editor algorithms. These -1
 * preconditions are only for creating a fresh disposable flat world. */
export async function terrainPatch(){
 const {fresh,createGrid,stageLayer,validateNatureTool,applyNatureTool,compileWorld}=bundle(`
  export {fresh} from './src/model'
  export {createGrid} from './src/terrain/grid'
  export {stageLayer} from './src/terrain/stage'
  export {validateNatureTool,applyNatureTool} from './src/terrain/tools'
  export {compileWorld} from './src/compile-worker'`)
 const project=fresh('MCarcher · T8 + T10')
 const s=forgeTerrainScene()
 assert.equal(project.ground,s.ground)
 for(const [area,raw] of [[s.area,s.lake],[s.biomeArea,s.biome]]){
  const spec=validateNatureTool(raw)
  const grid=createGrid(project,area)
  const {sink,finish}=stageLayer(grid,{name:spec.kind,operation:spec.kind,parameters:spec,seed:spec.seed})
  applyNatureTool(grid,sink,spec)
  const result=finish()
  assert.ok(result.ready,JSON.stringify(result.stats.problems))
  assert.equal(result.stats.skipped,0)
  project.objects.push(result.item)
 }
 const plan=await compileWorld({flat:s.ground,name:project.name,items:project.objects,zones:[]})
 assert.deepEqual(plan.problems,[])
 assert.equal(plan.patches.length,1)
 const patch=JSON.parse(gunzipSync(plan.patches[0]))
 assert.equal(patch.format,'mc-map-patch-2')
 assert.deepEqual(patch.biomePalette,['minecraft:river'])
 assert.deepEqual(patch.biomeChanges.sort(),referenceQuarts().sort())
 assert.ok(patch.changes.every(([x,y,z,_n,old])=>x>=-40&&x< -8&&z>=-40&&z< -8&&y>=59&&y<=64&&old===-1))
 assert.ok(patch.palette.includes('minecraft:sand')&&patch.palette.includes('minecraft:water[level=0]'))
 return patch
}
