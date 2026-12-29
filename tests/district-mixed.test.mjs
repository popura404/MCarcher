import test from 'node:test'
import assert from 'node:assert/strict'
import {join} from 'node:path'
import {temporary} from '../world/test/fixtures.cjs'
import {openWorld,blockAt} from '../world/index.cjs'
import {bundle} from './bundle.mjs'

const {auditDistrict,districtCandidate,districtRoadAccess,SceneIndex,makeBuilding,makeRoad,gradedRoad,fresh,
 compileBoxes,checkRoutes,createGrid,createSession,workspace}=bundle(`
 export {auditDistrict} from './src/district-audit'
 export {districtRoadAccess} from './src/district-sample'
 export {districtCandidate} from './src/district-candidate'
 export {SceneIndex} from './src/spatial'
 export {fresh} from './src/model'
 export {compileBoxes} from './src/structure'
 export {checkRoutes} from './src/transport/graph'
 export {createGrid} from './src/terrain/grid'
 export {makeBuilding,makeRoad,gradedRoad} from './engine/index.ts'
 export {createSession} from './mcp/session'
 export {workspace} from './mcp/workspace'
`)
const p=(x,y,z)=>({x,y,z})
const grade=(id,points,kind,options)=>gradedRoad(id,points,kind,{lamps:false,...options})
const home=makeBuilding('home',0,64,0,{style:'residential',width:21,depth:21,floors:5})
const street=makeRoad('street',[p(-50,64,32),p(50,64,32)])
const other=grade('other',[p(-19,64,-15),p(-19,64,10)],'L1')
const express=grade('express',[p(-60,64,35),p(60,64,35)],'L1')
const alley=grade('alley',[p(10,64,22),p(10,64,44)],'L6')
const blocks=(id,...boxes)=>compileBoxes(id,p(0,0,0),id,boxes,{cells:0,writes:0,volume:0})
const one=(id,x,y,z,state='minecraft:bricks')=>blocks(id,[x,y,z,x,y,z,state])
const wall=one('wall',10,65,21)
const context=objects=>({project:{...fresh(),objects},index:new SceneIndex(objects),
 async readChunks(){assert.fail('unexpected IO')},restore(){}})
const args={ids:['home'],includePath:true}
const audit=(objects,radius=16)=>auditDistrict(context(objects),{...args,radius})
function nearest(r,dx=0,dz=0){
 const [b]=r.buildings
 assert.equal(r.complete,true)
 assert.equal(b.status,'pass')
 assert.equal(b.roadId,'street')
 assert.equal(b.distance,6)
 assert.deepEqual(b.target,p(10+dx,65,27+dz))
 assert.deepEqual(b.path,[p(10+dx,65,21+dz),b.target])
}
function blocked(r,id,at){
 assert.equal(r.buildings[0].status,'fail')
 assert.equal(r.buildings[0].distance,null)
 assert.equal(r.issues[0].code,'ENTRY_BLOCKED')
 assert.equal(r.issues[0].blockerId,id)
 assert.deepEqual(r.issues[0].at,at)
}

test('ordinary sidewalks and lanes keep their roles when an unrelated L1 enters the same raster tile',async()=>{
 const lane=makeRoad('lane',[p(-50,64,24),p(50,64,24)],{width:3,sidewalk:0})
 for(const radius of [8,12,13,14,15,16,20,32]){
  nearest(await audit([street,home],radius))
  nearest(await audit([street,home,other],radius))
  nearest(await audit([other,home,street],radius))
  nearest(await audit([street,lane,home,other],radius))
 }
})

test('moving past negative chunk and tile seams, hidden roads and remote paths preserves the nearest target',async()=>{
 for(const n of [1,15,16,31,32,33])for(const d of [-n,n]){
  const shift=points=>points.map(({x,y,z})=>p(x+d,y,z+d))
  const base=[{...home,x:d,z:d},{...street,points:shift(street.points)}]
  const l1=grade('l1',shift(other.points),'L1'),l7=grade('l7',shift(other.points),'L7')
  nearest(await audit([...base,l1],15),d,d)
  nearest(await audit([...base,l7,{...l1,hidden:true}],32),d,d)
 }
})

test('a desktop wall proposal and its own road index cannot contaminate the draft',async()=>{
 const vp=context([street,home,other])
 const candidate=(...items)=>auditDistrict(districtCandidate(vp,[home,...items]),args)
 nearest(await auditDistrict(vp,args))
 blocked(await candidate(street,other,wall),'wall',p(10,65,21))
 assert.equal((await candidate({...alley,id:street.id})).buildings[0].distance,0)
 nearest(await auditDistrict(vp,args))
})

