import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {gunzipSync} from 'node:zlib'
import {bundle} from './bundle.mjs'
import {planningContext} from './fixtures/city.mjs'

const {parseProject,serialize,initialView,bounds,shift,updateGroup,planDistrict,replanDistrict,districtProject,
 districtSpec,objectDigest,revisit,savedCities,sourceStamp,DistrictReviews,previewNature,acceptNature,
 mapRecipe,createGrid,natureColumn,natureBlock}=bundle(`
 export {parseProject,serialize,initialView,bounds,shift} from './src/model'
 export {updateGroup} from './src/assembly'
 export {planDistrict,replanDistrict} from './src/urban/plan'
 export {districtProject} from './src/urban/stage'
 export {districtSpec} from './src/urban/spec'
 export {objectDigest,revisit,savedCities} from './src/city/revisit'
 export {sourceStamp} from './src/urban/snapshot'
 export {DistrictReviews} from './mcp/district'
 export {previewNature,acceptNature} from './src/terrain/plan'
 export {mapRecipe} from './src/terrain/recipes'
 export {createGrid} from './src/terrain/grid'
 export {natureColumn,natureBlock} from './src/terrain/store'
`)

// Read-only release artifacts. Every test gets freshly decoded object and
// terrain buffers. A round trip never saves to the distribution directory.
const published=async name=>parseProject(gunzipSync(await readFile(
 new URL('../docs/examples/v0.9-'+name+'.mcs',import.meta.url))).toString('utf8'))
const reopen=p=>parseProject(serialize(p,initialView()))
const context=project=>planningContext({project})
const ids=items=>items.map(o=>o.id)
const hashes=items=>items.map(o=>[o.id,objectDigest(o)])
const errors=c=>c.issues.filter(q=>q.level==='error')
function request(p){
 const list=savedCities(p)
 assert.equal(list.length,1)
 const [{revisit,area,objects}]=list
 assert.equal(objects,p.cityPlans[0].links.length)
 return {revisit,area}
}
function valid(c){
 assert.deepEqual(errors(c).slice(0,3),[])
 assert.ok(c.ready)
 assert.deepEqual(c.placed,c.spec.counts)
 assert.equal(c.access.passed,c.access.checked)
 assert.ok(c.access.passed)
 assert.ok(c.city.routes.length&&c.city.routes.every(r=>r.reachable))
}
async function resurvey(p){
 const raw=request(p),before=sourceStamp(p)
 const c=await planDistrict(context(p),raw)
 valid(c)
 assert.equal(sourceStamp(p),before)
 assert.equal(c.spec.revisit,raw.revisit)
 assert.equal(c.city.record.variant,p.cityPlans[0].variant)
 return c
}
function publish(p,c){
 valid(c)
 const before=sourceStamp(p)
 const out=districtProject(p,c)
 assert.equal(sourceStamp(p),before)
 assert.equal(out.cityPlans.length,p.cityPlans.length)
 assert.equal(out.cityPlans.length,1)
 const record=out.cityPlans[0]
 assert.equal(record.spec.revisit,undefined)
 assert.deepEqual(ids(record.links),ids(c.items))
 assert.deepEqual(record.spec.counts,c.placed)
 assert.deepEqual(out.marks,p.marks)
 assert.equal(new Set(ids(out.objects)).size,out.objects.length)
 const old=new Set(ids(p.cityPlans[0].links)),owned=new Set(ids(record.links))
 assert.deepEqual(out.objects.filter(o=>!owned.has(o.id)),p.objects.filter(o=>!old.has(o.id)))
 return out
}
function density(c){
 const a=c.spec.area
 const wh=c.items.find(o=>o.kind==='building'&&o.style==='warehouse')
 return {area:{...a,minX:0},lockAreas:[{...a,maxX:-1}],city:{lockIds:[wh.id]},
  uses:['residential'],counts:{residential:7},gap:8}
}

