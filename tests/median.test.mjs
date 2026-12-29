import test from 'node:test'
import assert from 'node:assert/strict'
import {bundle} from './bundle.mjs'
import {medianSite} from './fixtures/median.mjs'
import {context} from './fixtures/estate.mjs'

const {plantMedian,slotKey,gradedRoad,gradedCells,makeRoad,generate,bounds,compileBoxes,districtRoadAccess}=bundle(`
 export {plantMedian} from './src/streets/median'
 export {slotKey} from './src/streets/plant'
 export {gradedRoad,gradedCells,makeRoad,generate} from './engine/index.ts'
 export {bounds} from './src/model'
 export {compileBoxes} from './src/structure'
 export {districtRoadAccess} from './src/district-sample'
`)
const {project,landscape,area}=medianSite(),[road]=project.objects
const p=(x,z,y=64)=>({x,y,z})
const lane=width=>({kind:'lane',width})
const green=width=>({kind:'green',width})
const median=(width,options={},points=road.points)=>gradedRoad(road.id,points,'L2',{
 section:[lane(8),green(width),lane(8)],lamps:false,...options
})
const plan=(objects,options={},region=area,keep=new Map(),zones=[])=>plantMedian(
 {...project,objects,zones},{...landscape,...options},region,keep)
const columns=items=>{
 const cells=[]
 generate(items,(x,y,z,state)=>cells.push({x,y,z,state}))
 return cells
}
function originalSurface(items){
 let owner
 const support=new Map(),roles=new Map()
 const emit=(x,y,z,state)=>{if(y===64)support.set([x,z].join(),[owner,state])}
 emit.source=id=>owner=id
 emit.roadSurface=s=>roles.set([s.x,s.z].join(),s)
 generate(items,emit)
 return {support,roles}
}
function verify(roads,result){
 const objects=[...roads,...result.items],before=originalSurface(roads)
 assert.deepEqual(originalSurface(objects),before)
 const byId=new Map(roads.map(r=>[r.id,r]))
 const cells=columns(result.items)
 assert.ok(cells.length)
 assert.equal(new Set(result.items.map(o=>slotKey(o.id))).size,result.items.length)
 for(const {x,y,z,state} of cells){
  assert.ok(y>64)
  const s=before.roles.get([x,z].join())
  assert.equal(s.roadId,road.id)
  assert.equal(s.cell.kind,'green')
  assert.equal(s.cell.structure,'ground')
  assert.ok(!s.cell.junction&&!s.cell.crossing&&!s.cell.lamp)
  assert.notEqual(districtRoadAccess(s,byId),'target')
  if(state.includes('_leaves'))assert.match(state,/persistent=true/)
 }
 return cells
}

test('中央绿带保留完整路面与归属，变窄处改种灌木，斑马线及退让范围留空',()=>{
 const before=structuredClone(project),result=plan([road])
 assert.deepEqual(project,before)
 assert.ok(result.trees&&result.shrubs)
 assert.equal(result.furniture,0)
 assert.equal(result.target,result.trees+result.skipped.length)
 assert.ok(result.skipped.some(q=>q.reason.includes('过街')))
 assert.ok(result.skipped.some(q=>q.reason.includes('绿带过窄')))
 const cells=verify([road],result)
 assert.ok(cells.every(c=>Math.abs(c.x+32)>6))
 const thin=cells.filter(c=>c.x>=-8&&c.x<19)
 assert.ok(thin.length)
 assert.ok(thin.every(c=>c.y===65&&c.z===0&&c.state.includes('azalea_leaves')))
})

test('斜向、反向及偶数断面检查实际 green，而非道路中心线',()=>{
 const region={...area,minZ:-72,maxZ:72}
 for(const points of [[p(-52,-52),p(52,52)],[p(52,52),p(-52,-52)],[p(0,52),p(0,-52)]]){
  for(const width of [1,2,6]){
   const r=median(width,{section:[lane(5),green(width),lane(11)]},points)
   const result=plan([r],{},region)
   if(width<5)assert.equal(result.trees,0)
   else assert.ok(result.trees>0)
   verify([r],result)
  }
 }
})

test('侧绿带、硬隔离带、不承重带、隐藏道路和非机动车道路不可冒充中央绿带',()=>{
 for(const invalid of [
  makeRoad(road.id,road.points),{...road,hidden:true},
  median(5,{vehicles:false}),median(5,{section:[green(5),lane(7),lane(7),green(5)]}),
  median(5,{section:[lane(8),{kind:'median',width:5},lane(8)]}),
  median(5,{section:[lane(8),{...green(5),material:'minecraft:water'},lane(8)]}),
  median(5,{},[p(-72,0,68),p(72,0,68)])
 ])assert.throws(()=>plan([invalid]),/中央绿带|green/)
})

