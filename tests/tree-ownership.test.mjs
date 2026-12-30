import test from 'node:test'
import assert from 'node:assert/strict'
import {bundle} from './bundle.mjs'
import {context,estateSite} from './fixtures/estate.mjs'
import {parkSite} from './fixtures/park.mjs'
import {medianSite} from './fixtures/median.mjs'
import {waterfrontSite} from './fixtures/waterfront.mjs'

const {initialView,parseProject,serialize,design,bounds,proposal,compileBoxes,planDistrict,replanDistrict,
 districtProject,generate,treeSpecies,auditTrees,needsTreeReview,reviewTreeChanges,treeReviewError}=bundle(`
 export {initialView,parseProject,serialize,design,bounds} from './src/model'
 export {proposal} from './src/planner'
 export {compileBoxes} from './src/structure'
 export {planDistrict,replanDistrict} from './src/urban/plan'
 export {districtProject} from './src/urban/stage'
 export {generate} from './engine/index.ts'
 export {treeSpecies} from './src/streets/tree'
 export * from './src/streets/tree-review'
`)
const area={minX:-72,maxX:72,minZ:19,maxZ:79,minY:64,maxY:95}
const street={roadId:'public-south',density:100,palette:'camphor',heightRange:[9,9],crownRadius:1,
 allowCanopyOverWalk:false,furniture:true,minimumTrees:1}