test('C3 · 从已确认的整片示例重勘，原位续编得到交付的疏居方案，重开后再次重勘无重复',async()=>{
 const p=await published('city'),sparse=await published('city-sparse')
 const reviewed=await resurvey(p)
 assert.equal(reviewed.access.passed,33)
 const accepted=publish(p,reviewed)
 assert.deepEqual(hashes(accepted.objects),hashes(p.objects))
 const next=await replanDistrict(context(p),reviewed,density(reviewed))
 const saved=reopen(publish(p,next))
 assert.equal(next.access.passed,30)
 assert.deepEqual(hashes(saved.objects),hashes(sparse.objects))
 assert.deepEqual(saved.cityPlans,sparse.cityPlans)
 const again=await resurvey(saved)
 const final=reopen(publish(saved,again))
 assert.deepEqual(hashes(final.objects),hashes(saved.objects))
 assert.deepEqual(final.cityPlans,saved.cityPlans)
})

test('C3 · 直接打开疏居示例，沿用局部间距继续减一栋，西区和原有入口保持不变',async()=>{
 const sparse=await published('city-sparse')
 const first=await resurvey(sparse)
 assert.deepEqual(first.placed,{warehouse:18,residential:7,shop:4})
 assert.equal(first.spec.gap,8)
 assert.deepEqual(first.layoutDefaults,sparse.cityPlans[0].defaults)
 assert.deepEqual(hashes(publish(sparse,first).objects),hashes(sparse.objects))
 const change=density(first)
 change.counts.residential=6
 const next=await replanDistrict(context(sparse),first,change)
 const saved=publish(sparse,next)
 assert.deepEqual(next.placed,{warehouse:18,residential:6,shop:4})
 assert.equal(next.access.passed,29)
 const fixed=p=>p.objects.filter(o=>o.kind==='road'||o.kind==='building'&&o.style!=='residential')
 assert.deepEqual(hashes(fixed(saved)),hashes(fixed(sparse)))
})

test('C3/C6 · 保留手改路面与仓库，多轮确认重开后仍阻止覆盖性改级或重新分配',async()=>{
 let p=await published('city')
 const road=p.objects.find(o=>o.id==='city-main')
 const warehouse=p.objects.find(o=>o.kind==='building'&&o.style==='warehouse'&&!o.locked)
 const edits=[{...road,material:'minecraft:cyan_concrete'},{...warehouse,wall:'minecraft:polished_andesite'}]
 for(const o of edits)p={...p,objects:updateGroup(p,o)}
 const check=p=>{
  const spec=districtSpec(p,request(p))
  const {protectedItems}=revisit(context(p),spec)
  assert.deepEqual(hashes(protectedItems),hashes(edits))
 }
 p=reopen(p)
 check(p)
 for(let i=0;i<2;i++){
  const c=await resurvey(p)
  const next=i===0?await replanDistrict(context(p),c,density(c)):c
  p=reopen(publish(p,next))
  check(p)
 }
 const reviewed=await resurvey(p),stamp=sourceStamp(p)
 for(const [id,edit] of [
  [road.id,{city:{grades:[{id:road.id,grade:'L5'}]}}],
  [warehouse.id,{uses:['warehouse'],counts:{warehouse:17}}]
 ]){
  const rejected=await replanDistrict(context(p),reviewed,edit)
  const failure=errors(rejected).find(q=>q.code==='CITY_MANUAL'&&q.id===id)
  assert.ok(failure?.point&&failure.suggestion,JSON.stringify(errors(rejected).slice(0,3)))
  assert.equal(rejected.ready,false)
  assert.throws(()=>districtProject(p,rejected),/未通过复核/)
  assert.equal(sourceStamp(p),stamp)
  check(p)
 }
 check(reopen(publish(p,reviewed)))
})

