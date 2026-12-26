import {bundle} from './bundle.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
const {fresh,initialView,serialize,parseProject,summary,surfaceContext,loadCatalog,baseBlocks}=bundle("export * from './src/model';export * from './src/registry';export * from './src/planner';export * from './src/ai-context'")
const entry=(id)=>({id,properties:{},defaultState:id,blockEntity:false})
const cone={id:'pack:trafficcone',properties:{wet:['false','true']},defaultState:'pack:trafficcone[wet=false]',blockEntity:false}
const named={blocks:[cone],names:{[cone.id]:'路障锥'},terms:{[cone.id]:['锥桶']},sources:['E:/local/pack.jar'],aliases:[cone.id],hints:{[cone.id]:cone.defaultState}}
function parse(catalog){
 const p={...fresh(),catalog}
 return parseProject(serialize(p,initialView()))
}
test('malformed embedded registry, sources and name indexes are rejected before editor state changes',()=>{
 assert.deepEqual(parse(named).catalog,named)
 for(const part of [{blocks:null},{sources:Array(65).fill('f')},{sources:[123]},{names:null},{aliases:'no'},{terms:{[cone.id]:'错误'}},{hints:{[cone.id]:{} }},{names:{unqualified:'模组'}}])assert.throws(()=>parse({...named,...part}),/工程/)
})
test('registered IDs require one default for every property and explicit block entity metadata',()=>{
 const load=blocks=>loadCatalog({format:'mc-map-catalog-1',dataVersion:3465,blocks})
 assert.equal(load(baseBlocks).size,1003)
 for(const part of [{blockEntity:undefined},{blockEntity:'false'},{properties:null},{properties:{}},{properties:{wet:['yes']}},{defaultState:cone.id},{id:'pack:wrong'}])assert.throws(()=>load([{...cone,...part}]))
 assert.throws(()=>load([cone,cone]),/重复/)
})
test('material context prioritizes entered IDs and Chinese aliases in a large real-size catalog',()=>{
 const blocks=[...baseBlocks,...Array.from({length:7200},(_,i)=>entry('pack:a_'+i)),entry('pack:asphalt'),cone,{...entry('pack:chest'),blockEntity:true},entry('pack:bench'),entry('pack:signal')]
 const p={...fresh(),catalog:{...named,blocks}}
 const materials=Object.fromEntries(blocks.map(b=>[b.id,b.id]))
 Object.assign(materials,named.names,{'pack:unregistered':'未注册方块','pack:bench':'D:/path/材料','pack:signal':'红绿灯'})
 const ctx=summary(p,{x:0,y:0,z:0},undefined,materials,'','沥青路两侧摆放锥桶、红绿灯，另外放 pack:a_7100。不要用 pack:unregistered 或 pack:chest。')
 assert(ctx.materials.length<=144)
 for(const s of [cone.id,'pack:asphalt','pack:a_7100','pack:signal','minecraft:stone'])assert(ctx.materials.includes(s),s)
 assert.equal(ctx.materialNames[cone.id],'路障锥');assert.equal(ctx.materialDefaults[cone.id],cone.defaultState)
 assert(!ctx.materials.includes('pack:chest')&&!ctx.materials.includes('pack:unregistered'))
 assert(!JSON.stringify(ctx).includes('D:/path'));assert(!JSON.stringify(ctx).includes('.jar'))
})
test('optional sparse surface summary respects selection, unknown data and negative coordinates',()=>{
 const center={x:-20,y:10,z:90}
 const all=surfaceContext(center,undefined,(x,z)=>x<0?undefined:z)
 assert.equal(all.elevation.length,9)
 assert.deepEqual(all.elevation[0],[null,null,null,null,null,null,42,42,42])
 const small=surfaceContext(center,{minX:-2,maxX:-2,minZ:5,maxZ:6},(x,z)=>x+z)
 assert.deepEqual(small.elevation,[[3],[4]])
})