const run=(p,s)=>planDistrict(context(p),s)
const byId=(p,id)=>p.objects.find(o=>o.id===id)
const commit=(p,c)=>{
 assert.ok(c.ready,JSON.stringify(c.issues))
 return parseProject(serialize(districtProject(p,c),initialView()))
}
const write=(p,x,y,z,state='air',w=0,h=0,d=0)=>({...p,objects:proposal(JSON.stringify({operations:[
 {type:'structure.add',x,y,z,boxes:[[0,0,0,w,h,d,state]]}
]}),p).objects})
const erase=(p,o)=>{
 const b=bounds(o)
 return write(p,b.minX,b.minY,b.minZ,'air',b.maxX-b.minX,b.maxY-b.minY,b.maxZ-b.minZ)
}
function cells(o){
 const blocks=[]
 generate([o],(x,y,z,state)=>blocks.push({x,y,z,state}))
 return blocks
}
const visible=(p,id)=>{
 const owners=new Map()
 let owner
 const emit=(x,y,z,state)=>owners.set([x,y,z].join(),{owner,state})
 emit.source=k=>{owner=k}
 design(p.objects,emit,bounds(byId(p,id)))
 return [...owners.values()].filter(o=>o.owner===id&&/_(wood|log)(\[|$)/.test(o.state)).length
}
const target=(spec,id,o)=>({...spec,tree:{id,palette:treeSpecies(o)==='flame'?'banyan':'flame'}})
const trees=r=>r.links.filter(l=>l.key.startsWith('tree-'))

test('C02 · 后写空气、同材质覆盖、隐藏、支撑挖空均不计有效树，换种与保留使用相同最终归属',async()=>{
 const {project}=estateSite(),base={area,street},p=commit(project,await run(project,base))
 const [r]=p.streets,[{id}]=trees(r),o=byId(p,id)
 assert.equal(trees(r).length,18)
 const q=erase(p,o),overlay=q.objects.at(-1)
 assert.equal(visible(q,id),0)
 const trial=await run(q,target(base,id,o))
 assert.equal(trial.ready,false)
 assert.equal(trial.street.trees,17)
 assert.equal(trial.street.registeredTrees,18)
 assert.equal(trial.street.treesComplete,true)
 const issue=trial.issues.find(i=>i.code==='TREE_SITE')
 assert.equal(issue.id,id)
 assert.equal(issue.blockerId,overlay.id)
 assert.ok(issue.point)
 assert.throws(()=>districtProject(q,trial))
 // An old archive can already contain a hand-edited tree and a later
 // cut. Preserve the tree at its old layer, even in density-zero edits.
 const changed=commit(p,await run(p,target(base,id,o)))
 const sparse={area,street:{...street,density:0}}
 const alone=commit(changed,await run(changed,sparse)),kept=byId(alone,id)
 const before=serialize(alone,initialView())
 assert.equal(trees(alone.streets[0]).length,1)
 assert.ok(visible(alone,id))
 const coords=cells(kept),pit=coords.find(v=>v.y===64),trunk=coords.find(v=>v.state.includes('_wood'))
 const leaf=coords.find(v=>v.state.includes('_leaves'))
 const hidden={...alone,objects:alone.objects.map(v=>v.id===id?{...v,hidden:true}:v)}
 const records=[erase(alone,kept),write(alone,pit.x,pit.y-1,pit.z),hidden,
  ...[trunk,leaf,pit].map(v=>write(alone,v.x,v.y,v.z,v.state))]
 for(const bad of records){
  const original=serialize(bad,initialView())
  assert.ok(needsTreeReview(alone,bad))
  const report=reviewTreeChanges(alone,bad)
  assert.equal(report.valid,0)
  assert.match(treeReviewError(report),/最低树数 1.*有效 0/)
  for(const edit of [sparse,{area,street:{roadId:street.roadId,paving:'bricks',pavingOnly:true}}]){
   const c=await run(bad,edit)
   assert.equal(c.ready,false)
   assert.deepEqual([c.street.registeredTrees,c.street.trees,c.street.treesComplete],[1,0,true])
   assert.ok(c.issues.some(i=>i.code==='TREE_MINIMUM'&&i.id===id&&i.point))
   assert.throws(()=>districtProject(bad,c))
  }
  assert.equal(serialize(bad,initialView()),original)
  const restored=reviewTreeChanges(bad,alone)
  assert.equal(restored.valid,1)
  assert.equal(treeReviewError(restored),undefined)
 }
 assert.equal(serialize(alone,initialView()),before)
 const ordered={...alone,objects:[overlay,...alone.objects]}
 assert.equal(auditTrees(ordered,alone.streets[0]).valid,1)
 assert.equal(auditTrees({...ordered,objects:[{...overlay,manual:true},...alone.objects]},alone.streets[0]).valid,0)
 const restored=commit(alone,await run(alone,sparse))
 assert.deepEqual(restored.objects,alone.objects)
 assert.deepEqual(restored.streets,alone.streets)
})

for(const fixture of [parkSite,medianSite,waterfrontSite])
test('C02 · '+fixture.name+' 逐树复核最终方块，保留树的树干和支撑均不可被空层顶替',async()=>{
 const {project,area,landscape}=await fixture(),base={area,landscape}
 const p=commit(project,await run(project,base)),[r]=p.landscapes
 // A full bounding-box cut can also clip an adjacent crown. Use a tree
 // whose volume touches no other foliage so the expected loss is exact.
 const all=trees(r).map(({id})=>byId(p,id))
 const o=all.find(v=>{
  const b=bounds(v)
  return all.every(t=>v===t||cells(t).every(({x,y,z})=>x<b.minX||x>b.maxX||y<b.minY||y>b.maxY||z<b.minZ||z>b.maxZ))
 }),{id}=o
 const first=cells(o).find(c=>c.y===bounds(o).minY)
 const total=trees(r).length
 assert.ok(total)
 for(const damaged of [erase(p,o),write(p,first.x,first.y-1,first.z)]){
  const b=damaged.objects.at(-1),attempt=await run(damaged,target(base,id,o))
  assert.equal(attempt.ready,false)
  assert.equal(attempt.landscape.trees,total-1)
  assert.equal(attempt.landscape.registeredTrees,total)
  assert.ok(attempt.issues.some(i=>i.code==='TREE_SITE'&&i.id===id&&i.blockerId===b.id&&i.point))
  const locked={...damaged,objects:damaged.objects.map(v=>v.id===id?{...v,locked:true}:v)}
  const empty=await run(locked,{area,landscape:{...landscape,density:0,minimumTrees:1}})
  assert.equal(empty.ready,false)
  assert.equal(empty.landscape.trees,0)
  assert.ok(empty.issues.some(i=>i.code==='TREE_MINIMUM'))
  assert.throws(()=>districtProject(locked,empty))
  const restored={...damaged,objects:damaged.objects.filter(v=>v.id!==b.id)}
  const recovered=commit(restored,await run(restored,target(base,id,o)))
  assert.deepEqual(recovered.landscapes,p.landscapes)
  for(const v of p.objects)if(v.id!==id)assert.deepEqual(byId(recovered,v.id),v)
 }
})

test('C02 · 邻树可在部分叶片交错，两棵都要有自己的树干和树叶。超预算、未知支撑和取消不放行',async()=>{
 const {project}=estateSite(),p=commit(project,await run(project,{area,street}))
 const [r]=p.streets,[a,b]=trees(r),first=byId(p,a.id)
 const neighbour={...first,id:b.id,z:first.z+2}
 const pair={...r,links:[a,b]},q={...project,objects:[...project.objects,first,neighbour],streets:[pair]}
 const leaves=o=>cells(o).filter(v=>v.state.includes('_leaves')).map(({x,y,z})=>[x,y,z].join())
 assert.ok(leaves(first).some(k=>leaves(neighbour).includes(k)))
 assert.equal(auditTrees(q,pair).valid,2)
 assert.ok(visible(q,a.id)&&visible(q,b.id))
 const big=compileBoxes(a.id,{x:first.x,y:first.y,z:first.z},'扩大树形',[[0,0,0,24,0,0,'minecraft:oak_wood']],{cells:0,writes:0,volume:0})
 const failed=auditTrees({...q,objects:[big,neighbour]},pair)
 assert.equal(failed.complete,false)
 assert.equal(failed.issues[0].code,'TREE_BUDGET')
 const {x,y,z}=cells(first).find(c=>c.y===64)
 const unknown=compileBoxes('support',{x,y:y-1,z},'支撑',[[0,0,0,0,0,0,'fixture:unknown']],{cells:0,writes:0,volume:0})
 const partial=auditTrees({...q,objects:[...q.objects,unknown]},pair)
 assert.equal(partial.complete,false)
 assert.equal(partial.issues[0].code,'TREE_INCOMPLETE')
 assert.ok(treeReviewError(partial))
 assert.throws(()=>auditTrees(q,pair,AbortSignal.abort()),{name:'AbortError'})
})

test('C02 · 共院移门会复核远处被覆盖的锁定树，移除遮挡后保持编号',async()=>{
 const {project,spec}=estateSite(),homes=commit(project,await run(project,spec))
 const area={...spec.area,minX:-80,maxX:80,minZ:-55,maxZ:85}
 const planted=commit(homes,await run(homes,{area,street:{roadId:street.roadId,density:85,seed:1997}}))
 const [record]=planted.streets
 const {id}=trees(record).find(l=>bounds(byId(planted,l.id)).maxX< -20&&l.key.includes('-r-'))
 const o=byId(planted,id)
 o.locked=true
 async function move(p){
  const ctx=context(p),original=await run(p,{area:spec.area,revisit:p.estates[0].groups[0][0]})
  assert.ok(original.ready,JSON.stringify(original.issues))
  return replanDistrict(ctx,original,{estate:{gateOffset:56}})
 }
 const clean=await move(planted)
 const final=commit(planted,clean)
 const minimum=auditTrees(final,final.streets[0]).valid
 const q=erase(planted,o)
 q.streets=[{...record,spec:{...record.spec,minimumTrees:minimum}}]
 const blocked=await move(q)
 assert.equal(blocked.ready,false)
 assert.ok(blocked.issues.some(i=>i.code==='TREE_MINIMUM'&&i.id===id))
 assert.throws(()=>districtProject(q,blocked))
 const repaired={...q,objects:q.objects.slice(0,-1)}
 const after=commit(repaired,await move(repaired))
 assert.deepEqual(byId(after,id),o)
 assert.deepEqual(after.estates[0].groups,planted.estates[0].groups)
})
