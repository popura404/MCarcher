import {test} from 'node:test'
import assert from 'node:assert/strict'
import {buildSync} from 'esbuild'
import {fileURLToPath} from 'node:url'
import {createRequire} from 'node:module'
import vm from 'node:vm'
import * as T from 'three'

const root=fileURLToPath(new URL('../',import.meta.url))
const {outputFiles}=buildSync({stdin:{contents:"export * from './src/model-batches';export * from './src/model-view'",loader:'ts',resolveDir:root},
 platform:'node',target:'node22',format:'cjs',external:['three'],bundle:true,write:false})
const mod={exports:{}}
vm.compileFunction(outputFiles[0].text,['exports','module','require'])(mod.exports,mod,createRequire(import.meta.url))
const {ModelBatches,vanillaTint}=mod.exports
const dirs=['north','south','east','west','up','down']
const image=alpha=>Uint8Array.of(alpha)
function model(name,alpha=255,y=16){
 const faces=Object.fromEntries(dirs.map(key=>[key,{texture:name}]))
 return {parts:[{x:0,y:0,elements:[{from:[0,0,0],to:[16,y,16],faces}]}],textures:{[name]:image(alpha)}}
}
function mock(t){
 const prior={document:globalThis.document,createImageBitmap:globalThis.createImageBitmap}
 t.after(()=>{for(const [key,val] of Object.entries(prior))if(val===undefined)delete globalThis[key];else globalThis[key]=val})
 globalThis.createImageBitmap=async blob=>{
  const [opacity]=new Uint8Array(await blob.arrayBuffer())
  return {width:16,height:16,opacity,close(){}}
 }
 globalThis.document={createElement(){
  let opacity
  return {getContext(){return {canvas:this,clearRect(){},drawImage(img){opacity=img.opacity},
   getImageData(){return {data:Uint8ClampedArray.of(1,2,3,255,4,5,6,opacity)}}}}}
 }}
 const pool=new ModelBatches()
 t.after(()=>pool.reset())
 return pool
}

test('Grass keeps its opaque dirt base with a second tinted fringe per visible side',async t=>{
 const pool=mock(t),grass=model('side'),elements=grass.parts[0].elements
 elements[0].faces.up={texture:'side',tintindex:0}
 elements.push({from:[0,0,0],to:[16,16,16],faces:Object.fromEntries(dirs.slice(0,4).map(name=>[name,{texture:'fringe',tintindex:0}]))})
 grass.textures.fringe=image(0)
 const asset=await pool.read('minecraft:grass_block[snowy=false]',grass)
 assert.ok(asset.opaqueCube&&!asset.glassCube)
 assert.equal(asset.cost,20)
 const [mesh]=pool.instances([{id:256,points:Int16Array.from([0,3,0,1,3,0]),masks:Uint8Array.of(8|16,0)}],0,0,()=>asset.parts)
 assert.equal(mesh.geometry.index.count,18)
 const attrs=mesh.geometry.attributes
 assert.equal(attrs.color.count,12)
 const colors=[]
 for(let i=0;i<attrs.color.count;i+=4)colors.push(new T.Color().fromBufferAttribute(attrs.color,i))
 const tint=new T.Color(vanillaTint('minecraft:grass_block',0))
 assert.equal(colors.filter(c=>c.getHex()===0xffffff).length,1)
 assert.equal(colors.filter(c=>Math.abs(c.g-tint.g)<.003).length,2)
 assert.equal(mesh.material.vertexColors,true)
 mesh.dispose()
})

test('Clear, stained and tinted glass are maskable without hiding opaque neighbours',async t=>{
 const pool=mock(t)
 for(const [name,alpha] of [['glass',0],['blue_stained_glass',102],['tinted_glass',180]]){
  const asset=await pool.read('minecraft:'+name,model(name,alpha))
  assert.ok(asset.glassCube&&!asset.opaqueCube&&!asset.fluidCube)
  const [mesh]=pool.instances([{id:288,points:Int16Array.of(0,1,0,1,1,0),masks:Uint8Array.of(61,62)}],1,1,()=>asset.parts)
  assert.equal(mesh.geometry.index.count,60)
  assert.equal(mesh.material.side,T.FrontSide)
  assert.equal(mesh.material.transparent,alpha>0)
  assert.equal(mesh.material.depthWrite,alpha===0)
  mesh.dispose()
 }
 const pane=model('glass',0)
 pane.parts[0].elements[0].to[2]=2
 assert.equal((await pool.read('minecraft:glass_pane',pane)).glassCube,false)
 assert.equal((await pool.read('other:glass',model('other',0))).glassCube,false)
})

test('Cutout grass, flowers and thin crossed chains keep their actual faces and holes',async t=>{
 const pool=mock(t)
 const flat=(texture,tintindex)=>({
  parts:[{x:0,y:0,elements:[{from:[0,0,8],to:[16,16,8],faces:{north:{texture,tintindex},south:{texture,tintindex}}}]}],
  textures:{[texture]:image(0)}
 })
 const grass=await pool.read('minecraft:grass',flat('grass',0))
 const chain=await pool.read('minecraft:chain[axis=y]',flat('chain'))
 const flower=await pool.read('minecraft:poppy',flat('poppy'))
 for(const item of [grass,chain,flower]){
  assert.ok(!item.opaqueCube&&!item.glassCube)
  assert.equal(item.parts[0].geometry.index.count,12)
  assert.equal(item.parts[0].material.side,T.FrontSide)
  assert.ok(item.parts[0].material.alphaTest>0&&!item.parts[0].material.transparent)
 }
 assert.notEqual(grass.parts[0].geometry.attributes.color.getX(0),1)
 assert.equal(flower.parts[0].geometry.attributes.color.getX(0),1)
 assert.equal(vanillaTint('minecraft:vine[north=true]',0),vanillaTint('minecraft:oak_leaves',0))
 assert.notEqual(vanillaTint('minecraft:spruce_leaves',0),vanillaTint('minecraft:birch_leaves',0))
 assert.equal(vanillaTint('minecraft:grass',undefined),0xffffff)
 assert.equal(vanillaTint('other:grass',0),0xffffff)
})

test('Lower water and lava surfaces retain height and honour six-direction masks',async t=>{
 const pool=mock(t)
 for(const [name,h,alpha] of [['water',16*8/9,180],['bubble_column',16,180],['lava',16*2/9,255]]){
  const fluid=model(name,alpha,h)
  if(name!=='lava')for(const f of Object.values(fluid.parts[0].elements[0].faces))f.tintindex=0
  const asset=await pool.read('minecraft:'+name,fluid)
  assert.ok(asset.fluidCube&&!asset.opaqueCube&&!asset.glassCube)
  const [mesh]=pool.instances([{id:260,points:Int16Array.of(0,-1,0),masks:Uint8Array.of(8)}],0,0,()=>asset.parts)
  assert.equal(mesh.geometry.index.count,6)
  assert.ok(Math.abs(mesh.geometry.boundingBox.min.y-(h/16-1))<.0001)
  assert.equal(mesh.material.transparent,alpha!==255)
  assert.equal(mesh.geometry.attributes.color.getX(0)<1,alpha!==255)
  mesh.dispose()
 }
})
