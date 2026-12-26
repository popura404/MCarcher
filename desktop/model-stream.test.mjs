import {test} from 'node:test'
import assert from 'node:assert/strict'
import {buildSync} from 'esbuild'
import {fileURLToPath} from 'node:url'
import {createRequire} from 'node:module'
import vm from 'node:vm'

const root=fileURLToPath(new URL('../',import.meta.url))
function bundle(contents){
 const {outputFiles}=buildSync({stdin:{contents,loader:'ts',resolveDir:root},platform:'node',
  target:'node22',format:'cjs',external:['three'],bundle:true,write:false})
 const m={exports:{}}
 vm.compileFunction(outputFiles[0].text,['exports','module','require'])(m.exports,m,createRequire(import.meta.url))
 return m.exports
}
const {Decorations,exposed}=bundle("export * from './src/decorations'")
test('A modded tile keeps 320 states, including negative Y, past all one-byte IDs',t=>{
 const before=globalThis.self
 t.after(()=>{if(before===undefined)delete globalThis.self;else globalThis.self=before})
 let tile
 globalThis.self={postMessage(data){tile=data}}
 bundle("import './src/render-worker'")
 const send=data=>globalThis.self.onmessage({data})
 const palette=['minecraft:air',...Array.from({length:320},(_,i)=>'yuushya:block_'+i),'minecraft:stone']
 const blocks=new Uint16Array(4096)
 for(let i=0;i<320;i++)blocks[i]=i+1
 blocks[320]=321
 const chunk={palette,heights:new Int16Array(256).fill(-15),colors:new Uint32Array(256),sections:[{y:-1,blocks}]}
 const request={cx:0,cz:0,chunk,mesh:true,version:1,empty:false}
 send({type:'decorations',enabled:true})
 send(request)
 assert.equal(tile.error,undefined)
 assert.equal(tile.mods.length,320)
 assert.equal(tile.layers.length,0)
 const byName=new Map(tile.mods.map(m=>[m.state,m]))
 assert.deepEqual([...byName.get('yuushya:block_319').points],[15,-15,3])
 assert.equal(byName.get('yuushya:block_64').masks[0],63&~8)
 assert.equal(tile.top[0],-15)
 assert.equal(tile.rgb[0],byName.get('yuushya:block_256').tint)
 assert.ok(tile.indices.length>0)
 const decorated=tile
 send({type:'decorations',enabled:false})
 send(request)
 assert.equal(tile.mods.length,0)
 assert.deepEqual(tile.top,decorated.top)
 assert.deepEqual(tile.rgb,decorated.rgb)
})

test('Client resources render vanilla states and stacked fluids without changing the top map',t=>{
 const before=globalThis.self
 t.after(()=>{if(before===undefined)delete globalThis.self;else globalThis.self=before})
 let tile
 globalThis.self={postMessage(data){tile=data}}
 bundle("import './src/render-worker'")
 const send=data=>globalThis.self.onmessage({data})
 const palette=['air','glass','green_stained_glass','grass','poppy','iron_bars[east=true,west=true]',
  'chain[axis=z]','water[level=0]','dirt','grass_block[snowy=false]','water[level=5]'].map(id=>'minecraft:'+id)
 const bottom=new Uint16Array(4096),top=new Uint16Array(4096)
 bottom.set([1,1,2,3,4,5,6,7,10,8,9],15*256)
 top[0]=1;top[7]=7;top[9]=3
 const chunk={palette,heights:new Int16Array(256).fill(0),colors:new Uint32Array(256),
  sections:[{y:-1,blocks:bottom},{y:0,blocks:top}]}
 const request={cx:-1,cz:0,chunk,mesh:true,version:1,empty:false}
 send({type:'decorations',enabled:true,vanilla:palette.map(s=>s.split('[')[0])})
 send(request)
 assert.equal(tile.error,undefined)
 const layers=new Map(tile.mods.map(m=>[m.state,m]))
 for(const name of palette.slice(1))assert.ok(layers.has(name),name)
 assert.deepEqual([...layers.get(palette[1]).masks],[63&~4,63&~2&~8,63&~1])
 assert.equal(layers.get(palette[2]).masks[0],63)
 assert.equal(layers.get(palette[8]).masks[0],63&~2) // grass above dirt is a cutout
 const water=layers.get('minecraft:water[covered=true,level=0]')
 assert.deepEqual([...water.points],[7,-1,0])
 assert.equal(water.masks[0],63&~8) // keep the side above the lower water
 assert.equal(layers.get(palette[10]).masks[0],63&~1&~2)
 assert.equal(layers.get(palette[7]).masks[0],63&~4)
 const decorated=tile
 send({type:'decorations',enabled:false})
 send(request)
 assert.deepEqual(tile.top,decorated.top)
 assert.deepEqual(tile.rgb,decorated.rgb)
})

