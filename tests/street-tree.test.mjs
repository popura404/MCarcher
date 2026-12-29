import test from 'node:test'
import assert from 'node:assert/strict'
import {bundle} from './bundle.mjs'
import {estateSite,context} from './fixtures/estate.mjs'
import {medianSite} from './fixtures/median.mjs'
import {parkSite} from './fixtures/park.mjs'
import {waterfrontSite} from './fixtures/waterfront.mjs'

const {bounds,parseProject,serialize,initialView,planDistrict,replanDistrict,districtProject,treeSpecies,
 makeBuilding,makeRoad,gradedRoad,generate,compileBoxes}=bundle(`
 export {bounds,parseProject,serialize,initialView} from './src/model'
 export {planDistrict,replanDistrict} from './src/urban/plan'
 export {districtProject} from './src/urban/stage'
 export {treeSpecies} from './src/streets/tree'
 export {makeBuilding,makeRoad,gradedRoad,generate} from './engine/index.ts'
 export {compileBoxes} from './src/structure'
`)
const area={minX:-72,maxX:72,minZ:19,maxZ:79,minY:64,maxY:95}
const street={roadId:'public-south',density:100,palette:'camphor',heightRange:[9,9],crownRadius:1,
 allowCanopyOverWalk:false,furniture:true,minimumTrees:1}
const byId=(p,id)=>p.objects.find(o=>o.id===id)
const plan=(p,spec)=>planDistrict(context(p),spec)
const run=(p,b=area,s=street)=>plan(p,{area:b,street:s})
const save=p=>serialize(p,initialView())
function commit(p,c){
 assert.ok(c.ready,JSON.stringify(c.issues))
 return parseProject(save(districtProject(p,c)))
}
function cells(o){
 const positions=[]
 generate([o],(x,y,z,state)=>{
  positions.push([x,y,z])
  if(state.includes('_leaves'))assert.match(state,/persistent=true/)
 })
 return positions
}
const exchange=(p,id,palette,mode='street')=>{
 const r=(mode==='street'?p.streets:p.landscapes)[0]
 return plan(p,{area:r.area,[mode]:r.spec,tree:{id,palette}})
}
function oneChanged(p,q,id){
 assert.deepEqual(q.streets,p.streets)
 assert.deepEqual(q.landscapes,p.landscapes)
 assert.deepEqual(q.estates,p.estates)
 assert.equal(q.objects.length,p.objects.length)
 for(const o of p.objects)if(o.id!==id)assert.deepEqual(byId(q,o.id),o)
 const a=byId(p,id),b=byId(q,id)
 assert.notEqual(treeSpecies(a),treeSpecies(b))
 assert.notDeepEqual(a.template.palette,b.template.palette)
 assert.deepEqual(cells(b),cells(a))
}

for(const site of [parkSite,medianSite,waterfrontSite])test('C02 · '+site.name+' 单树原位换种后重开、复算与精确恢复',async()=>{
 const {project,area,landscape}=await site()
 const p=commit(project,await plan(project,{area,landscape}))
 const {id}=p.landscapes[0].links.find(l=>l.key.startsWith('tree-'))
 const old=treeSpecies(byId(p,id)),palette=old==='camphor'?'flame':'camphor'
 const turn=await exchange(p,id,palette,'landscape')
 assert.deepEqual(turn.diff.changed,[id])
 assert.deepEqual(turn.batches.flatMap(b=>b.ids),[id])
 const q=commit(p,turn)
 oneChanged(p,q,id)
 const again=await plan(q,{area,landscape})
 assert.ok(again.ready,JSON.stringify(again.issues))
 assert.deepEqual(again.batches,[])
 assert.deepEqual(again.diff.removed,[])
 assert.equal(treeSpecies(byId(commit(q,again),id)),palette)
 assert.deepEqual(commit(q,await exchange(q,id,old,'landscape')),p)
})

