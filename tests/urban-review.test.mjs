import test from 'node:test'
import assert from 'node:assert/strict'
import {bundle} from './bundle.mjs'
import {flatSite,complexSite,planningContext} from './fixtures/planning.mjs'
import {planningWorld} from './fixtures/planning-world.mjs'
import {openWorld} from '../world/index.cjs'

const {districtSpec,stageDistrict,watchSite,verifySite,surveySite,makeRoad,makeBuilding,sampling,fresh}=bundle(`
 export {sampling} from './mcp/map'
 export {fresh} from './src/model'
 export {districtSpec} from './src/urban/spec'
 export {stageDistrict} from './src/urban/stage'
 export {watchSite,verifySite} from './src/urban/evidence'
 export {surveySite} from './src/urban/survey'
 export {makeRoad,makeBuilding} from './engine/index.ts'
`)

test('底图复核使用原区块完整明细，同时间戳的单方块修改会使旧候选失效',async()=>{
 const s=complexSite(),ctx=planningContext(s),before=structuredClone(s.project)
 const spec=districtSpec(s.project,{area:s.area})
 const watched=watchSite(ctx)
 await surveySite(watched.ctx,spec)
 const evidence=watched.evidence()
 assert.equal(evidence.length,168)
 const coordinates=new Set(evidence.map(([x,z])=>[x,z].join()))
 for(let z=-6;z<=5;z++)for(let x=-7;x<=6;x++)assert.ok(coordinates.has([x,z].join()),'证据遗漏 '+[x,z])
 assert.equal(evidence.filter(([x,z])=>x>=-6&&x<=5&&z>=-5&&z<=4).length,120)
 await verifySite(ctx,evidence)
 const read=ctx.readChunks
 ctx.readChunks=async(coords,detail)=>{
  const data=await read(coords,detail)
  for(const chunk of data)if(chunk&&chunk.cx===0&&chunk.cz===0){
   assert.equal(chunk.timestamp,0)
   chunk.sections[7].blocks[4000]=0
  }
  return data
 }
 await assert.rejects(verifySite(ctx,evidence),/底图区块 \(0, 0\) 已变化/)
 await assert.rejects(watched.ctx.readChunks([[0,0]],true),/底图已变化/)
 assert.throws(watched.check,/底图已变化/)
 assert.deepEqual(s.project,before)
})

test('只复读本次规划的明细区块，拒绝离线、区块状态或方块实体变化，可撤销读取',async()=>{
 const s=complexSite(),ctx=planningContext(s),watch=watchSite(ctx)
 await watch.ctx.readChunks([[1,1],[2,3]],true)
 await watch.ctx.readChunks([[1,1]],true)
 const evidence=watch.evidence()
 assert.equal(evidence.length,2)
 await verifySite(ctx,evidence)
 const control=new AbortController()
 await assert.rejects(verifySite(ctx,evidence,{signal:control.signal,onProgress:()=>control.abort()}),{name:'AbortError'})
 ctx.readChunks=async(coords,detail)=>{
  assert.deepEqual(coords,[[1,1],[2,3]])
  const data=await s.readChunks(coords,detail)
  data[1].blockEntities.push({x:32,y:55,z:48,id:'minecraft:chest'})
  return data
 }
 await assert.rejects(verifySite(ctx,evidence),/2, 3/)
 ctx.readChunks=async(coords,detail)=>{
  const data=await s.readChunks(coords,detail)
  data[0]=structuredClone(data[1])
  Object.assign(data[0],{cx:1,cz:1})
  return data
 }
 await assert.rejects(verifySite(ctx,evidence),/1, 1/)
 ctx.world=undefined
 await assert.rejects(verifySite(ctx,evidence),/离线/)
})

test('平地无外部读取，快照更换、取消与版本不符均停止候选',async()=>{
 const s=flatSite(),ctx=planningContext(s),watch=watchSite(ctx)
 await surveySite(watch.ctx,districtSpec(s.project,{area:s.area}))
 assert.deepEqual(watch.evidence(),[])
 await verifySite(ctx,[])
 ctx.project={...ctx.project}
 assert.throws(watch.check,/变化/)
 await assert.rejects(verifySite(ctx,[[0,0,'unknown']]),/不一致/)
})

test('私有试算沿用现有材料、体积、世界及保护区限制，失败绝不发布部分对象',()=>{
 const s=flatSite(),ctx=planningContext(s),p=ctx.project,before=structuredClone(p)
 const spec=districtSpec(p,{area:s.area})
 const road=makeRoad('local-1',[{x:0,y:64,z:30},{x:40,y:64,z:30}])
 const a=stageDistrict(ctx,spec,[road],[])
 assert.notEqual(a.items[0].id,road.id)
 assert.deepEqual(a.items[0],{...road,id:a.ids[road.id]})
 assert.ok(a.batches[0].writes>0&&a.batches[0].estimated>0)
 assert.throws(()=>stageDistrict(ctx,spec,[road,makeBuilding('local-2',-30,64,0)],[]),/保护区/)
 assert.throws(()=>stageDistrict(ctx,spec,[road,road],[]),/编号重复/)
 assert.throws(()=>stageDistrict(ctx,spec,[road,makeBuilding('local-2',98,64,0)],[]),/选区/)
 assert.throws(()=>stageDistrict(ctx,{...spec,area:{...s.area,maxY:512}},[makeBuilding('local-2',0,310,0)],[]),/世界高度/)
 const invalid=[]
 stageDistrict(ctx,spec,[{...road,material:'unknown_mod:asphalt'}],invalid)
 assert.ok(invalid.some(i=>i.code==='MATERIAL'&&i.level==='error'&&i.message.includes('unknown_mod')))
 const tooLarge=[]
 const expensive=makeBuilding('huge',0,64,0,{width:200,depth:200,floors:12})
 assert.deepEqual(stageDistrict(ctx,spec,[expensive],tooLarge).items,[])
 assert.equal(tooLarge[0].code,'BUDGET')
 assert.deepEqual(p,before)
})

test('真实 Anvil 明细给出原版水面和建筑位置，刷新独立测试副本后作废旧底图',async t=>{
 const site=await planningWorld(t)
 const world=await openWorld(site.path)
 try{
  const {name,dataVersion,dimension}=world.info,project=fresh()
  project.world={name,dataVersion,dimension,path:'base'}
  const ctx=()=>sampling({project,world,signal:new AbortController().signal})
  const spec=districtSpec(project,{area:site.area,connections:site.connections})
  const watch=watchSite(ctx())
  const earlier=await surveySite(watch.ctx,spec)
  assert.equal(earlier.stats.unknown,0)
  assert.equal(earlier.stats.water,1)
  assert.equal(earlier.at(0,0).water,true)
  assert.equal(earlier.at(2,2).buffer,true)
  assert.equal(earlier.at(25,0).blocked,undefined)
  await world.invalidate()
  await verifySite(ctx(),watch.evidence())
  await site.replace()
  await world.invalidate()
  await assert.rejects(verifySite(ctx(),watch.evidence()),/底图区块/)
  const now=await surveySite(ctx(),spec)
  assert.match(now.at(25,0).blocked,/建筑/)
  assert.deepEqual(project.objects,[])
 }finally{await world.close()}
})
