import test from 'node:test'
import assert from 'node:assert/strict'
import {gunzipSync} from 'node:zlib'
import {bundle} from './bundle.mjs'
import {context,estateSite} from './fixtures/estate.mjs'

const api=bundle(`
 export * from './engine/index.ts'
 export {fresh,initialView,serialize,parseProject} from './src/model'
 export {proposal} from './src/planner'
 export {compile,compileWorld} from './src/compile-worker'
 export {groundBlock} from './src/eyedropper'
 export {adjustEntrance} from './src/architecture'
 export {cost} from './src/design-limits'
 export {SceneIndex} from './src/spatial'
 export {previewNature,acceptNature} from './src/terrain/plan'
 export {natureBlock} from './src/terrain/store'
 export {auditDistrict,entryGroups} from './src/district-audit'
 export {checkRoutes} from './src/transport/graph'
 export {createGrid} from './src/terrain/grid'
 export {auditEstate} from './src/estate/audit'
 export {feature} from './src/estate/perimeter'
 export {planDistrict} from './src/urban/plan'
 export {districtProject} from './src/urban/stage'
 export {createSession} from './mcp/session'
`)
const point=(x,y,z)=>({x,y,z})
const reopen=p=>api.parseProject(api.serialize(p,api.initialView()))
const apply=(p,operation)=>reopen({...p,objects:api.proposal(JSON.stringify({operations:[operation]}),p).objects})
const road=()=>api.makeRoad('street',[-30,30].map(x=>point(x,64,19)),{width:7,sidewalk:3,lamps:false})
const shop={type:'building.add',x:-12,z:-12,assembly:{recipe:'shop-house',version:1},
 floorPlans:{5:{finish:'warm',details:[[2,1,2,2,1,2,'bricks']]}}}

test('B09 院内 L7 仅可中转，实走绕过封堵，异高桥、同材质覆盖和远处快速路不能补足证据',async()=>{
 const {ctx,spec,project}=estateSite(1),c=await api.planDistrict(ctx,spec)
 assert.ok(c.ready,JSON.stringify(c.issues))
 const p=reopen(api.districtProject(project,c)),[r]=p.estates
 const block=api.feature('barrier','挡墙',64,[[-1,1,16,1,2,21,'minecraft:stone']])
 const lane=y=>api.gradedRoad('internal',[11,31].map(z=>point(2,y,z)),'L7',{lamps:false,section:[{kind:'path',width:1}]})
 const express=api.gradedRoad('express',[-56,56].map(x=>point(x,64,80)),'L1',{lamps:false})
 const bridge=api.makeRoad('bridge',[-45,45].map(x=>point(x,70,46)),{width:7,sidewalk:3,lamps:false})
 const audit=(...extra)=>api.auditEstate({...p,objects:[...p.objects,block,express,bridge,...extra]},r)
 assert.equal((await audit()).access.failed,1)
 assert.equal((await audit(lane(69))).access.failed,1)
 const path=lane(64),pass=await audit(path)
 assert.equal(pass.access.passed,1,JSON.stringify(pass.issues))
 const [home]=pass.access.buildings
 assert.ok(home.path.some(q=>q.x===2&&q.y===65))
 assert.equal(home.roadId,'public-south')
 assert.deepEqual(home.target,point(0,65,40))
 const cover=(x,z)=>api.feature('cover','覆盖',64,[[x,0,z,x,0,z,'minecraft:smooth_stone']])
 assert.equal((await audit(path,cover(2,20))).access.failed,1)
 const lost=await audit(path,cover(0,40))
 assert.equal(lost.access.failed,1)
 assert.equal(lost.issues[0].code,'GATE_NO_FRONTAGE')
 assert.equal(lost.issues[0].cause,'OBJECT_OVERWRITE')
 assert.equal(lost.issues[0].roadId,home.roadId)
 assert.equal(lost.issues[0].blockerId,'cover')
 assert.deepEqual(lost.issues[0].point,point(0,64,40))
 const regraded=api.gradedRoad(home.roadId,[-12,12].map(x=>point(x,64,40)),'L7',{lamps:false,section:[{kind:'path',width:1}]})
 const wrong=await api.auditEstate({...p,objects:p.objects.map(o=>o.id===regraded.id?regraded:o)},r)
 assert.equal(wrong.access.failed,1)
 assert.equal(wrong.issues[0].code,'GATE_NO_FRONTAGE')
})

