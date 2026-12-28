import test from 'node:test'
import assert from 'node:assert/strict'
import {bundle} from './bundle.mjs'
import {planningContext} from './fixtures/planning.mjs'
const {fresh,previewNature,acceptNature,compareReplacement,createGrid,makeBuilding}=bundle(`
 export {fresh} from './src/model'
 export {previewNature,acceptNature} from './src/terrain/plan'
 export {compareReplacement} from './src/terrain/replacement'
 export {createGrid} from './src/terrain/grid'
 export {makeBuilding} from './engine/index.ts'
`)
const area={minX:-32,minZ:-32,maxX:31,maxZ:31,minY:48,maxY:96}
const layer=(state,id='bedrock',thickness='base')=>({id,role:'rock',thickness,material:[{state,weight:1}]})
const recipe=(revision,...layers)=>({format:'mc-terrain-recipe-1',id:'deposit',revision,name:'山前剖面',seed:1997,layers})
const src=(revision=1,...layers)=>({kind:'heightmap',baseY:62,recipe:recipe(revision,...(layers.length?layers:[layer('minecraft:stone')])),
 field:{x:-32,z:-32,width:64,depth:64,min:64,max:65,invert:false,sourceWidth:64,sourceDepth:64,heights:new Uint16Array(4096)}})
const context=project=>planningContext({project})
async function site(){
 const p=context(fresh())
 const c=await previewNature(p,{area,spec:src()})
 assert.equal(c.ready,true)
 const s=await acceptNature(p,c)
 return {ctx:context(s),id:c.item.id}
}

test('配方换序和分段不产生虚假差异，实际材料变化按列及格数报告',async()=>{
 const {ctx,id}=await site()
 const same=src(2,layer('minecraft:stone','skin',1),layer('minecraft:stone','rock'))
 const c=await previewNature(ctx,{area,replaceId:id,spec:same})
 assert.equal(c.ready,true)
 assert.equal(c.replacement.changedBlocks,0)
 assert.equal(c.replacement.changedColumns,0)
 assert.equal(c.replacement.neighbourhood,0)
 assert.equal(c.replacement.recipeAfter,2)
 const d=await previewNature(ctx,{area,replaceId:id,spec:src(3,layer('minecraft:dirt'))})
 assert.equal(d.ready,true)
 assert.equal(d.replacement.changedBlocks,3*4096)
 assert.equal(d.replacement.changedColumns,4096)
 assert.equal(d.replacement.surfaceColumns,0)
 const v=structuredClone(d)
 v.replacement.changedBlocks=0
 await assert.rejects(acceptNature(ctx,v),/变化/)
})

test('重载一列跨负区块边界只复查邻域，远处建筑不触发入口巡检',async()=>{
 const {ctx,id}=await site()
 const p=ctx.project
 const house=makeBuilding('far-house',16,64,16,{style:'residential',width:17,depth:17})
 const named=context({...p,objects:[...p.objects,house]})
 const spec=src()
 spec.field.heights[31*64+31]=65535
 const c=await previewNature(named,{area,replaceId:id,spec})
 assert.equal(c.ready,true,JSON.stringify(c.stats.problems))
 const d=c.replacement
 assert.equal(d.changedColumns,1)
 assert.equal(d.surfaceColumns,1)
 assert.equal(d.changedBlocks,1)
 assert.deepEqual(d.first,{x:-1,y:65,z:-1})
 assert.equal(d.neighbourhood,9)
 assert.equal(d.entrances,0)
 assert.equal(d.foundations,0)
 const progress=[]
 const v=compareReplacement(createGrid(p,area),p.objects[0].nature,c.item.nature,{
  onProgress:(_,done,total)=>progress.push([done,total])
 })
 assert.deepEqual(progress,[[1,16],[16,16]])
 const box={minX:0,maxX:0,minZ:0,maxZ:0,minY:65,maxY:65}
 assert.equal(v.near(box,1),true)
 assert.equal(v.near(box,0),false)
 assert.equal(v.near({...box,minY:64,maxY:64},1),false)
})