test('C5/C6 · 已确认记录只允许按首对象和原范围重勘，不能借用旧票据或夹带替换参数',async()=>{
 const p=await published('city'),raw=request(p),record=p.cityPlans[0],before=sourceStamp(p)
 for(const id of ['',0,null,[raw.revisit],{id:raw.revisit}])
  await assert.rejects(planDistrict(context(p),{...raw,revisit:id}),/首个对象编号/)
 for(const id of ['unknown-ticket',record.links[1].id,'old-building'])
  await assert.rejects(planDistrict(context(p),{...raw,revisit:id}),/找不到这次已确认规划/)
 for(const area of [{...raw.area,minX:raw.area.minX+1},{...raw.area,maxY:raw.area.maxY-1}])
  await assert.rejects(planDistrict(context(p),{...raw,area}),/原街区的完整范围/)
 for(const extra of [{ticket:'expired'},{districtId:'expired'},{links:[]},{reviewKey:'old'}]){
  await assert.rejects(planDistrict(context(p),{...raw,...extra}),/未知参数/)
  assert.throws(()=>reopen({...p,cityPlans:[{...record,...extra}]}),/依赖记录无效/)
 }
 const change={counts:{...record.spec.counts,residential:0}}
 for(const spec of [{...raw,...change},{...record.spec,...raw,...change}])
  await assert.rejects(planDistrict(context(p),spec),/先重新勘测/)
 const reviews=new DistrictReviews()
 const host={project:p,signal:new AbortController().signal}
 for(const id of [raw.revisit,'unknown-ticket']){
  await assert.rejects(reviews.accept(host,id,true,()=>{}),/已过期或已取消/)
  await assert.rejects(reviews.revise(host,id,change,()=>{}),/已过期或已取消/)
 }
 // Earlier archives without per-parcel data remain readable but cannot
 // authorize replacing a set of objects on the basis of old links alone.
 const {parcels,digests,defaults,...legacy}=record
 const old=reopen({...p,cityPlans:[legacy]})
 assert.deepEqual(savedCities(old),[])
 await assert.rejects(planDistrict(context(old),raw),/地块明细/)
 assert.equal(sourceStamp(p),before)
})

test('C6 · 删除、隐藏、锁定、拆分、改序和后加重叠图层均阻止重勘，外围对象保持原序',async()=>{
 const p=await published('city'),raw=request(p)
 const first=p.objects.findIndex(o=>o.id===raw.revisit)
 const road=p.objects.find(o=>o.id==='city-main')
 const later={...p.objects.find(o=>o.id==='old-street'),id:'later-road',name:'后加试验路'}
 async function reject(objects,pattern){
  const copy={...p,objects},stamp=sourceStamp(copy)
  await assert.rejects(planDistrict(context(copy),raw),pattern)
  assert.equal(sourceStamp(copy),stamp)
 }
 for(const state of [null,{hidden:true},{locked:true},{manual:true}]){
  const objects=state?p.objects.map(o=>o===road?{...o,...state}:o):p.objects.filter(o=>o!==road)
  await reject(objects,/已删除、隐藏、锁定或手工拆分/)
 }
 const reordered=p.objects.slice()
 reordered.splice(first,2,p.objects[first+1],p.objects[first])
 await reject(reordered,/图层顺序/)
 await reject([...p.objects,later],/重叠/)
 const outside=shift(later,0,0,512)
 const copy={...p,objects:[...p.objects,outside]}
 const next=publish(copy,await resurvey(copy))
 assert.deepEqual(ids(next.objects),ids(copy.objects))
 assert.equal(next.objects.at(-1),outside)
})

