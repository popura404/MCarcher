import test from 'node:test'
import assert from 'node:assert/strict'
import { gzipSync,gunzipSync,deflateSync } from 'node:zlib'
import { transformState, canonicalState, makePrefab, captureTemplate, importTemplate, exportSchem, validateTemplate, AIR } from '../index.ts'
import { Writer, parseNBT } from '../nbt.ts'
import { baked,read,verifySingle,verifyClipped } from './util.mjs'

const point=(w,key,a,b,c)=>{
  w.tag(10,key)
  for(const [k,n] of [['x',a],['y',b],['z',c]]){w.tag(3,k);w.int(n)}
  w.end()
}
const list3=(w,key,n)=>{
  w.tag(9,key);w.u8(3);w.int(3)
  for(const j of n)w.int(j)
}
const named=(w,k,v)=>{w.tag(8,k);w.str(v)}
const states=['minecraft:air','minecraft:stone','minecraft:bricks','modtest:block','minecraft:oak_stairs']
function paletteEntry(w,i){
  named(w,'Name',states[i])
  if(i===4){w.tag(10,'Properties');named(w,'facing','north');named(w,'shape','inner_left');w.end()}
  w.end()
}
function litematic(){
  const w=new Writer()
  w.tag(10,'')
  w.tag(3,'Version');w.int(6);w.tag(3,'MinecraftDataVersion');w.int(3465)
  w.tag(10,'Metadata');named(w,'Name','南仓');w.end()
  w.tag(10,'Regions')
  function region(name,px,py,pz,sx,sy,sz){
    w.tag(10,name)
    point(w,'Position',px,py,pz);point(w,'Size',sx,sy,sz)
    w.tag(9,'BlockStatePalette');w.u8(10);w.int(states.length)
    for(let i=0;i<states.length;i++)paletteEntry(w,i)
    w.tag(12,'BlockStates')
    const n=Math.abs(sx*sy*sz),words=Math.ceil(3*n/64)
    let packed=0n
    for(let i=0;i<n;i++)packed|=BigInt(i%5)<<BigInt(3*i)
    w.int(words)
    for(let i=0;i<words;i++)w.long(packed>>BigInt(i*64))
    w.end()
  }
  region('down',2,3,3,-6,-3,-5)
  region('edge',8,0,4,2,1,1)
  w.end();w.end();return w.bytes()
}

function structure(){
  const w=new Writer()
  w.tag(10,'');w.tag(3,'DataVersion');w.int(3465)
  list3(w,'size',[3,2,4])
  w.tag(9,'palette');w.u8(10);w.int(2);paletteEntry(w,0);paletteEntry(w,4)
  w.tag(9,'blocks');w.u8(10);w.int(2)
  list3(w,'pos',[2,1,3]);w.tag(3,'state');w.int(1);w.tag(10,'nbt');named(w,'id','custom:unknown');w.end();w.end()
  list3(w,'pos',[0,0,0]);w.tag(3,'state');w.int(0);w.end()
  w.tag(9,'entities');w.u8(10);w.int(1);w.end();w.end()
  return w.bytes()
}

function sponge3(values){
  const w=new Writer()
  w.tag(10,'');w.tag(10,'Schematic')
  w.tag(3,'Version');w.int(3);w.tag(3,'DataVersion');w.int(3465)
  for(const [name,n] of [['Width',2],['Height',1],['Length',1]]){w.tag(2,name);w.short(n)}
  w.tag(10,'Blocks')
  w.tag(10,'Palette')
  w.tag(3,'minecraft:stone');w.int(2);w.tag(3,'minecraft:glass');w.int(4)
  w.end()
  w.tag(7,'Data');w.int(values.length);for(const v of values)w.u8(v)
  w.end();w.end();w.end();return w.bytes()
}
test('All axis transforms preserve identity under full turn and double mirror',()=>{
  for(const value of [
    'minecraft:oak_door[open=false,facing=west,hinge=right]',
    'minecraft:rail[shape=north_west]',
    'minecraft:rail[shape=ascending_east]',
    'minecraft:rail[shape=east_west]',
    'minecraft:oak_stairs[facing=south,shape=outer_left]',
    'minecraft:oak_log[axis=x]',
    'minecraft:oak_sign[rotation=14]',
    'minecraft:jigsaw[orientation=up_south]',
    'mod:test[north=none,south=high,east=low,west=high]'
  ]){
    let s=value
    for(let i=0;i<4;i++)s=transformState(s,90)
    assert.equal(s,canonicalState(value))
    for(const turn of [0,90,180,270])assert.equal(transformState(transformState(value,turn,true),turn,true),s)
  }
  assert.equal(transformState('oak_sign[rotation=4]',90,true),'minecraft:oak_sign[rotation=0]')
  assert.equal(transformState('oak_stairs[shape=inner_left,facing=east]',90,true),'minecraft:oak_stairs[facing=north,shape=inner_right]')
  assert.equal(transformState('oak_log[axis=z]',90),'minecraft:oak_log[axis=x]')
  assert.equal(transformState('rail[shape=ascending_north]',90),'minecraft:rail[shape=ascending_east]')
  assert.throws(()=>canonicalState('minecraft:stone[a=x,a=y]'),/重复/)
  assert.throws(()=>canonicalState('minecraft:stone{bad:1}'),/方块/)
})