test('Glass and liquid seams recover after a neighbour is unloaded or replaced',()=>{
 const {indexEdges,seamMasks}=bundle("export * from './src/model-edges'")
 const make=(x,y,z,join='minecraft:glass')=>({points:Int16Array.of(x,y,z),masks:Uint8Array.of(63),join})
 const corner=make(0,-1,15)
 const west=indexEdges([make(15,-1,15)]),south=indexEdges([make(0,-1,0)])
 assert.equal(seamMasks(corner,[west,,,south])[0],63&~1&~32)
 assert.equal(seamMasks(corner,[indexEdges([make(15,-1,15,'minecraft:tinted_glass')])])[0],63)
 assert.equal(seamMasks(corner,[indexEdges([make(15,0,15)])])[0],63)
 assert.equal(seamMasks(corner,[]),corner.masks)
 assert.equal(corner.masks[0],63)
 const edge=indexEdges([make(0,-1,0,'water:8')])
 assert.equal(seamMasks(make(15,-1,0,'water:9'),[,edge])[0],63)
 assert.equal(seamMasks(make(15,-1,0,'water:3'),[,edge])[0],63&~2)
 assert.equal(seamMasks(make(15,-1,0,'lava:3'),[,edge])[0],63)
})

test('Face masks cull opaque neighbours without wrapping rows or damaging cached layers',()=>{
 const input=new Uint8Array([63,63,63,63])
 const layer={points:new Int16Array([15,-1,0, 0,-1,1, 0,0,1, 1,0,1]),masks:input}
 exposed([layer])
 assert.deepEqual([...layer.masks],[63,63&~8,63&~4&~2,63&~1])
 assert.deepEqual([...input],[63,63,63,63])
 const later={points:new Int16Array([0,-1,1]),masks:new Uint8Array([61])}
 exposed([later])
 assert.equal(later.masks[0],61)
})

const shape={parts:[{x:0,y:0,elements:[{from:[0,0,0],to:[16,16,16],faces:Object.fromEntries(
 ['north','south','up','down','east','west'].map(s=>[s,{texture:'mod:missing'}]))}]}],textures:{}}
function session(t,call,budget){
 const before=globalThis.window
 globalThis.window={setTimeout,studio:{call}}
 const models=new Decorations(budget)
 models.start([])
 t.after(()=>{models.reset();if(before===undefined)delete globalThis.window;else globalThis.window=before})
 return models
}
function load(models,states){
 return new Promise(resolve=>{
  const all=[]
  models.onLoaded=batch=>{all.push(...batch);if(!models.working)resolve(all)}
  models.request(states)
 })
}
test('Hundreds of distinct models load once, and placeholders differ from unavailable mods',async t=>{
 let calls=0
 const models=session(t,async(op,{state,compact})=>{
  assert.equal(op,'blockModel');assert.equal(compact,true)
  calls++
  if(state==='mod:blank')return {invisible:true}
  if(state==='mod:missing')return {parts:[],textures:{}}
  return {geometry:JSON.stringify(shape.parts),textures:{}}
 })
 const names=Array.from({length:320},(_,i)=>'mod:block_'+i)
 const result=await load(models,[...names,'mod:blank','mod:missing'])
 assert.equal(models.count,320)
 assert.equal(models.invisible,1)
 assert.equal(models.failed,1)
 assert.equal(models.capped,false)
 assert.equal(new Set(result.map(d=>d.index)).size,322)
 assert.ok(result.every(d=>d.index>=256))
 const points=new Int16Array([0,5,0]),masks=new Uint8Array([63])
 const layers=[...names,'mod:blank','mod:missing'].map(state=>({state,tint:0x77aa88,points,masks}))
 const {list,limited}=models.build(layers,1,-1)
 assert.equal(limited,0)
 assert.equal(list.length,2)
 assert.equal(list[0].geometry.index.count,320*36)
 assert.equal(list[1].count,1)
 list.forEach(m=>m.dispose())
 models.release(names);models.request(names)
 assert.equal(calls,322)
})
test('A pinned cache waits under byte pressure, then automatically streams a new area',{timeout:3000},async t=>{
 const models=session(t,async()=>shape,1500)
 const [first]=await load(models,['mod:a'])
 const [mesh]=models.instances([{id:first.index,points:new Int16Array([0,0,0])}],0,0)
 await load(models,['mod:b'])
 models.request(['mod:c'])
 assert.ok(models.capped)
 let freed=false
 mesh.geometry.addEventListener('dispose',()=>{freed=true})
 mesh.dispose()
 const resumed=new Promise(resolve=>{models.onLoaded=resolve})
 models.release(['mod:a','mod:b'])
 const result=await resumed
 assert.equal(result[0].state,'mod:c')
 assert.equal(models.capped,false)
 assert.ok(freed)
 assert.equal(models.count,1)
 const [again]=await load(models,['mod:a'])
 assert.notEqual(first.index,again.index)
})
test('A slow reply from an old project cannot add models to a new viewport',async t=>{
 let done
 const models=session(t,()=>new Promise(resolve=>{done=resolve}))
 models.request(['mod:late'])
 models.start([])
 done(shape)
 await new Promise(resolve=>setImmediate(resolve))
 assert.equal(models.count,0)
 assert.equal(models.bytes,0)
 assert.equal(models.working,false)
})

test('Pending solid voxels suppress buried instances without mutating the source masks',t=>{
 const models=session(t,async()=>shape)
 const cells=[]
 for(let y=-1;y<=1;y++)for(let x=0;x<3;x++)for(let z=0;z<3;z++)cells.push(x,y,z)
 const points=Int16Array.from(cells),masks=new Uint8Array(27).fill(63)
 const {list}=models.build([{points,masks,tint:0x789abc,state:'mod:waiting'}],0,0)
 assert.equal(list.length,1)
 assert.equal(list[0].count,26)
 assert.equal(masks[13],63)
 list[0].dispose()
})
