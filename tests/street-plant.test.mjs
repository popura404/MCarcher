import test from 'node:test'
import assert from 'node:assert/strict'
import {bundle} from './bundle.mjs'
import {estateSite} from './fixtures/estate.mjs'

const {fresh,generate,makeRoad,reviewMaterials,compileBoxes,slotKey,plantStreet,streetSpec,validateStreets,
 auditWalkWidth,planDistrict,districtProject,auditEstate}=bundle(`
 export {fresh} from './src/model'
 export {generate,makeRoad} from './engine/index.ts'
 export {reviewMaterials} from './src/agent-plan'
 export {compileBoxes} from './src/structure'
 export {slotKey,plantStreet} from './src/streets/plant'
 export {streetSpec,validateStreets} from './src/streets/spec'
 export {auditWalkWidth} from './src/streets/width'
 export {planDistrict} from './src/urban/plan'
 export {districtProject} from './src/urban/stage'
 export {auditEstate} from './src/estate/audit'
`)
const point=(x,z=0)=>({x,y:64,z})
const area={minX:-72,maxX:72,minZ:-20,maxZ:20,minY:64,maxY:88}
const street=(options={},line=[point(-56),point(56)])=>makeRoad('main',line,{width:7,sidewalk:3,lamps:false,...options})
const site=(road=street(),...others)=>({...fresh(),objects:[road,...others]})
function run(p,options={},box=area,keep=new Map(),signal){
 const road=p.objects[0],s=streetSpec(p,{roadId:road.id,density:100,furniture:false,...options})
 return plantStreet(p,road,s,box,keep,signal)
}
function check(p,items,box=area){
 const occupied=new Set()
 generate(p.objects,(x,y,z)=>occupied.add([x,y,z].join()))
 const roots=[]
 for(const o of items){
  assert.match(o.id,/^(tree|bush|seat|lamp|box)-[a-z0-9-]{1,56}$/)
  generate([o],(x,y,z,state)=>{
   const key=[x,y,z].join()
   assert.ok(!occupied.has(key),'重复写入 '+key)
   occupied.add(key)
   assert.ok(x>=box.minX&&x<=box.maxX&&y>=box.minY&&y<=box.maxY&&z>=box.minZ&&z<=box.maxZ)
   if(state.includes('_leaves'))assert.match(state,/persistent=true/)
   if(state==='minecraft:rooted_dirt')roots.push({x,y,z,id:o.id})
  })
 }
 assert.equal(new Set(items.map(o=>slotKey(o.id))).size,items.length)
 assert.deepEqual([...reviewMaterials(items,p).problems],[])
 return roots
}

test('固定里程与种子可重放，直线加控制点不改树形，稀疏采样保留相同槽位',()=>{
 const p=site(),before=structuredClone(p),dense=run(p),sparse=run(p,{density:40})
 assert.deepEqual(before,p)
 assert.equal(dense.target,24)
 assert.equal(dense.trees,dense.target)
 assert.equal(check(p,dense.items).length,dense.trees)
 assert.deepEqual(run(site(street({},[point(-56),point(-6),point(56)]))),dense)
 assert.ok(sparse.trees>0&&sparse.trees<dense.trees)
 assert.ok(sparse.items.every(o=>dense.items.some(t=>t.id===o.id)))
 assert.equal(run(p,{density:0}).items.length,0)
 assert.notDeepEqual(run(p,{seed:34}),dense)
 assert.deepEqual(run(p,{density:40}),sparse)
 for(const palette of ['camphor','banyan','flame'])check(p,run(p,{palette}).items)
})

test('偶数车道、斜线和折线逐方块保留铺装、净空和路灯',()=>{
 const box={...area,minZ:-72,maxZ:72}
 for(const line of [[point(-52),point(52)],[point(0,52),point(0,-52)],
  [point(-48,-48),point(48,48)],[point(-50),point(0),point(0,50)]]){
  const road=street({width:6,sidewalk:4,lamps:true,clearance:4},line),p=site(road)
  const r=run(p,{furniture:true},box)
  assert.ok(r.trees>0)
  assert.equal(check(p,r.items,box).length,r.trees)
  const proposed={...p,objects:[road,...r.items]}
  assert.equal(auditWalkWidth(proposed,road,2).minimum,auditWalkWidth(p,road,2).minimum)
 }
})

