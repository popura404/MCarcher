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
async function yard(style='brick',thickness=1,height=2){
 const {ctx,spec,project}=estateSite()
 spec.estate.wall={style,thickness,height}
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