test('C02 · 两段合并统计，退让到路外的乔木和设施按单件包围盒回放',async()=>{
 const {project}=estateSite()
 const first=commit(project,await run(project,{...area,maxX:-1}))
 const second=await run(first,{...area,minX:0})
 const p=commit(first,second),record=p.streets[0]
 assert.deepEqual(record.area,area)
 assert.equal(second.street.trees,record.links.filter(l=>l.key.startsWith('tree-')).length)
 assert.equal(second.street.trees,18)
 for(const link of record.links){
  const o=byId(p,link.id),c=await run(p,bounds(o))
  assert.ok(c.ready,link.key)
  assert.deepEqual(c.batches,[],link.key)
  assert.deepEqual(c.street.removed,[],link.key)
 }
 const t=record.links.find(l=>l.key.startsWith('tree-'))
 const q=commit(p,await exchange(p,t.id,'banyan'))
 oneChanged(p,q,t.id)
 assert.deepEqual(commit(q,await exchange(q,t.id,'camphor')),p)
})

test('C02 · 拒绝错误归属、同时重种、锁定和手改，保留树冠穿楼不能确认',async()=>{
 const {project}=estateSite()
 const p=commit(project,await run(project))
 const links=p.streets[0].links
 const {id}=links.find(l=>l.key.startsWith('tree-')),tree={id,palette:'flame'}
 for(const bad of [links.find(l=>l.key.startsWith('lamp-')).id,'absent'])
  await assert.rejects(exchange(p,bad,'flame'))
 for(const patch of [{area:{...area,minX:0}},{street:{...street,seed:26}},{street:{...street,paving:'bricks'}}])
  await assert.rejects(plan(p,{area,street,tree,...patch}))
 const trial=await exchange(p,id,'flame')
 await assert.rejects(replanDistrict(context(p),trial,{street:{density:0}}))
 for(const changes of [{hidden:true},{locked:true},{manual:true},{name:'自定义名称'},{x:12}]){
  const q=structuredClone(p)
  Object.assign(byId(q,id),changes)
  await assert.rejects(exchange(q,id,'flame'))
 }
 const o=byId(p,id)
 Object.assign(o,{x:0,z:58,locked:true})
 p.objects.push(makeBuilding('house',2,64,58,{width:11,depth:11,floors:4}))
 const before=save(p),bad=await run(p)
 assert.equal(bad.ready,false)
 const conflict=bad.issues.find(i=>i.code==='TREE_BUILDING')
 assert.equal(conflict.id,id)
 assert.equal(conflict.point.x,2)
 assert.throws(()=>districtProject(p,bad))
 assert.equal(save(p),before)
})

test('C02 · 换种保留两份街道和两座公园的先后顺序，候选后锁树阻止提交',async()=>{
 for(const mode of ['street','landscape']){
  const garden=parkSite(),regular=mode==='street'
  const project=regular?estateSite().project:garden.project
  const region=regular?area:garden.area,settings=regular?street:garden.landscape
  const [road]=project.objects
  project.objects.push({...road,id:'second-road',points:road.points.map(q=>({...q,x:q.x+200}))})
  const first=commit(project,await plan(project,{area:region,[mode]:settings}))
  const other={...region,minX:region.minX+200,maxX:region.maxX+200}
  const spec=regular?{...street,roadId:'second-road'}:{...settings,targetId:'second-road',key:'second-park'}
  const p=commit(first,await plan(first,{area:other,[mode]:spec}))
  const records=regular?p.streets:p.landscapes
  assert.equal(records.length,2)
  const {id}=records[0].links.find(l=>l.key.startsWith('tree-'))
  const palette=treeSpecies(byId(p,id))==='camphor'?'flame':'camphor'
  const changed=await exchange(p,id,palette,mode)
  oneChanged(p,commit(p,changed),id)
  byId(p,id).locked=true
  assert.throws(()=>districtProject(p,changed),/变化/)
  await assert.rejects(exchange(p,id,palette,mode),/锁定/)
 }
})