test('Sparse v2 round trip preserves offsets, mod states, gaps, air, multibyte IDs and supplementary characters',async()=>{
  const b={minX:-1,minY:65,minZ:-2,maxX:16,maxY:66,maxZ:3}
  const t=captureTemplate('北港 🏗️ \0 卸货区',b,(x,y,z)=>{
    const i=((y-65)*6+z+2)*18+x+1
    if(i===0)return undefined
    if(i===1)return AIR
    return 'fabrication:stone_'+i+'[axis=z]'
  })
  t.offset={x:3,y:0,z:-4}
  const compressed=await exportSchem(t)
  assert.equal(compressed[0],0x1f)
  const decoded=parseNBT(gunzipSync(compressed))
  assert.equal(decoded.Version,2)
  assert.equal(decoded.DataVersion,3465)
  assert.ok(decoded.BlockData.length>216)
  assert.ok('minecraft:structure_void' in decoded.Palette)
  const inverse=await importTemplate(compressed)
  assert.equal(inverse.name,t.name)
  assert.deepEqual(inverse.offset,t.offset)
  assert.deepEqual(inverse.palette,t.palette)
  assert.deepEqual(inverse.blocks,t.blocks)
  const prefab=makePrefab('p',-1,65,-2,inverse)
  const a=verifySingle(prefab)
  assert.equal(a.size,214)
  const c=verifySingle({...prefab,includeAir:true})
  assert.equal(c.size,215);assert.equal(read(c,-1,65,-2),undefined);assert.equal(read(c,0,65,-2),AIR)
})
test('Litematic negative sizes and long boundaries place sparse subregions correctly',async()=>{
  const t=await importTemplate(gzipSync(litematic()),'原始.litematic')
  assert.equal(t.name,'南仓')
  assert.deepEqual(t.offset,{x:-3,y:0,z:-1})
  assert.equal(t.width,13);assert.equal(t.depth,6);assert.equal(t.height,4)
  assert.match(t.warnings.join(','),/2 个子区域/)
  const p=makePrefab('l',-3,0,-1,t,{includeAir:true})
  const m=verifySingle(p)
  assert.equal(m.size,92)
  const pal=states.slice();pal[4]+='[facing=north,shape=inner_left]'
  for(let i=0;i<90;i++)assert.equal(read(m,-3+i%6,1+Math.floor(i/30),-1+Math.floor(i/6)%5),pal[i%5])
  assert.equal(read(m,8,0,4),AIR)
  assert.equal(read(m,9,0,4),'minecraft:stone')
  assert.equal(read(m,4,0,4),undefined)
  for(const rotation of [0,90,180,270])for(const mirror of [true,false])
    verifyClipped([{...p,rotation,mirror}],[
      {minX:-4,maxX:0,minY:0,maxY:4,minZ:-1,maxZ:20},
      {minX:1,maxX:7,minY:1,maxY:3,minZ:1,maxZ:4}
    ])
})
test('Vanilla NBT does not paste unknown block entity data or entities',async()=>{
  for(const raw of [structure(),deflateSync(structure()),gzipSync(structure())]){
    const t=await importTemplate(raw,'中文.nbt')
    assert.equal(t.name,'中文')
    assert.deepEqual(t.blocks,[0,0,23,1])
    assert.equal(t.warnings.length,2)
    const p=makePrefab('a',120,64,-8,t,{rotation:90,mirror:true})
    const m=verifySingle(p)
    assert.equal(m.size,1)
    assert.equal(read(m,120,65,-8),'minecraft:oak_stairs[facing=east,shape=inner_right]')
  }
})
test('Sponge v3 container with nonconsecutive palette indices',async()=>{
  const t=await importTemplate(sponge3([2,4]))
  assert.deepEqual(t.blocks,[0,0,1,1])
  assert.deepEqual(t.palette,['minecraft:stone','minecraft:glass'])
})
test('Malformed or oversized input fails without partial placement',async()=>{
  for(const raw of [new Uint8Array([10,0,0,7,0,0,255,255,255,255]),litematic().subarray(0,50),
    new Uint8Array([10,0,0,9,0,0,1,127,255,255,255]),new Uint8Array([31,139,3,4]),sponge3([2,7]),sponge3([2,128,128]),sponge3([2,4,4])])
      await assert.rejects(importTemplate(raw),/投影/)
  assert.throws(()=>captureTemplate('a',{minX:0,minY:0,minZ:0,maxX:10000,maxY:10000,maxZ:10000},()=>AIR),/超过/)
  const t=await importTemplate(sponge3([2,4]))
  assert.throws(()=>validateTemplate({...t,blocks:[0,0,0,1]}),/投影/)
  assert.throws(()=>validateTemplate({...t,blocks:[0,10]}),/投影/)
  await assert.rejects(exportSchem({...t,blocks:[]}),/投影/)
})
test('Repeated placements share transformed states and notice local material changes',()=>{
  const t=captureTemplate('small',{minX:0,minY:0,minZ:0,maxX:0,maxY:0,maxZ:0},()=>'oak_log[axis=x]')
  const a=makePrefab('A',-3,64,1,t,{rotation:90}),b=makePrefab('B',4,65,6,t,{rotation:180})
  const first=baked([a,b])
  assert.equal(read(first,-3,64,1),'minecraft:oak_log[axis=z]')
  assert.equal(read(first,4,65,6),'minecraft:oak_log[axis=x]')
  t.palette[0]='spruce_log[axis=z]'
  const edited=baked([a,b])
  assert.equal(read(edited,-3,64,1),'minecraft:spruce_log[axis=x]')
  assert.equal(read(edited,4,65,6),'minecraft:spruce_log[axis=z]')
})
