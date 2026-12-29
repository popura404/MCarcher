import test from 'node:test'
import assert from 'node:assert/strict'
import {bundle} from './bundle.mjs'
import {context,estateSite} from './fixtures/estate.mjs'
import {infillSite} from './fixtures/infill.mjs'

const {eraNames,eraDefaults,estateSpec,estateRevision,savedEstates,makeRoad,generate,buildingEntrances,auditEstate,feature,
 entranceReach,planDistrict,replanDistrict,districtProject,parseProject,serialize,initialView,interpretDistrict}=bundle(`
 export {eraNames,eraDefaults,estateSpec,estateRevision,savedEstates} from './src/estate/spec'
 export {auditEstate} from './src/estate/audit'
 export {feature} from './src/estate/perimeter'
 export {makeRoad,generate,buildingEntrances,entranceReach} from './engine/index.ts'
 export {planDistrict,replanDistrict} from './src/urban/plan'
 export {districtProject} from './src/urban/stage'
 export {parseProject,serialize,initialView} from './src/model'
 export {interpretDistrict} from './src/urban/intent'
`)
const build=({ctx,spec},era,extra={})=>planDistrict(ctx,{...spec,estate:{...spec.estate,era,...extra}})
const save=p=>serialize(p,initialView())
const reopen=p=>parseProject(save(p))
const ready=c=>assert.ok(c.ready,JSON.stringify(c.issues))
const inspect=p=>{
 const [{area,revisit}]=savedEstates(p)
 return planDistrict(context(p),{area,revisit})
}
const edit=(p,c,estate)=>replanDistrict(context(p),c,{estate})
const cells=objects=>{
 const map=new Map()
 generate(objects,(x,y,z,state)=>{
  const key=[x,y,z].join()
  assert.ok(!map.has(key),'重复铺装 '+key)
  map.set(key,state)
 })
 return map
}

test('五种年代联动楼高、楼距、立面、墙型与园路，保持六栋实际通行和存档可重放',async()=>{
 const site=estateSite(),gaps=new Set(),heights=new Set(),exteriors=new Set()
 assert.equal(Object.keys(eraNames).length,5)
 for(const era of Object.keys(eraNames)){
  const c=await build(site,era),e=c.spec.estate,d=eraDefaults[era]
  ready(c)
  assert.equal(c.access.passed,6)
  assert.deepEqual(e.building,d.building)
  assert.deepEqual(e.wall,d.wall)
  assert.deepEqual(e.walk,d.walk)
  gaps.add(c.estate.metrics.minGap)
  heights.add(c.items[0].floors)
  const wall=new Set(),path=new Set(),front=new Set()
  for(const o of c.items)generate([o],(x,y,z,state)=>{
   if(o.kind==='building'){
    if(z===o.z+o.depth-1)front.add(state)
   }else if(c.estate.record.wallIds.includes(o.id))wall.add(state)
   else path.add(state)
  })
  exteriors.add([...front].sort().join())
  if(e.wall.style==='hedge')assert.ok(wall.has('minecraft:oak_leaves[persistent=true]'))
  if(e.wall.style==='rail')assert.ok([...wall].some(s=>s.includes('iron_bars')))
  assert.ok(path.has('minecraft:'+({plain:'smooth_stone',brick:'bricks',stone:'polished_andesite'}[e.walk.surface])))
  if(era==='nineties')assert.equal(c.items.filter(o=>o.floorPlans?.[0]?.use==='retail').length,3)
  const p=reopen(districtProject(site.project,c)),replay=await inspect(p)
  ready(replay)
  assert.equal(replay.batches.length,0)
  assert.deepEqual(replay.estate.record,c.estate.record)
 }
 assert.equal(gaps.size,5)
 assert.equal(heights.size,5)
 assert.equal(exteriors.size,5)
})

