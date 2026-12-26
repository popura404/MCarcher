import {test} from 'node:test'
import assert from 'node:assert/strict'
import {buildSync} from 'esbuild'
import {fileURLToPath} from 'node:url'
import {createRequire} from 'node:module'
import vm from 'node:vm'

// Renderer dependencies live only in desktop/node_modules.
const root=fileURLToPath(new URL('../',import.meta.url))
function bundle(contents){
 const {outputFiles}=buildSync({stdin:{contents,loader:'ts',resolveDir:root},platform:'node',
  target:'node22',format:'cjs',external:['three'],bundle:true,write:false})
 const m={exports:{}}
 vm.compileFunction(outputFiles[0].text,['exports','module','require'])(m.exports,m,createRequire(import.meta.url))
 return m.exports
}
const {makeBuilding,makePrefab,partId,architecturalPart,drawing,FIRST_PART,FIRST_PANE}=bundle(
 "export * from './src/architecture-models';export * from './src/architecture-parts';export {makeBuilding,makePrefab} from './engine/index'")
const {dropAt,shiftPiece,placementIssue,blueprint,buildingPlan}=bundle(
 "export * from './src/fitout-edit';export {buildingPlan} from './engine/index';export {drawing as blueprint} from './src/building-drawing'")
test('Per-floor drafting preserves grip offset, orientation and size through movement and duplication',()=>{
 const b=makeBuilding('b',0,64,0,{style:'shop',width:25,depth:19,floors:3,rotation:270,split:false})
 const grab={from:{x:7,z:15},box:[5,1,15,8,2,15,'minecraft:bookshelf'],id:2,action:'move'}
 assert.deepEqual(dropAt(grab,{x:10,z:14}),shiftPiece(grab.box,3,-1))
 assert.deepEqual(dropAt({...grab,action:'duplicate'},{x:10,z:14},true),shiftPiece(grab.box,3,0))
 assert.deepEqual(dropAt({...grab,action:'paste'},{x:10,z:14}),shiftPiece(grab.box,5,-1))
 assert.deepEqual(dropAt({...grab,action:'paint'},{x:2,z:4}),[2,1,4,7,2,15,'minecraft:bookshelf'])
 assert.equal(placementIssue(b,1,grab.box),'')
 assert.match(placementIssue(b,1,shiftPiece(grab.box,-5,0)),/边界/)
 assert.match(placementIssue(b,1,shiftPiece(grab.box,15,-6)),/楼梯/)
 const {stairX,stairZ}=buildingPlan(b)
 const plan=blueprint({b,index:0,side:'front',roof:false}).plan
 for(let i=0;i<5;i++)assert.equal(plan.depths[stairX+plan.width*(stairZ+i)],5-i)
})
test('Parametric preview has independent model IDs, directional steps, halves and panes',()=>{
 assert.equal(FIRST_PART,65)
 assert.equal(partId('mod:oak_stairs'),0)
 assert.equal(partId('minecraft:spruce_stairs[shape=outer_left]'),0)
 assert.equal(partId('minecraft:stone_slab[type=double]'),0)
 assert.equal(partId('minecraft:oak_door[open=true]'),0)
 for(const [i,dir] of ['north','east','south','west'].entries()){
  const id=partId('minecraft:spruce_stairs[facing='+dir+']')
  assert.ok(id>=FIRST_PART&&id<FIRST_PANE)
  assert.equal(id,partId('minecraft:spruce_stairs[facing='+dir+',half=bottom,shape=straight,waterlogged=false]'))
  const [x,y,z,X,Y,Z]=drawing(id).boxes[1]
  assert.deepEqual([x,y,z,X,Y,Z],[
   [0,8,0,16,16,8],[8,8,0,16,16,16],[0,8,8,16,16,16],[0,8,0,8,16,16]
  ][i])
  assert.equal(drawing(partId('minecraft:oak_stairs[facing='+dir+',half=top]')).boxes[1][1],0)
 }
 assert.equal(drawing(partId('minecraft:birch_slab[type=top]')).boxes[0][1],8)
 for(let id=FIRST_PART;id<256;id++){
  const mesh=architecturalPart(id)
  if(!mesh)continue
  assert.equal(architecturalPart(id),mesh)
  assert.equal(mesh.material.transparent,id>=FIRST_PANE)
  assert.equal(mesh.material.depthWrite,id<FIRST_PANE)
  const {geometry:g}=mesh
  g.computeBoundingBox()
  assert.ok(g.boundingBox.min.toArray().every(v=>v>=0))
  assert.ok(g.boundingBox.max.toArray().every(v=>v<=1))
  assert.equal(g.index.count/3,id>=FIRST_PANE?2:drawing(id).triangles)
  if(id>=FIRST_PANE){
   const face=(id-FIRST_PANE)%6,n=[0,0,0];n[face>>1]=face&1?1:-1
   assert.deepEqual([...g.getAttribute('normal').array.slice(0,3)].map(v=>v||0),n)
  }
 }
})
function testWorker(){
 const before=globalThis.self
 let result,handler
 globalThis.self={postMessage(data){result=data}}
 try{
  bundle("import './src/render-worker'")
  handler=globalThis.self.onmessage
  return (items,x=0,options={})=>{
   const old=globalThis.self
   globalThis.self={postMessage(data){result=data}}
   try{
    handler({data:{type:'scene',patch:{reset:items},original:false,ground:14,cut:null,zones:[],...options}})
    handler({data:{cx:x,cz:0,chunk:null,mesh:true,version:1,empty:false,...options}})
    assert.equal(result.error,undefined)
    return result
   }finally{globalThis.self=old}
  }
 }finally{globalThis.self=before}
}