test('交叉路、桥头、隧道、坡道、独立桥墩和内部端口均须退让',()=>{
 const target=median(7)
 for(const other of [
  makeRoad('side',[p(0,-48),p(0,48)]),
  gradedRoad('over',[p(0,-48,72),p(0,48,72)],'L3',{layer:1,spans:[{kind:'bridge',from:0,to:96}]})
 ]){
  const items=[target,other]
  const cells=verify(items,plan(items))
  const cross=gradedCells([other]).filter(c=>Math.abs(c.z)<=4)
  assert.ok(cells.every(c=>cross.every(d=>Math.abs(d.x-c.x)>landscape.setback)))
 }
 const spans=[{kind:'bridge',from:20,to:32},{kind:'tunnel',from:60,to:75},{kind:'ramp',from:92,to:106}]
 const r=median(7,{spans,ports:[{...p(-24,0),id:'internal',layer:0}]})
 r.network.works=[{x:49,z:0,lo:65,hi:73,state:'minecraft:stone',role:'pier'}]
 for(const c of verify([r],plan([r]))){
  assert.ok(Math.abs(c.x+24)>5&&Math.abs(c.x-49)>5)
  assert.ok(spans.every(s=>c.x+72<s.from-5||c.x+72>=s.to+5))
 }
 const crossing=median(7,{},[p(-56,-56),p(56,56),p(-56,56),p(56,-56)])
 const result=plan([crossing],{},{...area,minZ:-80,maxZ:80})
 assert.ok(verify([crossing],result).every(c=>Math.max(Math.abs(c.x),Math.abs(c.z))>10))
})

test('保留槽位、手工图层、保护区和高空障碍不被覆盖，远端树型保持一致',()=>{
 const all=plan([road]),saved=all.items.find(o=>o.id.startsWith('bush-'))
 const fixed={...saved,locked:true,id:'kept'}
 const keep=new Map([[slotKey(saved.id),fixed]])
 const manual={...compileBoxes('manual',p(0,0,0),'手工构件',[
  [22,64,-5,30,64,5,'minecraft:moss_block']
 ],{cells:0,volume:0,writes:0}),manual:true}
 const zone={minX:34,maxX:50,minY:65,maxY:80,minZ:-5,maxZ:5}
 const protectedResult=plan([road,manual,fixed],{},area,keep,[zone])
 assert.ok(!protectedResult.items.some(o=>slotKey(o.id)===slotKey(saved.id)))
 assert.ok(columns(protectedResult.items).every(c=>(c.x<22||c.x>30)&&(c.x<34||c.x>50)))
 const far=o=>bounds(o).maxX< -15
 assert.deepEqual(protectedResult.items.filter(far),all.items.filter(o=>o!==saved&&far(o)))
 const high={...zone,minX:-72,maxX:72,minY:69,maxY:84}
 const low=plan([road],{},area,new Map(),[high])
 assert.ok(low.shrubs>0&&low.trees===0)
 assert.ok(columns(low.items).every(c=>c.y<69))
 assert.deepEqual(plan([road]),all)
 assert.equal(plan([road],{density:0}).items.length,0)
})

test('保留数量计入上限，不扫描无限大选区或整条远途道路，取消检查立即退出',()=>{
 const [o]=plan([road]).items
 const kept=new Map(Array.from({length:511},(_,i)=>['tree-fixed-'+i,{...o,id:'fixed-'+i,z:999}]))
 const capped=plan([road],{},area,kept)
 assert.equal(capped.items.length,1)
 assert.ok(capped.skipped.some(q=>q.reason.includes('上限')))
 const long=median(5,{},[p(-2000000,0),p(2000000,0)])
 assert.ok(plan([long]).trees>0)
 assert.throws(()=>plan([long],{},{...area,maxX:2000001}),/预算/)
 assert.throws(()=>plantMedian(project,landscape,area,new Map(),AbortSignal.abort()),{name:'AbortError'})
})

test('中央带应用和重开后按原键复种，手工与锁定物件不随密度清零删除',async()=>{
 const {planDistrict,districtProject,parseProject,serialize,initialView}=bundle(`
  export {planDistrict} from './src/urban/plan'
  export {districtProject} from './src/urban/stage'
  export {parseProject,serialize,initialView} from './src/model'
 `)
 const run=(p,density=100)=>planDistrict(context(p),{area,landscape:{...landscape,density}})
 const first=await run(project)
 assert.ok(first.ready,JSON.stringify(first.issues))
 const opened=parseProject(serialize(districtProject(project,first),initialView()))
 const again=await run(opened)
 assert.ok(again.ready,JSON.stringify(again.issues))
 assert.equal(again.batches.length,0)
 assert.deepEqual(again.landscape.record.links,opened.landscapes[0].links)
 const fixed=opened.objects.filter(o=>o.kind==='prefab').slice(0,2)
 fixed[0].locked=true
 fixed[1].name='手工调整的树木'
 const sparse=await run(opened,0)
 assert.ok(sparse.ready,JSON.stringify(sparse.issues))
 const reduced=districtProject(opened,sparse)
 assert.deepEqual(reduced.objects,[opened.objects[0],...fixed])
})