test('B07/B09/B11 整院重开后区分已知断路、台基损坏和未知碰撞，保留真实阻挡点',async()=>{
 const {ctx,spec,project}=estateSite(1)
 const p=api.districtProject(project,await api.planDistrict(ctx,spec))
 const b=p.objects.find(o=>o.kind==='building'),{door,run}=api.entryGroups(b)[0].lanes[0]
 async function audit(x,y,z,to,state){
  const change=api.feature('damage','断点',y,[[x,0,z,to,0,z,state]])
  const saved=reopen({...p,objects:[...p.objects,change]})
  return api.auditEstate(saved,saved.estates[0])
 }
 for(const [d,y,state,cause] of [[0,64,'minecraft:air','ENTRY_UNSUPPORTED'],
  [3,66,'minecraft:stone','ENTRY_BLOCKED'],[4,67,'minecraft:bricks','ENTRY_BLOCKED'],
  [5,65,'mod:unknown','UNKNOWN_COLLISION']]){
  const {x,z}=d?run[d-1]:door
  const report=await audit(x,y,z,x,state),[i]=report.issues
  const unknown=cause==='UNKNOWN_COLLISION'
  assert.equal(report.complete,!unknown)
  assert.equal(report.access.buildings[0].status,unknown?'unknown':'fail')
  assert.equal(i.code,unknown?'ESTATE_AUDIT_INCOMPLETE':'ENTRY_RUN_BLOCKED')
  assert.deepEqual([i.id,i.entryKey,i.entryDistance,i.blockerId,i.cause,i.point],[b.id,'main',d,'damage',cause,point(x,y,z)])
 }
 for(const [state,unknown] of [['minecraft:smooth_stone',false],['mod:unknown',true]]){
  const report=await audit(-1,64,20,1,state),[i]=report.issues
  assert.equal(report.complete,!unknown)
  assert.equal(report.access.buildings[0].status,unknown?'unknown':'fail')
  assert.equal(i.code,unknown?'ESTATE_AUDIT_INCOMPLETE':'NO_ESTATE_EXIT')
  assert.equal(i.cause,unknown?'UNKNOWN_COLLISION':'OBJECT_OVERWRITE')
  assert.deepEqual([i.id,i.blockerId,i.point],[report.gateKey,'damage',point(0,64,20)])
 }
})

test('A03 单纯抬楼 1–4 格缺门外支撑，按门和坐标定位，补生产直梯方可走到街道',async()=>{
 for(let h=1;h<=4;h++){
  const house=entranceDesign=>api.makeBuilding('home',-8,64+h,-10,{style:'residential',entranceDesign})
  const audit=b=>api.auditDistrict(context({...api.fresh(),objects:[road(),b]}),{ids:[b.id],includePath:true})
  const broken=await audit(house())
  assert.equal(broken.summary.fail,1)
  const [i]=broken.issues
  assert.deepEqual([i.code,i.buildingId,i.entryKey,i.at],['ENTRY_UNSUPPORTED','home','main',point(0,64+h,7)])
  const fixed=await audit(house({plinthHeight:h,porch:{depth:1}}))
  assert.equal(fixed.summary.pass,1,JSON.stringify(fixed.issues))
  assert.equal(fixed.buildings[0].distance,6)
  assert.deepEqual(fixed.buildings[0].target,point(0,65,13))
 }
})

