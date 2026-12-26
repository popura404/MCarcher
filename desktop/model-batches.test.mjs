import {test} from 'node:test'
import assert from 'node:assert/strict'
import {buildSync} from 'esbuild'
import {fileURLToPath} from 'node:url'
import {createRequire} from 'node:module'
import vm from 'node:vm'
import * as T from 'three'

const root=fileURLToPath(new URL('../',import.meta.url))
const {outputFiles}=buildSync({stdin:{contents:"export * from './src/model-batches';export {batches} from './src/model-view'",loader:'ts',resolveDir:root},
 platform:'node',target:'node22',format:'cjs',external:['three'],bundle:true,write:false})
const mod={exports:{}}
vm.compileFunction(outputFiles[0].text,['exports','module','require'])(mod.exports,mod,createRequire(import.meta.url))
const {ModelBatches,batches}=mod.exports
const dirs=['north','south','east','west','up','down']
function cube(tex='mod:tile',to=[16,16,16],y=0){
 const faces=Object.fromEntries(dirs.map(side=>[side,{texture:tex}]))
 const parts=[{x:0,y,elements:[{from:[0,0,0],to,faces}]}]
 return {parts,textures:{}}
}
test('UV-locked quarter turns project a partial box onto world-aligned faces on both axes',()=>{
 for(const x of [0,90,180,270])for(const y of [0,90,180,270]){
  const model=cube('tile',[11,8,7],y)
  model.parts[0].elements[0].from=[3,2,1]
  Object.assign(model.parts[0],{x,uvlock:true})
  const {pos,uv}=batches(model.parts).get('tile')
  for(let i=0;i<36;i+=6){
   const a=new T.Vector3().fromArray(pos,i*3)
   const b=new T.Vector3().fromArray(pos,i*3+3)
   const c=new T.Vector3().fromArray(pos,i*3+6)
   const n=b.sub(a).cross(c.sub(a)).normalize().round()
   for(let j=i;j<i+6;j++){
    const [X,Y,Z]=pos.slice(j*3,j*3+3).map(v=>Math.round(v)/16)
    const projected=n.z<0?[1-X,Y]:n.z>0?[X,Y]:n.x>0?[1-Z,Y]:n.x<0?[Z,Y]:n.y>0?[X,1-Z]:[X,Z]
    assert.deepEqual(uv.slice(j*2,j*2+2),projected)
   }
  }
 }
})
test('Opaque rotated cubes cull masked world faces and preserve the picked block after merging',async()=>{
 const pool=new ModelBatches(),a=await pool.read('mod:a',cube()),b=await pool.read('mod:b',cube('mod:other',undefined,90))
 assert.ok(a.opaqueCube&&b.opaqueCube)
 const layers=[{id:256,points:Int16Array.from([1,-10,3,1,-11,3]),masks:Uint8Array.from([8,0])},
  {id:270,points:Int16Array.from([2,-10,3]),masks:Uint8Array.from([8|2])}]
 const meshes=pool.instances(layers,2,3,id=>id===256?a.parts:b.parts)
 assert.equal(meshes.length,1)
 const mesh=meshes[0]
 assert.equal(mesh.geometry.index.count,3*6)
 assert.ok(mesh.userData.bytes>64)
 mesh.updateMatrixWorld()
 const ray=new T.Raycaster(new T.Vector3(34.5,1,51.5),new T.Vector3(0,-1,0))
 const hit=ray.intersectObject(mesh,false)[0]
 assert.deepEqual(hit.face.normal.toArray().map(Math.abs),[0,1,0])
 const m=new T.Matrix4()
 mesh.userData.anchor(hit.faceIndex,m)
 assert.deepEqual(new T.Vector3().setFromMatrixPosition(m).toArray(),[2,-10,3])
 pool.release(a.parts)
 assert.ok(pool.bytes>=a.bytes)
 let disposed=false
 mesh.geometry.addEventListener('dispose',()=>{disposed=true})
 mesh.dispose()
 assert.ok(disposed)
 pool.reset()
 assert.equal(pool.bytes,0)
})

test('Slabs keep their precise geometry and high repetition uses one instance buffer',async()=>{
 const pool=new ModelBatches(),slab=await pool.read('mod:slab',cube('missing:tex',[16,16,4],90))
 assert.equal(slab.opaqueCube,false)
 assert.equal(slab.untextured,true)
 assert.equal(slab.cost,12)
 const points=new Int16Array(300)
 const [mesh]=pool.instances([{id:4096,points}],-2,1,()=>slab.parts)
 assert.equal(mesh.geometry,slab.parts[0].geometry)
 assert.equal(mesh.count,100)
 assert.equal(mesh.userData.bytes,6400)
 assert.deepEqual(mesh.geometry.boundingBox.min.toArray(),[.75,0,0])
 assert.deepEqual(mesh.geometry.boundingBox.max.toArray(),[1,1,1])
 mesh.dispose();pool.reset()
 assert.equal(pool.bytes,0)
})