test('Transparent interior faces are culled across chunk and Y-section seams, edits override parts',()=>{
 const render=testWorker()
 const b=makeBuilding('a',4,14,0,{style:'shop',width:21,depth:19,split:false,floors:1,furnished:false,
   floorPlans:{0:{details:[[11,1,7,12,2,7,'minecraft:tinted_glass']]}}})
 const glass=partId('minecraft:tinted_glass')
 function faces(data){
  return data.layers.filter(g=>g.id>=glass).flatMap(g=>{
   const xyz=[]
   for(let i=0;i<g.points.length;i+=3)xyz.push([g.id-glass,...g.points.slice(i,i+3)])
   return xyz
  })
 }
 const left=render([b]),right=render([b],1)
 // Four outward faces on the top block, three below it against the floor.
 assert.equal(faces(left).length,7)
 assert.equal(faces(right).length,7)
 assert.equal(faces(left).some(([face])=>face===1),false)
 assert.equal(faces(right).some(([face])=>face===0),false)
 assert.equal(faces(left).some(([face,x,y])=>face===3&&y===15||face===2&&y===16),false)
 assert.equal(faces(render([b],0,{cut:15})).length,4)
 assert.equal(faces(render([b],1,{original:true})).length,0)
 assert.deepEqual(render([b],1,{mesh:false}).top,right.top)
 const template={name:'override',width:1,height:1,depth:1,palette:['minecraft:stone'],blocks:[0,0],warnings:[]}
 const cover=makePrefab('c',15,15,7,template,{})
 assert.equal(faces(render([b,cover])).some(([,x,y])=>y===15),false)
 assert.equal(render([{...cover,template:{...template,palette:['minecraft:glass']}}]).layers.length,0)
})
test('Repeated furniture draws stay within each chunk budget and do not change map colors',()=>{
 const render=testWorker()
 const b=makeBuilding('b',-1,-55,-1,{style:'shop',width:32,depth:34,floors:48,facade:'frame',use:'office',finish:'industrial'})
 const map=render([b],0,{mesh:false}),detailed=render([b])
 let pane=0,solid=0
 for(const {id,points} of detailed.layers){
  if(id>=FIRST_PANE)pane+=points.length/3
  else solid+=drawing(id).triangles*points.length/3
 }
 assert.ok(solid>1000&&solid<=20000)
 assert.ok(pane<=3072)
 assert.ok(detailed.layers.length<=56)
 assert.deepEqual(map.top,detailed.top)
 assert.deepEqual(map.rgb,detailed.rgb)
 assert.equal(map.layers,undefined)
})

test('Only stale picker hints retry the main model of a multiblock',async t=>{
 const {pickerModel}=bundle("export {pickerModel} from './src/model-view'")
 const id='demo:door',lower=id+'[half=lower]',hints={[id]:lower}
 const prev=globalThis.window,requests=[]
 t.after(()=>{if(prev===undefined)delete globalThis.window;else globalThis.window=prev})
 globalThis.window={studio:{async call(op,{state}){
  assert.equal(op,'blockModel')
  requests.push(state)
  return {invisible:state===lower}
 }}}
 assert.equal((await pickerModel(id,hints)).invisible,false)
 assert.deepEqual(requests.splice(0),[lower,id])
 assert.equal((await pickerModel(lower,hints)).invisible,true)
 assert.equal((await pickerModel(lower)).invisible,true)
 assert.deepEqual(requests,[lower,lower])
})

test('A missing base-game texture keeps the rotated slab mesh and its real thickness',async t=>{
 const {Decorations,previewState}=bundle("export {Decorations} from './src/decorations';export {previewState} from './src/model-view'")
 const bare='yuushya:half_slab_oak_planks',stack=bare+'[other=bottom,type=bottom]'
 const hints={[bare]:stack}
 assert.equal(previewState(bare,hints),bare+'[other=none,type=bottom]')
 assert.equal(previewState(stack,hints),stack)
 assert.equal(previewState('other:unit',{'other:unit':'other:unit[other=bottom,type=bottom]'}),'other:unit[other=bottom,type=bottom]')
 const faces=Object.fromEntries(['up','down','north','south','east','west'].map(side=>[side,{texture:'minecraft:block/oak_planks'}]))
 const state='yuushya:half_side_slab_oak_planks[facing=east]'
 const prev=globalThis.window,models=new Decorations()
 t.after(()=>{models.reset();if(prev===undefined)delete globalThis.window;else globalThis.window=prev})
 globalThis.window={setTimeout,studio:{async call(op,req){
  assert.equal(op,'blockModel')
  assert.equal(req.state,state)
  return {parts:[{x:0,y:90,elements:[{from:[0,0,0],to:[16,16,4],faces}]}],textures:{},warnings:[]}
 }}}
 models.start([])
 const definitions=await new Promise(resolve=>{models.onLoaded=resolve;models.request([state])})
 assert.equal(definitions.length,1)
 assert.equal(models.failed,0)
 assert.equal(models.untextured,1)
 const [mesh]=models.instances([{id:definitions[0].index,points:new Int16Array([0,65,0])}],0,0)
 assert.equal(mesh.material.map,null)
 assert.deepEqual(mesh.geometry.boundingBox.min.toArray(),[.75,0,0])
 assert.deepEqual(mesh.geometry.boundingBox.max.toArray(),[1,1,1])
 mesh.dispose()
})