test('A03 门槛和室内通道下方逐层验证实心支撑，路径必须从直梯落地再到路缘',async()=>{
 const b=api.makeBuilding('home',-8,66,-10,{style:'residential',entranceDesign:{plinthHeight:2,porch:{depth:3}}})
 const elevated=api.makeRoad('bridge',[10,12].map(z=>point(6,66,z)),{width:3,sidewalk:2,lamps:false})
 const street=api.makeRoad('street',[-30,30].map(x=>point(x,64,23)),{width:7,sidewalk:3,lamps:false})
 const audit=(...items)=>api.auditDistrict(context(reopen({...api.fresh(),objects:[b,elevated,...items]})),{ids:[b.id],includePath:true})
 const high=await audit()
 assert.equal(high.summary.unknown,1)
 assert.equal(high.complete,false)
 assert.equal(high.issues[0].code,'SEARCH_LIMIT')
 const [pass]=(await audit(street)).buildings
 assert.deepEqual([pass.status,pass.roadId,pass.distance],['pass',street.id,10])
 assert.deepEqual(pass.path,[point(0,67,7),point(0,67,10),point(0,65,12),point(0,65,17)])
 for(const [z,y,state] of [[6,64,'minecraft:air'],[6,66,'minecraft:stone_brick_stairs[facing=south,half=bottom,shape=straight,waterlogged=false]'],
  [5,65,'minecraft:water'],[6,65,'mod:unknown']]){
  const block=api.feature('cut','遮挡',y,[[0,0,z,0,0,z,state]])
  const report=await audit(street,block),[i]=report.issues
  const unknown=state==='mod:unknown'
  assert.equal(report.buildings[0].status,unknown?'unknown':'fail')
  assert.equal(i.code,unknown?'UNKNOWN_COLLISION':'ENTRY_UNSUPPORTED')
  assert.deepEqual([i.buildingId,i.entryKey,i.blockerId,i.at],[b.id,'main','cut',point(0,y,z)])
 }
})

function route(p,b,from,to){
 const area={minX:-64,minY:0,minZ:-64,maxX:64,maxY:128,maxZ:64}
 return api.checkRoutes(p,api.createGrid(p,area),[{id:'test',mode:'walk',building:b.id,from,to}])[0]
}
const footpath=(a,b)=>api.gradedRoad('walk',[a,b],'L7',{lamps:false,section:[{kind:'path',width:1}]})

test('A05 四向商住楼重开后住宅走廊、直梯和 L7 接入逐格相连，第三格被堵须定位',()=>{
 for(const rotation of [0,90,180,270]){
  const p=apply(api.fresh(),{...shop,rotation,entranceDesign:{plinthHeight:2}}),[b]=p.objects
  const {door,inside,run,aisle}=api.entryGroups(b).at(-1).lanes[0]
  const at=d=>point(door.x+d*(door.x-inside.x),64,door.z+d*(door.z-inside.z))
  const road=footpath(at(7),at(20))
  const floor=q=>({...q,y:q.y-1})
  const query=(...extra)=>route(reopen({...p,objects:[...p.objects,road,...extra]}),b,floor(door),at(18))
  const pass=query()
  assert.ok(pass.reachable,JSON.stringify(pass.issues))
  assert.deepEqual(pass.path,[...[door,...run].map(floor),...Array.from({length:13},(_,i)=>at(i+6))])
  const {x,y,z}=aisle[2]
  const fail=query(api.feature('block','堵住住宅走廊',y,[[x,0,z,x,0,z,'minecraft:bricks']]))
  assert.equal(fail.reachable,false)
  assert.equal(fail.issues[0].code,'ENTRY_BLOCKED')
  assert.deepEqual(fail.issues[0].point,aisle[2])
 }
})

test('A05 两格净宽不能由分开的门道或合流到单格的直梯满足，近场和路网一致',async()=>{
 const b=api.makeBuilding('home',-8,66,-10,{style:'warehouse',entranceDesign:{plinthHeight:2,entries:[{key:'main',minWidth:2}]}})
 const road=footpath(point(1,64,17),point(1,64,33))
 for(const [blocked,width] of [[[1,3],1],[[2,3,4],1],[[0,3,4],2]]){
  const block=api.feature('block','门道遮挡',67,blocked.map(x=>[x,0,10,x,0,10,'minecraft:bricks']))
  const p=reopen({...api.fresh(),objects:[b,road,block]})
  const [row]=(await api.auditDistrict(context(p),{ids:[b.id]})).buildings
  assert.equal(row.openWidth,width)
  assert.equal(row.status,width===2?'pass':'fail')
  const check=route(p,b,point(0,66,10),point(1,64,30))
  assert.equal(check.reachable,width===2,JSON.stringify(check.issues))
 }
})

