import test from 'node:test'
import assert from 'node:assert/strict'
import {bundle} from './bundle.mjs'
import {estateSite,context} from './fixtures/estate.mjs'

const {auditEstate,inspectDistrict,planDistrict,districtProject,compileBoxes,canonicalState,makeRoad,reviewEstateRoads}=bundle(`
 export {reviewEstateRoads} from './src/estate/road-review'
 export {makeRoad} from './engine/index.ts'
 export {auditEstate} from './src/estate/audit'
 export {inspectDistrict} from './src/district-inspect'
 export {planDistrict} from './src/urban/plan'
 export {districtProject} from './src/urban/stage'
 export {compileBoxes} from './src/structure'
 export {canonicalState} from './engine/index.ts'
`)
const item=(...blocks)=>compileBoxes('extra',{x:0,y:0,z:0},'院墙检查',
 blocks.map(b=>[...b.slice(0,6),canonicalState(b[6]??'stone')]),{cells:0,writes:0,volume:0})
const at=(x,y,z,state)=>[x,y,z,x,y,z,state]
const stair=dir=>'stone_brick_stairs[facing='+dir+']'
async function yard(style='brick',thickness=1,height=2,pair,count=6){
 const {ctx,spec,project}=estateSite(count)
 spec.estate.wall={style,thickness,height}
 if(pair){
  const [first]=spec.estate.gates
  spec.estate.gates.push({...first,key:'second',offset:47})
  Object.assign(first,{offset:65},pair)
 }
 const c=await planDistrict(ctx,spec)
 assert.ok(c.ready,JSON.stringify(c.issues))
 const p=districtProject(project,c),[record]=p.estates
 const scene=(...extra)=>({...p,objects:[...p.objects,...extra]})
 const audit=(...extra)=>auditEstate(scene(...extra),record)
 const review=(...extra)=>planDistrict(context(scene(...extra)),{area:spec.area,revisit:record.groups[0][0]})
 const inspect=(...extra)=>inspectDistrict(context(scene(...extra)),{mode:'estateExit',estateKey:spec.estate.key},new AbortController().signal)
 return {audit,review,inspect,scene}
}
function closed(r){
 assert.equal(r.complete,true)
 assert.equal(r.access.passed,6,JSON.stringify(r.issues))
 assert.deepEqual(r.issues,[])
}
function leak(r){
 assert.equal(r.complete,true)
 assert.equal(r.access.failed,6,JSON.stringify(r.issues))
 assert.equal(r.issues[0].code,'BOUNDARY_LEAK')
 assert.equal(r.issues[0].cause,'WALL_CROSSING')
 assert.equal(r.issues[0].blockerId,'extra')
 assert.ok(r.stats.samples<=500000&&r.stats.writes<=500000&&r.stats.visited<=100000)
}

const isolate=(z,state)=>item([15,65,z,19,67,z,state],[15,65,z+1,15,67,34],[19,65,z+1,19,67,34])
test('B08 · 只剩三格主路的孤立门与完全隔断的门均失败，另一路保持六栋可达',async()=>{
 for(const use of ['pedestrian','mixed'])for(const required of [true,false]){
  const {audit,inspect}=await yard('brick',1,2,{use,required})
  for(const z of [25,26]){
   const r=await inspect(isolate(z))
   assert.equal(r.complete,true)
   assert.deepEqual(r.gates.map(g=>g.status),['fail','pass'])
   assert.equal(r.access.passed,6)
   assert.ok(r.access.buildings.every(h=>h.gateKey==='second'))
   const [i]=r.issues
   assert.equal(r.issueCount,1)
   assert.deepEqual([i.id,i.level,i.code,i.cause,i.blockerId,i.point],['south-main',required?'error':'warning',
    'NO_ESTATE_EXIT','ENTRY_BLOCKED','extra',{x:17,y:65,z}])
  }
  const uncertain=await audit(isolate(25,'mod:unknown'))
  assert.equal(uncertain.complete,!required)
  assert.equal(uncertain.access.passed,6)
  assert.deepEqual(uncertain.gates.map(g=>g.status),['unknown','pass'])
  assert.equal(uncertain.issues[0].cause,'UNKNOWN_COLLISION')
  assert.equal(uncertain.issues[0].level,required?'error':'warning')
  closed(await audit())
 }
})

test('B08 · 院门只接通一栋住宅时，梯脚有效性与该楼的入口诊断分别保留',async()=>{
 const {audit}=await yard('brick',1,2,{})
 const split=[15,65,24,15,67,26]
 const intact=await audit(item(split))
 assert.deepEqual(intact.gates.map(g=>g.buildingIds.length),[1,5])
 const broken=await audit(item(split,at(28,67,19)))
 assert.deepEqual(broken.gates.map(g=>g.status),['fail','pass'])
 assert.equal(broken.access.passed,5)
 assert.deepEqual(broken.issues.map(i=>[i.id,i.code]),[['south-main','NO_ESTATE_EXIT'],
  [intact.gates[0].buildingIds[0],'ENTRY_RUN_BLOCKED']])
})

