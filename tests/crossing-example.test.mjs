import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFile} from 'node:fs/promises'
import {join} from 'node:path'
import test from 'node:test'
import {gunzipSync} from 'node:zlib'
import {bundle} from './bundle.mjs'
import {temporary} from '../world/test/fixtures.cjs'
import {openWorld,blockAt,biomeAt} from '../world/index.cjs'
import {unpackTerrainWorld,verifyTerrainWorld} from '../tools/nature-example.mjs'
import {exportExampleWorld} from '../tools/example-world.mjs'
import {applyCrossing,area,crossingReference,inspectCrossing,prefix,wholeWorld} from '../tools/crossing-example.mjs'

const {parseProject,serialize,readNBT}=bundle(`
 export {parseProject,serialize} from './src/model'
 export {readNBT} from './engine/nbt.ts'
`)
const url=suffix=>new URL('../docs/examples/v0.8-crossing'+suffix,import.meta.url)
const evidence=JSON.parse(await readFile(new URL('../docs/verification/v0.8-crossing.json',import.meta.url),'utf8'))
const hash=bytes=>createHash('sha256').update(bytes).digest('hex')
async function project(site=false){
 const bytes=await readFile(url(site?'-site.mcs':'.mcs'))
 const entry=site?evidence.site:evidence.project
 assert.equal(hash(bytes),entry.sha256)
 assert.equal(bytes.length,entry.bytes)
 const p=parseProject(gunzipSync(bytes).toString())
 assert.equal(p.world,undefined)
 return p
}

test('R5/R6 · reopen the published valley, derive both alternatives and reproduce the exact released network',async()=>{
 const [site,built]=await Promise.all([project(true),project()])
 assert.equal(evidence.seed,1997)
 assert.deepEqual(evidence.area,area)
 assert.equal(site.objects.length,11)
 assert(site.objects.every(o=>o.kind==='terrain'&&o.nature?.seed===1997))
 const {final,review}=await applyCrossing(site)
 assert.deepEqual(JSON.parse(serialize(final,built.view)),JSON.parse(serialize(built,built.view)))
 assert.equal(built.format,'mc-map-studio-4')
 assert.deepEqual(JSON.parse(JSON.stringify(review)),evidence.review)
 assert.equal(review.piers,13)
 assert.deepEqual(review.before.map(r=>r.reachable),[true,true,false])
 assert.deepEqual(review.after.map(r=>r.reachable),[true,true,true,false])
 assert.deepEqual(review.after[2].roads,['lanjiang','south-ramp','eastbank'])
 assert.deepEqual(review.after[3].codes,['ROAD_DIRECTION'])
 assert.equal(review.shortfall.shortfall,1)
 const checks=inspectCrossing(site,built)
 assert.deepEqual(checks,evidence.checks)
 assert.equal(checks.channelWidth,32)
 assert.equal(checks.wet,32*17)
 assert.equal(checks.walls,64*8*2)
 assert.equal(checks.clearanceCells,64*15*5)
 assert.equal(checks.overlapColumns,9*15)
})

test('R5/R6 · rebuild the ZIP and read all 240 Anvil chunks back, including all underground layers',async t=>{
 const tmp=await temporary()
 t.after(()=>tmp.cleanup())
 const dir=join(tmp.dir,'readback'),path=join(tmp.dir,'crossing.zip')
 await exportExampleWorld('v0.8-crossing',path)
 const zip=await readFile(path)
 assert.equal(hash(zip),evidence.world.sha256)
 assert.equal(zip.length,evidence.world.zipBytes)
 await unpackTerrainWorld(path,prefix,dir)
 const {Data}=await readNBT(await readFile(join(dir,'level.dat')))
 assert.equal(Data.DataVersion,3465)
 assert.equal(Data.WorldGenSettings.dimensions['minecraft:overworld'].generator.type,'minecraft:flat')
 const p=await project()
 assert.equal(Data.LevelName,p.name)
 const actual=await verifyTerrainWorld(dir,wholeWorld,crossingReference(p))
 assert.deepEqual(actual,evidence.world.verified)
 assert.equal(actual.chunks,240)
 assert.equal(actual.cells,320*192*384)
 assert.equal(actual.quarts,actual.cells/64)
 assert.equal(actual.blockDifferences+actual.biomeDifferences,0)
 // Independent checks on actual NBT, without consulting the engine.
 const game=await openWorld(dir)
 try{
  const c=await game.getChunk(-5,-2,true)
  assert.equal(biomeAt(c,-76,63,-18),'minecraft:river')
  for(let y=60;y<=63;y++)assert.equal(blockAt(c,-76,y,-18),'minecraft:water[level=0]')
  for(let y=64;y<=65;y++)assert.equal(blockAt(c,-76,y,-18),'minecraft:air')
  assert.equal(blockAt(c,-76,66,-18),'minecraft:stone_bricks')
  const center=await game.getChunk(-1,-2,true)
  for(let z=-25;z<=-17;z++)for(let x=-12;x<=-4;x++){
   for(let y=68;y<=75;y++)assert.equal(blockAt(center,x,y,z),'minecraft:air')
   assert.equal(blockAt(center,x,76,z),'minecraft:polished_andesite')
  }
  let lights=0
  for(const cx of [6,5,4,3]){
   const rock=await game.getChunk(cx,-2,true)
   for(let x=cx*16;x<cx*16+16;x++){
    assert.equal(blockAt(rock,x,68,-26),'minecraft:polished_basalt[axis=y]')
    for(let y=68;y<=72;y++)assert.equal(blockAt(rock,x,y,-18),'minecraft:air')
    if(blockAt(rock,x,73,-18)==='minecraft:sea_lantern')lights++
   }
  }
  assert.equal(lights,8)
 }finally{await game.close()}
})