function patch(map,{changes,palette}){
 for(const [x,y,z,i] of changes){
  const key=[x,y,z].join()
  if(palette[i]===api.groundBlock(64,y))map.delete(key)
  else map.set(key,palette[i])
 }
}

test('A06 商住整组改高和改层后逐格比对增量与净施工，再用实际会话撤销和重做全序列',async t=>{
 const session=await api.createSession({root:process.cwd(),enabled:[]}),signal=new AbortController().signal
 t.after(()=>session.close())
 let {revision}=await session.call('studio_status',{},signal)
 async function call(name,args){
  const r=await session.call(name,{...args,revision},signal)
  revision=r.revision
  return r
 }
 const {ids}=await call('apply_design',{operations:[shop]})
 const inspect=async()=>Promise.all(ids.map(async id=>{
  const {revision,...value}=await call('read_object',{id})
  return value
 }))
 const states=[],world=new Map()
 let p=apply(api.fresh(),shop),history=[]
 const original=p.objects
 for(const [h,floors] of [[0,6],[4,3],[1,7],[0,6]]){
  if(states.length){
   const set={floors,entranceDesign:h?{plinthHeight:h}:null}
   p=apply(p,{type:'edit',id:original[0].id,set})
   await call('apply_design',{operations:[{type:'edit',id:ids[0],set}]})
  }
  const row=await inspect()
  assert.deepEqual([row[0].y,row[0].floors,row[0].floorPlans[5].detailCount],[64+h,floors,1])
  states.push(row)
  assert.deepEqual(p.objects[0].floorPlans[5],original[0].floorPlans[5])
  const compile=old=>api.compile({op:'patch',items:p.objects,zones:[],flat:64,old})
  const delta=await compile(history),clean=await compile([])
  history=delta.history
  patch(world,JSON.parse(delta.text))
  const expected=new Map()
  patch(expected,JSON.parse(clean.text))
  assert.deepEqual(world,expected)
 }
 assert.equal(new Set(states.map(r=>r[1].id)).size,1)
 for(const [action,sequence] of [['undo',[2,1,0]],['redo',[1,2,3]]])for(const i of sequence){
  await call('manage_design',{action})
  assert.deepEqual(await inspect(),states[i])
 }
})