test('B08 · 远门即使没有住宅优先选择也能通过，车行门仍不参与步行',async()=>{
 for(const use of ['pedestrian','vehicle']){
  const {audit}=await yard('brick',1,2,{use},1)
  const result=await audit()
  assert.deepEqual(result.gates.map(g=>[g.status,g.buildingIds.length]),[['pass',0],['pass',1]])
  const blocked=await audit(item(at(-1,65,35)))
  assert.equal(blocked.gates[0].status,'pass')
  assert.equal(blocked.access.passed,use==='vehicle'?0:1)
 }
})

const ramp=x=>[at(x,65,-34,stair('north')),at(x,66,-35,stair('north')),
 at(x,66,-37,stair('south')),at(x,65,-38,stair('south'))]
test('B07/B11 · 越墙通路碰撞不明不证明闭合，也不能证明泄漏',async()=>{
 const {audit,inspect}=await yard()
 for(const material of ['mod:unknown','stone_slab[type=bottom]']){
  for(const [y,z] of [[68,-36],[67,-36],[68,-35],[68,-37]]){
   const r=await inspect(item(...ramp(0),at(0,y,z,material)))
   assert.equal(r.complete,false)
   assert.deepEqual([r.access.unknown,r.access.failed,r.access.passed],[6,0,0])
   const [i]=r.issues
   assert.deepEqual([i.code,i.cause,i.blockerId,i.point],
    ['ESTATE_AUDIT_INCOMPLETE','UNKNOWN_COLLISION','extra',{x:0,y,z}])
  }
  closed(await audit(item(...ramp(0),at(0,68,-36,material),at(0,67,-37))))
  closed(await audit(item(...ramp(0),at(0,68,-36),at(0,68,-35,material))))
  leak(await audit(item(...ramp(0),at(0,68,-36,material),...ramp(8))))
 }
})

test('B11 · 高架跨墙必须能走完整段，已知的断点优先于无关未知碰撞',async()=>{
 const {audit}=await yard('brick',3,4)
 const deck=[0,71,-37,0,71,-33]
 const unknown=at(0,73,-34,'mod:unknown')
 const q=await audit(item(deck,unknown))
 assert.equal(q.complete,false)
 assert.equal(q.issues[0].code,'ESTATE_AUDIT_INCOMPLETE')
 closed(await audit(item(deck,unknown,at(0,73,-36))))
 closed(await audit(item(deck,unknown,at(0,72,-36))))
})

test('B06 · 新增高架路刚好贴住墙外落脚点时必须复核越墙通路',async()=>{
 const {scene}=await yard()
 const p=scene(item(at(-10,66,-35)))
 const road=makeRoad('deck',[-18,18].map(x=>({x,y:66,z:-39})),{width:3,sidewalk:1,lamps:false})
 const audit=await reviewEstateRoads(p,[...p.objects,road])
 assert.equal(audit?.failed,1)
 assert.equal(audit.issues[0].cause,'WALL_CROSSING')
 assert.equal(audit.issues[0].blockerId,'deck')
})

test('B06 · 低墙两侧有可通行的直梯时禁止原位重勘通过，单侧和方向错误不误报',async()=>{
 const {audit,review,inspect}=await yard()
 const inside=[at(0,65,-34,stair('north')),at(0,66,-35,stair('north'))]
 const outside=[at(0,66,-37,stair('south')),at(0,65,-38,stair('south'))]
 const bridge=item(...inside,...outside)
 const r=await audit(bridge)
 leak(r)
 assert.deepEqual(r.issues[0].point,{x:0,y:66,z:-37})
 leak(await inspect(bridge))
 const c=await review({...item(...inside),id:'internal'},item(...outside))
 assert.equal(c.ready,false)
 assert.ok(c.issues.some(i=>i.code==='ESTATE_SITE'&&i.id==='internal'),JSON.stringify(c.issues))
 closed(await audit(item(...inside)))
 closed(await audit(item(...outside)))
 closed(await audit(item(...inside,at(0,66,-37,stair('west')))))
 closed(await audit(item(...inside,...outside,at(0,68,-36))))
 closed(await audit({...bridge,hidden:true}))
})

test('B06 · 三层实墙上的错位落脚点可绕过转角，高架桥须有连续地板和头部净空',async()=>{
 const {audit}=await yard('brick',3,4)
 leak(await audit(item(at(-42,68,-33),at(-49,68,-32))))
 for(const bridge of [
  [-10,71,-37,-10,71,-33],[12,71,32,12,71,36],
  [-49,71,1,-45,71,1],[44,71,3,48,71,3]
 ])leak(await audit(item(bridge)))
 closed(await audit(item(at(-10,71,-37),at(-10,71,-33))))
 closed(await audit(item([-10,71,-37,-10,71,-33],at(-10,73,-35))))
 closed(await audit(item([-10,71,-37,-10,71,-33,'oak_leaves[persistent=true]'])))
})

test('B06 · 铁栏和封闭绿篱上方搭桥同样受限，正常门柱和敞开矮绿篱不误报',async()=>{
 const bridge=item([8,69,-37,8,69,-34])
 for(const style of ['rail','hedge','openHedge']){
  const {audit}=await yard(style,2,3)
  closed(await audit())
  const r=await audit(bridge)
  if(style==='openHedge')closed(r)
  else leak(r)
 }
})