test('四向院门按主路全宽接到原路，次路从梯脚铺起，真实占地与绿地率精确对应',async()=>{
 const site=estateSite()
 const b={minX:-48,maxX:47,minZ:-48,maxZ:47},a={minX:-72,maxX:72,minZ:-72,maxZ:72,minY:0,maxY:160}
 for(const [i,side] of ['south','east','north','west'].entries()){
  const across=i%2===0,sign=i<2?1:-1
  const road=makeRoad('walk',[-56,56].map(t=>({x:across?t:sign*58,y:64,z:across?sign*58:t})),{width:7,sidewalk:3,lamps:false})
  const p={...site.project,objects:[road]},mainWidth=[3,5,7,5][i],branchWidth=[2,4,5,3][i]
  const estate={boundary:b,era:'garden',wall:{thickness:2},gates:[{side,offset:48,width:9,targetRoadIds:[road.id]}],
   walk:{mainWidth,branchWidth,surface:'stone'}}
  const c=await planDistrict(context(p),{area:a,counts:{residential:6},estate})
  ready(c)
  const r=c.estate.record,tiles=cells(c.items.filter(o=>r.pathIds.includes(o.id)))
  const t=r.target
  for(let lateral=-5;lateral<=5;lateral++){
   const x=t.x+(across?lateral:-sign),z=t.z+(across?-sign:lateral)
   assert.equal(tiles.has([x,64,z].join()),Math.abs(lateral)<=Math.floor(mainWidth/2))
   assert.ok(!tiles.has([t.x+(across?lateral:0),64,t.z+(across?0:lateral)].join()))
  }
  const home=c.items[0],q=buildingEntrances(home)[0]
  for(let j=0;j<=branchWidth;j++){
   const d=entranceReach(home)+j
   assert.equal(tiles.has([q.x+d*q.dx,64,q.z+d*q.dz].join()),j<branchWidth)
  }
  const inside=[...tiles.keys()].filter(k=>{
   const [x,,z]=k.split(',').map(Number)
   return x>=-46&&x<=45&&z>=-46&&z<=45
  })
  const m=c.estate.metrics
  assert.ok(Math.abs(m.greenPercent+m.builtCoverage-(92**2-inside.length)*100/96**2)<1e-8)
 }
})

test('七格主路左右边线和人行道端点也须保持原归属与净空',async()=>{
 const site=estateSite(),c=await build(site,'garden',{walk:{mainWidth:7}})
 ready(c)
 const p=districtProject(site.project,c),r=p.estates[0],{x,y,z}=r.target
 for(const [dx,dz,dy,code] of [[3,0,-1,'GATE_NO_FRONTAGE'],[-3,-1,0,'NO_ESTATE_EXIT'],[3,-1,-1,'NO_ESTATE_EXIT']]){
  const extra=feature('extra','附加块',y+dy,[[x+dx,0,z+dz,x+dx,0,z+dz,'minecraft:stone']])
  const check=await auditEstate({...p,objects:[...p.objects,extra]},r)
  assert.equal(check.access.passed,0)
  assert.equal(check.issues[0].code,code)
 }
})

test('只换单栋外观保留室内细节，墙和铺装独立重算，锁定与手改保护可阻止全院改建',async()=>{
 const site=estateSite(),first=await build(site,'factory')
 ready(first)
 const p=reopen(districtProject(site.project,first)),home=p.objects.find(o=>o.id===first.ids['home-2'])
 home.floorPlans={1:{finish:'warm',floor:'minecraft:birch_planks'}}
 const original=save(p),before=await inspect(p)
 ready(before)
 const face=await edit(p,before,{home:2,facade:'ribbon'})
 ready(face)
 assert.equal(face.spec.estate.era,'factory')
 assert.deepEqual(face.diff.changed,[home.id])
 assert.deepEqual(face.batches.flatMap(b=>b.ids),[home.id])
 const q=reopen(districtProject(p,face)),updated=q.objects.find(o=>o.id===home.id)
 assert.deepEqual(updated,{...home,facade:'ribbon'})
 const replay=await inspect(q)
 ready(replay)
 const surfaces=await edit(q,replay,{wall:{style:'rail'},walk:{surface:'brick'}})
 ready(surfaces)
 assert.deepEqual(surfaces.diff.changed,[...replay.estate.record.wallIds,...replay.estate.record.pathIds])
 assert.deepEqual(surfaces.spec.estate.facades,[{home:2,facade:'ribbon'}])
 const rejected=await edit(q,replay,{era:'tower'})
 assert.ok(!rejected.ready&&rejected.issues.some(i=>i.message.includes('手工')))
 assert.equal(save(p),original)
 home.locked=true
 const locked=await edit(p,await inspect(p),{home:2,facade:'ribbon'})
 assert.ok(!locked.ready&&locked.issues.some(i=>i.message.includes('锁定')))
})

