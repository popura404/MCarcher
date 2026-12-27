// End-to-end fixture. Only the private Gradle GameTest directory is touched.
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import {fileURLToPath} from 'node:url'
import {canonicalState, generate, makeBuilding, makeRoad} from '../../engine/index.ts'
import storage from '../../world/index.cjs'

const work = new URL('../build/verification/game/', import.meta.url)
const dir = new URL('config/mapstudio/', work)
const file = new URL('gametest-town.json', dir)
if (process.argv[2] === 'prepare') {
  const nodes = [
    makeBuilding('A', -16, 95, -16),
    makeBuilding('B', 18, 95, -23, {rotation:90}),
    makeRoad('main', [{x:-30,y:95,z:15},{x:63,y:95,z:15}], {lamps:true}),
    makeRoad('branch', [{x:11,y:95,z:15},{x:11,y:95,z:43}], {width:5,sidewalk:1})
  ]
  const edits = new Map()
  const palette = ['minecraft:air']
  generate(nodes,(x,y,z,state) => {
    const name = canonicalState(state)
    if(!palette.includes(name)) palette.push(name)
    edits.set([x,y,z].join(','), [x,y,z,palette.indexOf(name),0])
  })
  const changes = [...edits.values()]
  assert.ok(changes.filter(r=>r[3] !== 0).length > 4096)
  await fs.mkdir(dir,{recursive:true})
  await fs.writeFile(file,JSON.stringify({
    format:'mc-map-patch-1', dimension:'minecraft:overworld', dataVersion:3465,
    palette, changes, meta:{source:'isolated-Forge-GameTest'}
  }))
  console.log('Prepared '+changes.length+' cells from two roads and two warehouses.')
} else if (process.argv[2] === 'verify') {
  const packet = JSON.parse(await fs.readFile(file, 'utf-8'))
  const catalog = JSON.parse(await fs.readFile(new URL('catalog.json',dir),'utf-8'))
  const vanillaBiomes = JSON.parse(await fs.readFile(new URL('../../data/biomes-1.20.1.json',import.meta.url),'utf-8'))
  assert.deepEqual(catalog.biomes.filter(id=>id.startsWith('minecraft:')),vanillaBiomes)
  const byId = new Map(catalog.blocks.map(block=>[block.id,block]))
  const props = state=>byId.get(state.split('[')[0]).physics[state]
  for(const axis of ['x','y','z'])assert.equal(props('mapstudio:fixture_beam[axis='+axis+']').support,true)
  assert.equal(props('minecraft:torch').attached,true)
  assert.equal(props('minecraft:sand').gravity,true)
  assert.equal(props('minecraft:water[level=0]').fluid,true)
  assert.equal(props('minecraft:air').walkThrough,true)
  assert.equal(props('minecraft:stone_slab[type=bottom,waterlogged=false]').support,false)
  assert.equal(props('minecraft:stone_slab[type=double,waterlogged=false]').support,true)
  assert.equal(props(byId.get('minecraft:chest').defaultState).paintable,false)
  console.log('Verified '+catalog.biomes.length+' biomes and '+
    catalog.blocks.reduce((sum,b)=>sum+Object.keys(b.physics??{}).length,0)+' per-state observations.')
  const defaults = new Map(catalog.blocks.map(block => [block.id,block.defaultState]))
  const states = packet.palette.map(s=>s.includes('[')?canonicalState(s):defaults.get(s))
  const world = await storage.openWorld(fileURLToPath(new URL('world/',work)))
  const chunks = new Map()
  let solid = 0
  try {
    for(const [x,y,z,id] of packet.changes) {
      const key = (x>>4)+','+(z>>4)
      if(!chunks.has(key))chunks.set(key,await world.getChunk(x >> 4, z >> 4, true))
      const chunk = chunks.get(key)
      assert.ok(chunk && !chunk.partial,'unavailable chunk '+key)
      const actual = storage.blockAt(chunk,x,y,z)
      assert.equal(actual,states[id],'post-save state at '+[x,y,z].join(',')+' '+actual+' vs '+states[id])
      if (id!==0) solid++
    }
    for (let i=0;i<3;i++) {
      const remote = await world.getChunk(-22+i,20,true)
      assert.equal(storage.blockAt(remote,-337+16*i,81,322),'minecraft:bricks','post-save state of unloaded chunk')
    }
    const beam = await world.getChunk(0,0,true)
    assert.equal(storage.blockAt(beam,9,130,10),'mapstudio:fixture_beam[axis=x]','post-save state of modded block')
  }finally{await world.close()}
  console.log('Verified '+packet.changes.length+' saved cells ('+solid+' non-air) in '+chunks.size+
    ' chunks, plus three dormant chunks and a registered mod block with a non-default axis.')
}else throw Error('expected prepare or verify')