test('C02 · 既有乔木上方新增桥面或树池下方被挖空时禁止换种',async()=>{
 const {project}=estateSite(),p=commit(project,await run(project))
 const {id}=p.streets[0].links.find(l=>l.key.startsWith('tree-'))
 const occupied=cells(byId(p,id)),[x,y,z]=occupied.find(([,h])=>h===64)
 const [,top,t]=occupied.find(([,h])=>h===73)
 const bridge=gradedRoad('bridge',[-60,60].map(d=>({x:x+d,y:top,z:t})),'L1',
  {lamps:false,layer:1,spans:[{kind:'bridge',from:0,to:120,keepWater:true,pierSpacing:15}]})
 const hole=compileBoxes('hole',{x,y:y-1,z},'挖空',[[0,0,0,0,0,0,'minecraft:air']],{cells:0,volume:0,writes:0})
 for(const [extra,level] of [[bridge,top],[hole,y-1]]){
  const q={...p,objects:[...p.objects,extra]}
  const result=await exchange(q,id,'banyan')
  assert.equal(result.ready,false)
  assert.equal(result.issues.find(i=>i.code==='TREE_SITE')?.point.y,level)
  assert.throws(()=>districtProject(q,result))
 }
})

test('C02 · 百格街面与双门院落，换树、局部改种、移门八格、恢复种子不改远端资产',async()=>{
 const {project,road,spec}=estateSite()
 const site={...spec.area,minX:-72,maxX:72,minZ:-55,maxZ:75}
 const fixture=(id,x,z,Z,Y,state)=>compileBoxes(id,{x,y:64,z},id,
  [[0,Y?1:0,0,0,Y,Z,'minecraft:'+state]],{cells:0,volume:0,writes:0})
 project.objects=[makeRoad(road.id,[-50,49].map(x=>({x,y:64,z:46})),{width:7,sidewalk:3,lamps:false}),
  ...[-28,0,27].map((x,i)=>fixture('lamp-'+i,x,53,0,5,'sea_lantern')),
  ...[-2,0,2].map((x,i)=>fixture('stripe-'+i,x,43,6,0,'white_concrete'))]
 spec.estate.gates.push({...spec.estate.gates[0],key:'second',offset:19})
 const homes=commit(project,await plan(project,spec))
 const p=commit(homes,await run(homes,site,{roadId:road.id,density:82,seed:1997}))
 const [record]=p.streets
 // The changed entrance is at X 0..8. Allow its neighbours to react
 // when the entire site is explicitly replanted, but not the far strip.
 const left=record.links.filter(l=>bounds(byId(p,l.id)).maxX< -25)
 assert.ok(left.length>=5)
 const {id}=left.find(l=>l.key.startsWith('tree-')&&l.key.includes('-yard-'))
 const palette=treeSpecies(byId(p,id))==='flame'?'camphor':'flame'
 const q=commit(p,await exchange(p,id,palette))
 oneChanged(p,q,id)
 const changed=await run(q,{...site,minX:16},{...record.spec,density:40,seed:258})
 assert.ok(changed.diff.removed.length)
 const partial=commit(q,changed)
 for(const o of q.objects)if(bounds(o).minX<16)assert.deepEqual(byId(partial,o.id),o)
 const prior=await plan(partial,{area:spec.area,revisit:partial.estates[0].groups[0][0]})
 const moved=await replanDistrict(context(partial),prior,{estate:{gateOffset:56}})
 assert.equal(moved.access.passed,6)
 const next=commit(partial,moved)
 const affected=new Set([...moved.diff.changed,...moved.diff.removed])
 for(const o of partial.objects)if(!affected.has(o.id))assert.deepEqual(byId(next,o.id),o)
 const restored=commit(next,await run(next,site,record.spec))
 for(const l of left){
  assert.deepEqual(restored.streets[0].links.find(q=>q.id===l.id),l)
  assert.deepEqual(byId(restored,l.id),byId(q,l.id))
 }
 for(const o of homes.objects)if(o.kind==='building'||o.kind==='road')assert.deepEqual(byId(restored,o.id),o)
 assert.equal(treeSpecies(byId(restored,id)),palette)
 assert.deepEqual((await run(restored,site,record.spec)).batches,[])
})