test('C7 · 已确认大场地替换纹层岩配方，重勘绑定新修订，已建基础下旧列继续受保护',async t=>{
 const original=await published('scale'),raw=request(original)
 const prior=original.cityPlans[0].spec.city.source
 const source=original.objects.find(o=>o.id===prior.id)
 const before=sourceStamp(original)
 assert.equal(prior.recipeRevision,2)
 const absent={...original,objects:original.objects.filter(o=>o!==source)}
 const hidden={...original,objects:original.objects.map(o=>o===source?{...o,hidden:true}:o)}
 for(const p of [absent,hidden])await assert.rejects(planDistrict(context(p),raw),/原地层来源/)
 const previous=await resurvey(original)
 assert.deepEqual(previous.spec.city.source,prior)

 // Replace the actual source while the 128 buildings are still in the
 // project. The ordinary terrain tool must respect occupied foundations.
 const band=axis=>'mcarcher_strata:banded_stone[axis='+axis+']'
 const params=source.nature.parameters
 const recipe=mapRecipe(params.recipe,{[band('x')]:band('z'),[band('z')]:band('x')},original.catalog.blocks)
 assert.equal(recipe.revision,3)
 const ctx=context(original)
 const trial=await previewNature(ctx,{name:source.name,area:bounds(source),replaceId:source.id,spec:{...params,recipe}})
 assert.ok(trial.ready,JSON.stringify(trial.stats.problems.filter(q=>q.fatal).slice(0,4)))
 assert.ok(trial.stats.skipped>0)
 const changed=await acceptNature(ctx,trial)
 assert.equal(sourceStamp(original),before)
 assert.deepEqual(ids(changed.objects),ids(original.objects))
 assert.deepEqual(changed.cityPlans,original.cityPlans)
 assert.throws(()=>districtProject(changed,previous),/配方修订已变化|规划内容已变化/)
 await assert.rejects(replanDistrict(context(changed),previous,{gap:4}),/已变化|已经变化/)
 const stale={...original.cityPlans[0].spec,...raw}
 await assert.rejects(planDistrict(context(changed),stale),/配方修订已变化/)
 const reviewed=await resurvey(changed)
 const ref={...prior,revision:prior.revision+1,recipeRevision:3}
 assert.deepEqual(reviewed.spec.city.source,ref)
 assert.equal(reviewed.access.passed,128)
 assert.ok(reviewed.city.record.links.every(l=>l.needs.includes(source.id)))
 const saved=reopen(publish(changed,reviewed))
 assert.deepEqual(saved.cityPlans[0].spec.city.source,ref)
 const replacement=saved.objects.find(o=>o.id===source.id)
 assert.deepEqual(replacement.nature.parameters.recipe,recipe)
 assert.equal(saved.objects.filter(o=>o.kind==='building').length,128)
 const old=createGrid(original,raw.area),now=createGrid(saved,raw.area)
 // Inspect every authored column below the river and vegetation as well.
 // Later terrain may legitimately cut through the source when rendered.
 let free=0,kept=0,protectedCount=0
 const a=raw.area
 for(let z=a.minZ;z<=a.maxZ;z++)for(let x=a.minX;x<=a.maxX;x++){
  const h=natureColumn(source,x,z).ground
  const covered=old.blockedBox({minX:x,maxX:x,minZ:z,maxZ:z,minY:a.minY,maxY:a.maxY})
  const expected=covered?['y','z','x']:['y','x','z']
  for(let i=0;i<3;i++){
   const y=h-3-i,state=natureBlock(replacement,x,y,z)
   if(state!==band(expected[i]))assert.equal(state,band(expected[i]),[x,y,z,covered].join())
  }
  if(covered)kept++
  else free++
 }
 assert.equal(free+kept,640*512)
 const delta=trial.replacement
 assert.equal(delta.recipeBefore,2)
 assert.equal(delta.recipeAfter,3)
 assert.equal(delta.changedColumns,free)
 assert.equal(delta.changedBlocks,2*free)
 assert.equal(delta.surfaceColumns,0)
 assert.equal(delta.waterways,1)
 assert.ok(delta.neighbourhood>=free)
 t.diagnostic('地层替换 '+JSON.stringify(delta))
 assert.ok(free&&kept)
 for(const o of saved.objects.filter(o=>o.kind==='building')){
  const b=bounds(o),x=(b.minX+b.maxX)>>1,z=(b.minZ+b.maxZ)>>1
  assert.ok(old.blocked(x,60,z))
  assert.equal(old.block(x,60,z),band('z'))
  assert.equal(now.block(x,60,z),band('z'))
  assert.equal(now.block(x,59,z),band('x'))
  protectedCount++
 }
 assert.equal(protectedCount,128)
 t.diagnostic('配方 2→3，逐列核对 '+free+' 列改向、'+kept+' 列保留，'+protectedCount+' 栋地基均保留旧层')
})