test('支路留出视距，远端物件不重排，保护区与高架设施只限制实际相交的高度',()=>{
 const road=street(),base=run(site(road))
 const p=site(road,makeRoad('cross',[point(0,-30),point(0,30)],{width:5,sidewalk:2,lamps:false}))
 const r=run(p,{setback:5}),roots=check(p,r.items)
 assert.ok(roots.every(q=>Math.abs(q.x)>=10))
 assert.ok(r.skipped.some(q=>q.reason.includes('路口')))
 for(const q of roots.filter(q=>Math.abs(q.x)>35))assert.deepEqual(
  r.items.find(o=>o.id===q.id),base.items.find(o=>o.id===q.id))
 const beam=compileBoxes('beam',point(0),'梁',[[-70,8,-17,70,16,17,'minecraft:stone']],{cells:0,writes:0,volume:0})
 const under=site(road,beam),low=run(under)
 assert.equal(low.trees,base.trees)
 assert.ok(low.items.every(o=>o.name.startsWith('小型')))
 check(under,low.items)
 const zones=[{...area,minY:68,maxY:68,id:'reserved',name:'保留净空'}]
 const constrained=run({...site(road),zones})
 assert.equal(constrained.shrubs,base.trees)
 assert.ok(constrained.skipped.every(q=>q.reason.includes('保护区')))
 assert.deepEqual(constrained.items.map(o=>slotKey(o.id)),base.items.map(o=>o.id))
})

test('锁定、手动移动及已降级的保留物既占用槽位也参与真实碰撞',()=>{
 const p=site(),full=run(p),roots=check(p,full.items)
 const first=full.items[0],from=roots[0],to=roots.find(q=>q.id!==first.id&&q.z===from.z)
 const locked={...first,id:'scene-frozen',x:first.x+to.x-from.x,locked:true}
 const tiny=run(p,{}, {...area,maxY:65})
 const bush=tiny.items.find(o=>![first.id,to.id].includes(slotKey(o.id)))
 const fixed={...bush,id:'scene-trimmed',manual:true}
 const keep=new Map([[first.id,locked],[bush.id,fixed]]),saved=structuredClone(keep)
 const existing=site(p.objects[0],locked,fixed),r=run(existing,{},area,keep)
 assert.equal(r.target,full.target-2)
 assert.ok(r.items.every(o=>![first.id,slotKey(bush.id)].includes(slotKey(o.id))))
 assert.ok(r.skipped.some(q=>q.key===to.id))
 check(existing,r.items)
 assert.deepEqual(saved,keep)
 const local={...area,minX:-42,maxX:-12,maxY:71}
 const revised=run(existing,{furniture:true},local,keep)
 assert.ok(revised.items.length)
 check(existing,revised.items,local)
 assert.equal(run(p,{}, {...area,minY:65}).items.length,0)
 assert.throws(()=>run(p,{},area,new Map(),AbortSignal.abort()),{name:'AbortError'})
 const links=['tree-a','bush-a'].map((key,i)=>({key,id:'old-'+i,digest:'a-b'}))
 const record={version:1,area,spec:streetSpec(p,{roadId:'main'}),links}
 assert.throws(()=>validateStreets({...fresh(),streets:[record]},b=>b),/槽位/)
})

test('六栋院内、院外分别布置，完整保留门洞、院墙、接驳和逐楼通达',async()=>{
 const {ctx,project,road,spec}=estateSite()
 const p=districtProject(project,await planDistrict(ctx,spec))
 const r=run(p,{furniture:true},spec.area)
 assert.equal(check(p,r.items,spec.area).length,r.trees)
 for(const role of ['tree','bush','lamp','box','seat'])assert.ok(r.items.some(o=>o.id.startsWith(role+'-')),role)
 assert.ok(r.items.some(o=>o.id.startsWith('tree-')&&o.id.includes('-yard-')))
 assert.ok(!run(p,{yard:false,furniture:true},spec.area).items.some(o=>o.id.includes('-yard-')))
 const proposal={...p,objects:[...p.objects,...r.items]}
 const audit=await auditEstate(proposal,p.estates[0])
 assert.equal(audit.access.passed,6)
 assert.deepEqual(audit.issues,[])
 assert.equal(auditWalkWidth(proposal,road,3).passed,true)
 const detached=structuredClone(p)
 detached.estates[0].spec.estate.gates[0].targetRoadIds=['other']
 const incomplete={...p,objects:p.objects.filter(o=>o.id!==p.estates[0].wallIds[0])}
 for(const blocked of [detached,incomplete]){
  const outside=run(blocked,{furniture:true},spec.area)
  assert.ok(outside.items.length&&!outside.items.some(o=>o.id.includes('-yard-')))
  const b=spec.estate.boundary
  generate(outside.items,(x,y,z)=>assert.ok(x<b.minX||x>b.maxX||z<b.minZ||z>b.maxZ))
 }
})

test('单轮与累计物件预算均有限，超出的候选记录点位和原因',()=>{
 const box={...area,minX:-512,maxX:511}
 const p=site(street({},[point(-490),point(490)]))
 assert.throws(()=>run(p,{}, {...box,maxX:512}),/选区/)
 const r=run(p,{spacing:7},box)
 assert.equal(r.items.length,256)
 assert.ok(r.skipped.some(q=>q.reason.includes('上限')))
 const kept=new Map(Array.from({length:500},(_,i)=>['box-old-'+i,{...r.items[0],id:'old-'+i,x:2000+i*16}]))
 const small=run({...p,objects:[...p.objects,...kept.values()]},{spacing:7},box,kept)
 assert.equal(small.items.length,12)
})
