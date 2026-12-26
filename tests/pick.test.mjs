import {bundle} from './bundle.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
const {sampleBlock,groundBlock,span,makePrefab,makeRoad,pt}=bundle("export * from './src/eyedropper';export * from './src/model';export {makeRoad,makePrefab} from './engine/index.ts'")
test('eyedropper reads only one designed block, respects manual edits and protected areas',async()=>{
 const p=pt(-17,64,-1),road=makeRoad('r',[pt(-1000,64,-1),pt(1000,64,-1)],{markings:false,material:'pack:asphalt'})
 const t={name:'paint',blocks:[0,0],width:1,height:1,depth:1,warnings:[],palette:['pack:bench[waterlogged=false,facing=east]']}
 const pen={...makePrefab('p',-17,64,-1,t),manual:true}
 let reads=0
 const base=async()=>{reads++;return groundBlock(64,64)}
 assert.equal(await sampleBlock(p,[road],[],base),'pack:asphalt')
 assert.equal(await sampleBlock(p,[pen,road],[],base),'pack:bench[facing=east,waterlogged=false]')
 assert.equal(reads,0)
 assert.equal(await sampleBlock(p,[pen,road],[span(p,p)],base),'minecraft:grass_block[snowy=false]')
 assert.equal(reads,1)
 await assert.rejects(()=>sampleBlock(p,[],[],async()=>'minecraft:cave_air'),/空气/)
})