test('a same-height L1 and L6 forbid walking even when the shared lane wins, but an overpass does not',async()=>{
 const site=context([express,alley]).project
 const terrain=createGrid(site,{minX:-70,maxX:70,minY:-64,maxY:319,minZ:-30,maxZ:110})
 const [route]=checkRoutes(site,terrain,[{id:'walk',mode:'walk',from:p(10,64,21),to:p(10,64,28)}])
 assert.equal(route.reachable,false)
 assert.ok(route.issues.some(i=>i.code==='ACCESS_FORBIDDEN'))
 blocked(await audit([home,express],32),'express',p(10,64,21))
 for(const both of [[express,alley],[alley,express]]){
  const r=await audit([home,...both],32)
  blocked(r,'alley',p(10,64,21))
  assert.equal(r.issues[0].roadId,'express')
  assert.match(r.issues[0].hint,/同层交汇/)
 }
 const bridge=grade('bridge',[p(-60,70,35),p(60,70,35)],'L1',
  {layer:1,spans:[{kind:'bridge',from:0,to:120,keepWater:true,pierSpacing:12}]})
 for(const items of [[home,alley],[home,bridge,alley]]){
  const r=await audit(items,32),[b]=r.buildings
  assert.equal(r.complete,true)
  assert.equal(b.status,'pass')
  assert.equal(b.distance,0)
  assert.equal(b.roadId,'alley')
  assert.deepEqual(b.target,p(10,65,21))
 }

 // Structure work is subject to the same final clearance check as a wall.
 bridge.network.works=[{x:10,z:21,lo:65,hi:69,state:'minecraft:stone',role:'pier'}]
 blocked(await audit([home,bridge,{...alley,clearance:0}]),'bridge',p(10,65,21))
 const tunnel=grade('tunnel',alley.points,'L6',{spans:[{kind:'tunnel',from:0,to:22,clearance:1}]})
 tunnel.network.works=[{x:10,z:21,lo:66,hi:66,state:'minecraft:stone',role:'lining'}]
 blocked(await audit([home,tunnel]),'tunnel',p(10,66,21))
})

test('pedestrian restrictions, crossings and lamp posts distinguish traversal from stopping',async()=>{
 const closed=grade('closed',alley.points,'L6',{pedestrians:false})
 blocked(await audit([home,closed]),'closed',p(10,64,21))
 const zebra=grade('zebra',[p(-50,64,24),p(50,64,24)],'L4',
  {section:[{kind:'lane',width:3}],crossings:[{id:'stripe',...p(10,64,24),width:3}]})
 nearest(await audit([home,street,zebra]))
 const none=await audit([home,zebra])
 assert.equal(none.buildings[0].status,'not_applicable')
 assert.equal(none.issues[0].code,'NO_SIDEWALK_TARGET')
 const lamps={lamps:true,lampSpacing:12}
 for(const [road,z] of [[{...street,...lamps},27],[grade('lit',street.points,'L4',lamps),28]]){
  // A post is directly in front of the entrance at x=4.
  const [b]=(await audit([{...home,x:-6},other,road])).buildings
  assert.equal(b.distance,z-21+1)
  assert.equal(Math.abs(b.target.x-4),1)
  assert.equal(b.target.z,z)
 }
})

test('same-state overlays remove ownership, a sealed exit still has a target, and separate entrances use the correct deck',async()=>{
 const paint=one('paint',10,64,27,street.sidewalkMaterial)
 const r=await audit([home,street,other,paint])
 assert.equal(r.buildings[0].distance,7)
 assert.ok(r.issues.some(i=>i.code==='SIDEWALK_OCCUPIED'&&i.blockerId==='paint'&&i.roadId==='street'))
 const brick='minecraft:bricks'
 const cage=blocks('cage',[9,65,21,9,65,21,brick],[11,65,21,11,65,21,brick],[10,65,22,10,65,22,brick])
 const sealed=await audit([home,street,other,cage])
 assert.equal(sealed.buildings[0].status,'fail')
 assert.equal(sealed.issues[0].code,'NO_WALKABLE_PATH')

 const shop={...home,id:'shop',style:'shop',x:50,rotation:90}
 const raised=grade('upper',[p(-50,67,31),p(50,67,31)],'L7',{layer:1})
 const vp=context([home,shop,street,other,raised,one('post',49,65,10)])
 const both=await auditDistrict(vp,{...args,ids:['home','shop']})
 nearest(both)
 const b=both.buildings[1]
 assert.equal(b.entryWidth,2);assert.equal(b.openWidth,1)
 assert.deepEqual(b.start,p(49,65,11))
 assert.deepEqual(b.target,p(49,65,27))
 assert.equal(b.distance,16)
 assert.ok(both.issues.some(i=>i.code==='ENTRY_PARTIAL'&&i.blockerId==='post'))
})