test('手改后明确恢复已保存的立面，后续改墙不丢失，重访和单改铺装不覆盖手改',async()=>{
 const site=estateSite(),first=await build(site,'factory')
 ready(first)
 const p=reopen(districtProject(site.project,first)),id=first.ids['home-2']
 const home=p.objects.find(o=>o.id===id)
 assert.equal(home.facade,'masonry')
 home.facade='ribbon'
 home.floorPlans={1:{finish:'warm',floor:'minecraft:birch_planks'}}
 const before=await inspect(p),reset={home:2,facade:'masonry'}
 ready(before)
 assert.equal(before.batches.length,0)
 const restored=await edit(p,before,reset)
 ready(restored)
 assert.deepEqual(restored.diff.changed,[id])
 const wall=await edit(p,restored,{wall:{style:'rail'}})
 ready(wall)
 assert.deepEqual(wall.diff.changed,wall.estate.record.wallIds)
 const q=reopen(districtProject(p,wall)),saved=q.objects.find(o=>o.id===id)
 assert.deepEqual(saved,{...home,facade:'masonry'})
 assert.deepEqual(q.estates[0].spec.estate.facades,[reset])
 saved.facade='frame'
 const paving=await edit(q,await inspect(q),{walk:{surface:'brick'}})
 ready(paving)
 assert.deepEqual(paving.items.find(o=>o.id===id),saved)
 const again=await edit(q,paving,reset)
 ready(again)
 assert.deepEqual(again.diff.changed,[id])
 assert.deepEqual(again.items.find(o=>o.id===id),{...saved,facade:'masonry'})
 saved.locked=true
 const locked=await edit(q,await inspect(q),reset)
 assert.ok(!locked.ready&&locked.issues.some(i=>i.message.includes('锁定')))
})

test('连续试算移门和改楼，绿化差异只对比上一候选，移回原位恢复原街道',async()=>{
 const {project,spec,ctx}=infillSite(),fill=await planDistrict(ctx,spec)
 ready(fill)
 const p=reopen(districtProject(project,fill)),before=await inspect(p)
 ready(before)
 const gateOffset=before.spec.estate.gates[0].offset
 const moved=await edit(p,before,{gateOffset:56})
 ready(moved)
 const {removed}=moved.estate.plants
 assert.ok(removed.length)
 assert.deepEqual(moved.diff.removed,removed)
 const facade=await edit(p,moved,{home:2,facade:'loggia'})
 ready(facade)
 assert.deepEqual(facade.estate.plants.removed,removed)
 assert.deepEqual(facade.diff.removed,[])
 assert.deepEqual(facade.diff.changed,[before.ids['home-2']])
 const back=await edit(p,facade,{gateOffset})
 ready(back)
 assert.deepEqual(back.diff.added,removed)
 assert.deepEqual(back.diff.removed,[])
 assert.deepEqual(districtProject(p,back).streets,p.streets)
 const shifted=await edit(p,back,{gateOffset:60})
 ready(shifted)
 const {changed}=shifted.estate.plants
 assert.ok(changed.length)
 const reset=await edit(p,shifted,{gateOffset})
 ready(reset)
 for(const id of changed){
  assert.ok(shifted.diff.changed.includes(id))
  assert.ok(reset.diff.changed.includes(id))
 }
 assert.deepEqual(districtProject(p,reset).streets,p.streets)
})