test('A07 带台基实楼重算地层时保留梯脚、地基和街道，分区世界数据保留三种标高',async()=>{
 const area={minX:-32,maxX:31,minZ:-32,maxZ:31,minY:48,maxY:127}
 const source=(revision,state)=>({kind:'heightmap',baseY:62,
  recipe:{format:'mc-terrain-recipe-1',id:'site',revision,name:'地层',seed:1997,
   layers:[{id:'rock',role:'rock',thickness:'base',material:[{state,weight:1}]}]},
  field:{x:-32,z:-32,width:64,depth:64,min:64,max:65,invert:false,sourceWidth:64,sourceDepth:64,heights:new Uint16Array(4096)}})
 const ctx=context(api.fresh()),first=await api.previewNature(ctx,{area,spec:source(1,'minecraft:stone')})
 const base=await api.acceptNature(ctx,first)
 base.objects.push(road())
 const p=apply(base,{type:'building.add',x:-8,z:-10,style:'residential',entranceDesign:{plinthHeight:4}})
 const scene=context(p),spec=source(2,'minecraft:dirt')
 spec.field.min=62;spec.field.max=64;spec.field.heights.fill(65535)
 for(const z of [0,8,12,13])spec.field.heights[(z+32)*64+32]=0
 const next=await api.previewNature(scene,{area,replaceId:first.item.id,spec})
 assert.ok(next.ready,JSON.stringify(next.stats.problems))
 assert.equal(next.replacement.entrances,1)
 assert.equal(next.replacement.foundations,1)
 const result=reopen(await api.acceptNature(scene,next)),[terrain,,house]=result.objects
 assert.equal(api.natureBlock(terrain,-30,63,-30),'minecraft:dirt')
 for(const z of [0,8,12,13])assert.equal(api.natureBlock(terrain,0,63,z),'minecraft:stone')
 const audit=await api.auditDistrict(context(result),{ids:[house.id]})
 assert.equal(audit.summary.pass,1,JSON.stringify(audit.issues))
 const [row]=audit.buildings
 assert.deepEqual([api.buildingGroundY(house),house.y,row.entry.y,row.target.y],[64,68,69,65])
 const out=await api.compileWorld({items:result.objects,zones:[],flat:64})
 const world=new Map()
 for(const bytes of out.patches)patch(world,JSON.parse(gunzipSync(bytes)))
 assert.equal(world.get('0,64,0'),'minecraft:stone_bricks')
 assert.match(world.get('0,69,6'),/_door\[.*half=lower/)
 assert.match(world.get('0,65,12'),/_stairs\[.*facing=north/)
 assert.equal(world.get('0,64,13'),road().sidewalkMaterial)
 assert.throws(()=>apply(api.fresh(),{type:'building.add',x:0,z:0,y:318,style:'residential',entranceDesign:{plinthHeight:4}}),/高度/)
})

const multi={plinthHeight:2,entries:[
 {key:'main',porch:{depth:3,thresholdMaterial:'oak_planks'}},
 {key:'shop-2',required:false,porch:{depth:4,width:3,stairWidth:1,thresholdMaterial:'bricks',stairMaterial:'oak_stairs'}}
]}
function raster(objects,clips=[undefined]){
 const cells=new Map()
 for(const clip of clips)api.generate(objects,(x,y,z,state)=>{
  if(clip)assert.ok(api.inBounds(clip,x,y,z))
  cells.set([x,y,z].join(),state)
 },clip)
 return cells
}

test('独立门廊按门取踏步、净空和材料，四向负坐标分片、改高及重开保持一致',async()=>{
 for(const rotation of [0,90,180,270]){
  const original=apply(api.fresh(),{...shop,x:-17,z:-13,rotation,entranceDesign:multi})
  const [first]=original.objects
  assert.equal(first.entranceDesign.entries[0].porch.stairWidth,3)
  const p=apply(original,{type:'edit',id:first.id,set:{entranceDesign:{...multi,plinthHeight:4}}})
  const [b]=p.objects,groups=api.entryGroups(b)
  assert.equal(b.y,68)
  assert.deepEqual(groups.map(e=>e.lanes[0].run.length),[7,9,7,7,8])
  assert.equal(api.entranceReach(b),9)
  assert.equal(api.cost(b),raster([b]).size)
  const all=raster(p.objects),index=new api.SceneIndex(p.objects),joined=new Map()
  for(let x=-48;x<=16;x+=16)for(let z=-48;z<=16;z+=16){
   const box={minX:x,minZ:z,maxX:x+15,maxZ:z+15,minY:64,maxY:110}
   for(const [k,v] of raster(index.query(box),[box]))joined.set(k,v)
  }
  assert.deepEqual(joined,all)
  for(const [i,group] of groups.entries()){
   const {door,run}=group.lanes[0],support=q=>all.get([q.x,q.y-1,q.z].join())
   const surface=['smooth_stone','bricks','smooth_stone','smooth_stone','oak_planks'][i]
   const depth=[2,4,2,2,3][i]
   for(const q of [door,...run.slice(0,depth)])assert.equal(support(q),'minecraft:'+surface)
   for(const q of run.slice(depth,-1)){
    const material=i===1?'oak_stairs':'stone_brick_stairs'
    const facing=['north','east','south','west'][rotation/90]
    assert.ok(support(q).startsWith('minecraft:'+material+'[facing='+facing+','))
   }
   assert.equal(support(run.at(-1)),undefined)
  }
  const report=await api.auditDistrict(context(p),{ids:[b.id]},undefined,true)
  assert.ok(report.buildings[0].entries.every(e=>e.status==='pass'),JSON.stringify(report.issues))
  const {x,z}=groups[1].lanes[0].run.at(-1)
  const zone={id:'garden',name:'花园',minX:x,maxX:x,minZ:z,maxZ:z,minY:64,maxY:66}
  assert.throws(()=>apply({...p,zones:[zone]},{type:'edit',id:b.id,set:{floors:5}}),/shop-2.*保护区/)
 }
})

test('可选铺门逐门报告阻挡和未知材料，不替代必达门，房屋主门始终必达',async()=>{
 const p=apply(api.fresh(),{...shop,entranceDesign:multi}),[b]=p.objects
 const street=api.makeRoad('access',[-40,40].map(x=>point(x,64,18)),{width:7,sidewalk:3,lamps:false})
 const audit=async boxes=>{
  const block=api.feature('barrier','占道',64,boxes)
  return api.auditDistrict(context({...p,objects:[...p.objects,street,block]}),{ids:[b.id],includePath:true})
 }
 const barrier=(x,state='minecraft:bricks')=>[x,3,1,x,3,1,state]
 for(const state of ['minecraft:bricks','mod:unknown']){
  const pass=await audit([barrier(-5,state)]),[row]=pass.buildings
  assert.equal(pass.complete,true)
  assert.deepEqual([row.status,row.entryWidth,row.openWidth,row.roadId],['pass',4,4,street.id])
  assert.equal(row.entries[1].required,false)
  assert.equal(row.entries[1].status,state==='mod:unknown'?'unknown':'fail')
  assert.deepEqual(pass.issues.map(i=>[i.entryKey,i.severity]),[['shop-2','warning']])
 }
 const fail=await audit([barrier(-5),barrier(10)])
 assert.equal(fail.summary.fail,1)
 assert.deepEqual(fail.issues.map(i=>[i.entryKey,i.severity]),[['main','error'],['shop-2','warning']])
 const unknown=await audit([barrier(0,'mod:unknown')])
 assert.equal(unknown.complete,false)
 assert.equal(unknown.summary.unknown,1)
 for(const row of [{key:'main',required:false},{key:'shop-1',required:0},{key:'shop-1',porch:{width:7}},
  {key:'shop-1',porch:{depth:5}},{key:'shop-1',porch:{stairWidth:2}},{key:'shop-1',porch:{rails:true}},
  {key:'shop-1',porch:{width:3,stairWidth:5}},{key:'shop-1',porch:{thresholdMaterial:'air'}}])
  assert.throws(()=>apply(api.fresh(),{...shop,entranceDesign:{plinthHeight:2,entries:[row]}}))
 const invalid=structuredClone(p)
 delete invalid.objects[0].entranceDesign.entries[1].porch.depth
 assert.throws(()=>reopen(invalid),/入口配置不完整/)
})

test('入口属性单独启用、改尺寸、还原共享和必达，保留相邻门及首层家具',()=>{
 const first=apply(api.fresh(),{...shop,entranceDesign:multi}),[b]=first.objects
 const changed=(d,key,value)=>api.adjustEntrance(d,'shop-3',key,value)
 const d=changed(changed(changed(b.entranceDesign,'independent',true),'depth',1),'required',false)
 const save=entranceDesign=>apply(first,{type:'edit',id:b.id,set:{entranceDesign}})
 const [custom]=save(d).objects
 assert.deepEqual(custom.entranceDesign.entries.slice(0,2),b.entranceDesign.entries)
 assert.equal(custom.entranceDesign.entries[2].porch.depth,1)
 assert.equal(custom.entranceDesign.entries[2].required,false)
 assert.deepEqual(custom.floorPlans,b.floorPlans)
 const next=api.adjustEntrance(d,'','depth',3)
 assert.equal(next.entries[2].porch.depth,1)
 const reset=changed(changed(d,'independent',false),'required',true)
 assert.deepEqual(save(reset).objects,first.objects)
})