// Minimal bitmap/canvas stand-ins exercise resource ownership in Node without
// depending on a browser, a network connection or a Minecraft installation.
function images(t){
 const original={document:globalThis.document,createImageBitmap:globalThis.createImageBitmap}
 const calls=[],closed=[]
 t.after(()=>{for(const [key,v] of Object.entries(original))if(v===undefined)delete globalThis[key];else globalThis[key]=v})
 globalThis.createImageBitmap=async(blob,...args)=>{
  const [opacity]=new Uint8Array(await blob.arrayBuffer())
  calls.push(args)
  return {width:16,height:16,opacity,close:()=>closed.push(opacity)}
 }
 globalThis.document={createElement(){
  let opacity=0
  return {getContext(){return {canvas:this,clearRect(){},drawImage(img){opacity=img.opacity},
   getImageData(){return {data:Uint8ClampedArray.from([0,0,0,opacity])}}}}}
 }}
 return {calls,closed}
}
test('Concurrent rotations share decoded animation frames, layers and atlas pages; a released slot stays pinned',async t=>{
 const {calls,closed}=images(t)
 const pool=new ModelBatches()
 const a=cube('town:a'),b=cube('town:b')
 a.frames={'town:a':{x:0,y:16,width:16,height:16}}
 a.textures['town:a']=new Uint8Array([255]);b.textures['town:b']=new Uint8Array([255])
 a.parts[0].elements[0].faces.up.texture='town:b'
 a.textures['town:b']=b.textures['town:b']
 const [one,two,three]=await Promise.all([pool.read('town:a',a),pool.read('town:b',b),pool.read('town:a[facing=east]',a)])
 assert.equal(calls.length,2)
 assert.deepEqual(calls[0].slice(0,4),[0,16,16,16])
 assert.equal(closed.length,2)
 assert.equal(one.parts.length,1)
 assert.equal(one.parts[0].material,two.parts[0].material)
 assert.equal(one.parts[0].material.map.mipmaps.length,5)
 const coords=two.parts[0].geometry.attributes.uv.array
 for(let i=0;i<coords.length;i+=2){
  assert.ok(coords[i]>1/32&&coords[i]<2/32)
  assert.ok(coords[i+1]>0&&coords[i+1]<1/32)
 }
 const shader={vertexShader:'#include <uv_pars_vertex>',fragmentShader:'#include <uv_pars_fragment>'}
 two.parts[0].material.onBeforeCompile(shader)
 for(const stage of Object.values(shader))assert.match(stage,/centroid varying vec2 vMapUv/)
 const [mesh]=pool.instances([{id:1,points:Int16Array.of(0,0,0)}],0,0,()=>one.parts)
 let disposed=0
 mesh.material.map.addEventListener('dispose',()=>disposed++)
 for(const a of [one,two,three])pool.release(a.parts)
 assert.equal(disposed,0)
 mesh.dispose()
 assert.equal(disposed,1)
 assert.equal(pool.bytes,0)
})
test('Alpha holes disable occlusion, translucent materials blend, repeating UVs remain unwrapped',async t=>{
 images(t)
 const pool=new ModelBatches()
 for(const alpha of [0,127,255]){
  const name='town:a'+alpha,m=cube(name)
  m.textures[name]=new Uint8Array([alpha])
  const asset=await pool.read(name,m)
  assert.equal(asset.parts[0].material.transparent,alpha===127)
  assert.equal(asset.opaqueCube,alpha===255)
 }
 const m=cube('tile')
 m.textures.tile=Uint8Array.of(255)
 m.parts[0].elements[0].faces.up.uv=[0,0,48,16]
 const repeated=await pool.read('town:repeat',m)
 assert.equal(repeated.parts[0].material.map.wrapS,T.RepeatWrapping)
 assert.equal(Math.max(...repeated.parts[0].geometry.attributes.uv.array),3)
 pool.reset()
 assert.equal(pool.bytes,0)
})
test('A reset during asynchronous decoding closes the bitmap and does not leak cached pages',async t=>{
 const {closed}=images(t),pool=new ModelBatches(),m=cube('tile')
 m.textures.tile=Uint8Array.of(255)
 const first=pool.read('town:reset',m)
 pool.reset()
 await assert.rejects(first,/会话已切换/)
 assert.equal(closed.length,1)
 assert.equal(pool.bytes,0)
})