test('重访切换年代沿用真实编号，后续移门仅影响所在墙和接驳，跨院对象不变',async()=>{
 const site=estateSite(),initial=await build(site,'factory')
 const p=reopen(districtProject(site.project,initial)),before=await inspect(p)
 const garden=await edit(p,before,{era:'garden'})
 ready(garden)
 assert.deepEqual(garden.ids,before.ids)
 assert.deepEqual(garden.spec.estate.building,eraDefaults.garden.building)
 const moved=await edit(p,garden,{gateOffset:56})
 ready(moved)
 assert.deepEqual(moved.diff.changed,[garden.ids['wall-south'],garden.ids['path-gate']])
 const q=districtProject(p,moved)
 assert.equal(q.objects[0],p.objects[0])
 assert.deepEqual(q.objects.map(o=>o.id),p.objects.map(o=>o.id))
 ready(await inspect(reopen(q)))
})

test('没有年代的旧记录不扩写，缺包仍能打开已展开楼群，非法版本、楼号和几何在读取时拒绝',async()=>{
 const site=estateSite(),first=await planDistrict(site.ctx,site.spec)
 const p=districtProject(site.project,first),data=save(p),e=p.estates[0].spec.estate
 assert.equal(e.era,undefined)
 assert.equal(e.walk,undefined)
 assert.equal(e.wall.style,undefined)
 assert.deepEqual(reopen(p).estates,p.estates)
 const generator={ref:'demo-kit/courtyard@1',version:'1.0.0',digest:'0'.repeat(64)}
 const patched=delta=>{
  const doc=JSON.parse(data)
  Object.assign(doc.estates[0].spec.estate,delta)
  return parseProject(JSON.stringify(doc))
 }
 const detached=patched({generator})
 assert.deepEqual(detached.objects,p.objects)
 await assert.rejects(()=>inspect(detached))
 for(const patch of [{era:'other'},{wall:{...e.wall,style:'air'}},{facades:[{home:7,facade:'classic'}]},
  {facades:[{home:2,facade:'frame'},{home:2,facade:'ribbon'}]},
  {walk:{mainWidth:4,branchWidth:2,surface:'plain'}},{generator:{...generator,ref:'demo-kit/courtyard@2'}},
  {generator:{...generator,digest:'bad'}},{generator:{...generator,other:true}}])assert.throws(()=>patched(patch))
 for(const patch of [{home:1,facade:'frame',era:'tower'},{era:'garden',gateOffset:22},{wall:{height:3}},
  {walk:{mainWidth:7}},{home:0,facade:'loggia'}])assert.throws(()=>estateRevision(e,patch,site.spec.area,6))
 const custom=estateSpec({...e,era:'factory',building:{floors:8},wall:{style:'rail'}},site.spec.area,6)
 assert.equal(custom.building.floors,8)
 assert.equal(custom.building.width,19)
 assert.equal(custom.wall.style,'rail')
 const narrow=estateSpec({...e,era:'tower',walk:{mainWidth:3}},site.spec.area,6)
 assert.deepEqual(narrow.walk,{mainWidth:3,branchWidth:3,surface:'plain'})
 assert.throws(()=>estateSpec({...e,era:'tower',walk:{mainWidth:3,branchWidth:4}},site.spec.area,6))
})

test('中文年代和局部外观修改能独立识别，不把局部调整解释为重选年代',async()=>{
 const site=estateSite(),request=(text,c)=>interpretDistrict(site.project,text,c?undefined:{area:site.spec.area},c)
 for(const [era,name] of Object.entries(eraNames)){
  const answer=request('规划六栋'+name+'，南边开门')
  assert.deepEqual(answer.questions,[])
  assert.equal(answer.spec.estate.era,era)
  assert.deepEqual(answer.spec.estate.building,eraDefaults[era].building)
 }
 const c=await build(site,'garden')
 assert.deepEqual(request('只改二号楼为砖砌拱窗',c).edit.estate,{home:2,facade:'masonry'})
 assert.deepEqual(request('不改年代，只改二号楼为明框柱网',c).edit.estate,{home:2,facade:'frame'})
 assert.deepEqual(request('把围墙换成栏杆，步道改成石板',c).edit.estate,{wall:{style:'rail'},walk:{surface:'stone'}})
 assert.deepEqual(request('改成老厂区家属院',c).edit.estate,{era:'factory'})
 assert.ok(request('二号楼换成新区高层社区',c).questions.length)
 assert.ok(request('不要老厂区家属院').questions.length)
})
