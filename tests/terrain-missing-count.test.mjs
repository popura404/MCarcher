import test from 'node:test'
import assert from 'node:assert/strict'
import {bundle} from './bundle.mjs'
import {planningContext} from './fixtures/planning.mjs'

const {fresh,previewNature,acceptNature,stageLayer,createGrid,natureBlock}=bundle(`
 export {fresh} from './src/model'
 export {previewNature,acceptNature} from './src/terrain/plan'
 export {stageLayer} from './src/terrain/stage'
 export {createGrid} from './src/terrain/grid'
 export {natureBlock} from './src/terrain/store'
`)

// Four columns across both chunk boundaries, Y60 through Y65 inclusive.
// Keep the optional content mod out of this isolated project's catalog.
const area={minX:-1,minZ:-1,maxX:0,maxZ:0,minY:50,maxY:80}
const band=axis=>'mcarcher_strata:banded_stone[axis='+axis+']'
const layer=(id,state,thickness='base')=>({id,role:'rock',material:[{state,weight:1}],thickness})
function heightmap(layers){
 return {kind:'heightmap',baseY:60,
  field:{x:-1,z:-1,width:2,depth:2,min:65,max:65,invert:false,sourceWidth:1,sourceDepth:1,heights:new Uint16Array([0])},
  recipe:{format:'mc-terrain-recipe-1',id:'profile',name:'短剖面',revision:1,seed:1997,layers}}
}
const context=()=>planningContext({project:fresh()})

test('T4/C7 · 缺失材料按实际格数汇总，单一材料与等效的逐格混合均为 24 格',async()=>{
 const ctx=context()
 const spec=heightmap([layer('single',band('z'))])
 for(const weights of [[1],[1,2]]){
  spec.recipe.layers[0].material=weights.map(weight=>({state:band('z'),weight}))
  const c=await previewNature(ctx,{area,spec})
  assert.equal(c.ready,false)
  assert.equal(c.report.copied,24)
  assert.equal(c.stats.problems.length,1)
  const [failure]=c.stats.problems
  assert.ok(failure.fatal&&failure.reason.includes(band('z')))
  assert.equal(failure.count,24)
  assert.deepEqual(failure.point,{x:-1,y:60,z:-1})
  await assert.rejects(acceptNature(ctx,c),/未通过检查/)
 }
 assert.deepEqual(ctx.project.objects,[])
})

test('T4/C7 · 按完整状态累计分散厚层，保留遮罩中的列不计入缺失数量',async()=>{
 const spec=heightmap([layer('upper',band('z'),2),layer('middle',band('x'),3),layer('lower',band('z'))])
 spec.preserve={width:2,depth:2,heights:new Uint16Array([1,0,0,0])}
 const c=await previewNature(context(),{area,spec})
 assert.equal(c.ready,false)
 assert.equal(c.report.protected,1)
 assert.equal(c.report.copied,18)
 assert.equal(c.stats.skipped,1)
 const problems=c.stats.problems.filter(p=>p.fatal)
 assert.equal(problems.length,2)
 for(const axis of ['z','x'])assert.equal(problems.find(p=>p.reason.includes(band(axis)))?.count,9)
 assert.equal(c.stats.problems.find(p=>!p.fatal)?.count,1)
})

test('T4 · 保留的未知快照状态按格告警，方块实体按格拦截',async()=>{
 const ctx=context()
 const snapshot=stageLayer(createGrid(ctx.project,area),{name:'未安装模组的原貌',
  operation:'snapshot',parameters:{kind:'snapshot',bounds:area},snapshot:true})
 snapshot.sink.fill(-1,0,60,65,band('x'))
 snapshot.sink.set(0,61,0,band('x'))
 const c=snapshot.finish()
 assert.equal(c.ready,true)
 assert.equal(c.stats.problems.length,1)
 assert.equal(c.stats.problems[0].fatal,false)
 assert.equal(c.stats.problems[0].count,7)
 for(let y=60;y<=65;y++)assert.equal(natureBlock(c.item,-1,y,0),band('x'))
 const blocked=await previewNature(ctx,{area,spec:heightmap([layer('entity','minecraft:chest')])})
 assert.equal(blocked.ready,false)
 assert.match(blocked.stats.problems[0].reason,/方块实体/)
 assert.equal(blocked.stats.problems[0].count,24)
})

test('T4 · 警告列表达到上限后，首个阻塞问题仍能累计后续同类材料',()=>{
 const spec=heightmap([layer('unknown',band('z'))])
 const {sink,finish}=stageLayer(createGrid(fresh(),area),{name:'问题上限',operation:spec.kind,parameters:spec})
 for(let i=0;i<128;i++)sink.issue('提示 '+i,{x:0,y:60,z:0},false)
 sink.fill(-1,-1,60,65,band('z'))
 sink.fill(0,0,62,64,band('z'))
 const c=finish()
 assert.equal(c.ready,false)
 assert.equal(c.stats.problems.length,128)
 const problem=c.stats.problems.find(p=>p.fatal)
 assert.equal(problem.count,9)
 assert.deepEqual(problem.point,{x:-1,y:60,z:-1})
})