test('incomplete owner or junction evidence cannot become a pass, a no-target verdict or a false obstruction',async()=>{
 const map=new Map([['alley',alley],['express',express],['street',street]])
 const surface={...p(10,64,21),roadId:'alley',kind:'lane'}
 assert.deepEqual(districtRoadAccess(surface,map),{code:'UNKNOWN_ROAD',id:'alley'})
 const cell={kind:'shared',junction:true}
 assert.deepEqual(districtRoadAccess({...surface,cell},map),{code:'UNKNOWN_ROAD',id:'alley'})
 const ids=['street','express']
 const legacy={...surface,roadId:'street',kind:'sidewalk',cell:{...cell,kind:'sidewalk',roadIds:ids}}
 assert.deepEqual(districtRoadAccess(legacy,map),{code:'ACCESS_FORBIDDEN',id:'express'})
 assert.equal(districtRoadAccess({...legacy,cell:{...legacy.cell,junction:false}},map),'target')

 // Simulate a stale index yielding owners absent from the captured project.
 for(const [objects,known,id,missing] of [
  [[home,street,other],[home,other],'street','street'],
  [[home,alley,express],[home,alley],'alley','express']
 ]){
  const vp=context(objects)
  vp.project.objects=known
  const r=await auditDistrict(vp,args)
  assert.equal(r.complete,false)
  assert.equal(r.summary.unknown,1)
  assert.equal(r.issues[0].code,'UNKNOWN_ROAD')
  assert.equal(r.issues[0].blockerId,id)
  assert.equal(r.issues[0].roadId,missing)
  assert.equal(r.issues[0].at.y,64)
 }
 const vp=context([home,alley,wall])
 vp.project.objects=[home,wall]
 blocked(await auditDistrict(vp,args),'wall',p(10,65,21))
 const collision=await audit([home,street,other,one('shape',10,65,21,'mod:unknown')])
 assert.equal(collision.summary.unknown,1)
 assert.equal(collision.issues[0].code,'UNKNOWN_COLLISION')
})

test('the same mixed project survives MCP draft, independent candidate, export and Java chunk readback',async t=>{
 const tmp=await temporary(),signal=new AbortController().signal
 let session,world
 t.after(async()=>{try{await world?.close();await session?.close()}finally{await tmp.cleanup()}})
 const vp=context([home,street,other])
 await workspace(tmp.dir).save(vp.project,'mixed.mcs',undefined,signal)
 session=await createSession({root:tmp.dir,enabled:[]})
 let {revision}=await session.call('studio_status',{},signal)
 async function call(name,data){
  const r=await session.call(name,{revision,...data},signal)
  revision=r.revision
  return r
 }
 await call('open_project',{mode:'open',path:'mixed.mcs'})
 const query={...args,radius:15}
 const draft=await call('inspect_district',query)
 nearest(draft)
 const plan=await call('validate_design',{operations:[{type:'structure.add',x:10,y:65,z:21,
  boxes:[[0,0,0,0,0,0,'minecraft:bricks']]}]})
 blocked(await call('inspect_district',{...query,planId:plan.planId}),plan.ids[0],p(10,65,21))
 assert.deepEqual(await call('inspect_district',query),draft)
 await call('export_design',{format:'world',path:'mixed'})
 world=await openWorld(join(tmp.dir,'mixed'))
 const chunk=await world.getChunk(0,1,true)
 for(let z=21;z<=27;z++){
  assert.equal(blockAt(chunk,10,65,z),'minecraft:air')
  assert.equal(blockAt(chunk,10,66,z),'minecraft:air')
 }
 assert.equal(blockAt(chunk,10,64,27),street.sidewalkMaterial)
 vp.world={...world.info,serial:1}
 vp.readChunks=world.getChunks
 const restored=await auditDistrict(vp,query)
 assert.deepEqual(restored.buildings,draft.buildings)
 assert.ok(restored.stats.chunks>0)
 vp.readChunks=async()=>[]
 const missing=await auditDistrict(vp,query)
 assert.equal(missing.summary.unknown,1)
 assert.equal(missing.issues[0].code,'UNKNOWN_CHUNK')
})
