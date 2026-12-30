import './isolate-profile.cjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import {fileURLToPath} from 'node:url'
import {readPack} from '../world/pack-files.cjs'
import {bundle} from './bundle.mjs'
import {estateSite} from './fixtures/estate.mjs'
const api=bundle(`
 export {interpretDistrict} from './src/urban/intent'
 export {districtSpec} from './src/urban/spec'
 export {eraDefaults,estateRevision} from './src/estate/spec'
 export {setPacks} from './world/packs.cjs'
`)
const {project,spec}=estateSite()
const interpret=(base,text)=>api.interpretDistrict(project,text,base)
const custom={building:{floors:9},wall:{style:'hedge'},walk:{surface:'stone'}}
const prepare=fields=>api.districtSpec(project,{...spec,estate:{...spec.estate,...fields}})

test('D01 · 同年代、只改栋数、明确改层、切换保留围墙、恢复默认和缺失包',async t=>{
 const pack=await readPack(fileURLToPath(new URL('./fixtures/estate-pack/',import.meta.url)))
 api.setPacks([{...pack,origin:'local',enabled:true}])
 t.after(()=>api.setPacks([]))
 const generator={ref:'qingyin-residential/work-unit-1990s@1'}
 for(const base of [prepare({generator}),prepare({generator,...custom}),prepare({era:'factory',...custom})]){
  const original=structuredClone(base)
  for(const text of ['建6栋老厂区家属院，层数、围墙和铺装保持不变','规划6栋单位院','建六栋小区','职工家属院，拥挤度不变']){
   const answer=interpret(base,text)
   assert.deepEqual(answer.questions,[],text)
   assert.deepEqual(answer.spec.estate,base.estate)
  }
  const count=interpret(base,'建7栋老厂区家属院').spec
  assert.equal(count.counts.residential,7)
  assert.deepEqual(count.estate,base.estate)
  const floors=interpret(base,'职工家属院改成八层').spec.estate
  assert.deepEqual(floors,{...base.estate,building:{...base.estate.building,floors:8}})
  const next=interpret(base,'改成新区高层，保留围墙')
  assert.deepEqual(next.spec.estate.wall,base.estate.wall)
  assert.equal(next.spec.estate.building.floors,12)
  assert.deepEqual(next.spec.estate.generator,base.estate.generator)
  assert.match(next.summary,/层数/)
  const restored=interpret(base,'老厂区家属院恢复年代默认值').spec.estate
  for(const key of ['building','wall','walk','crowding'])assert.deepEqual(restored[key],api.eraDefaults.factory[key])
  assert.deepEqual(restored.generator,base.estate.generator)
  assert.deepEqual(api.estateRevision(base.estate,{era:'factory'},spec.area,6),base.estate)
  assert.deepEqual(api.estateRevision(base.estate,{era:'tower',eraMode:'keep'},spec.area,6),{...base.estate,era:'tower'})
  assert.deepEqual(api.estateRevision(base.estate,{era:'factory',eraMode:'reset'},spec.area,6),restored)
  assert.ok(interpret(base,'老厂区家属院，层数不变，改为十层').questions.length)
  assert.deepEqual(base,original)
 }
 const missing=prepare({generator,...custom})
 api.setPacks([])
 const result=interpret(missing,'建6栋单位院')
 assert.equal(result.spec,undefined)
 assert.match(result.questions.join(),/包|生成器/)
})
