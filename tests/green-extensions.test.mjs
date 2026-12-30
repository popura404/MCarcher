import test from 'node:test'
import assert from 'node:assert/strict'
import {bundle} from './bundle.mjs'
import {context} from './fixtures/estate.mjs'
import {waterfrontSite} from './fixtures/waterfront.mjs'

const {fresh,design,bounds,generate,makeBuilding,makeRoad,initialView,serialize,parseProject,compileBoxes,
 planDistrict,districtProject,districtSpec,interpretDistrict,windowRays,reviewTreeChanges,treeReviewError}=bundle(`
 export {fresh,design,bounds,initialView,serialize,parseProject} from './src/model'
 export {generate,makeBuilding,makeRoad} from './engine/index.ts'
 export {compileBoxes} from './src/structure'
 export {planDistrict} from './src/urban/plan'
 export {districtProject} from './src/urban/stage'
 export {districtSpec} from './src/urban/spec'
 export {interpretDistrict} from './src/urban/intent'
 export {windowRays} from './src/streets/windows'
 export {reviewTreeChanges,treeReviewError} from './src/streets/tree-review'
`)
const run=(p,s)=>planDistrict(context(p),s)
const ready=c=>assert.ok(c.ready,JSON.stringify(c.issues))
const reopen=(p,c)=>parseProject(serialize(districtProject(p,c),initialView()))
const byId=(p,id)=>p.objects.find(o=>o.id===id)
const route=p=>byId(p,p.landscapes[0].links.find(l=>l.key.startsWith('path-waterfront-')).id)
const change=(p,path,patch)=>({...p,objects:p.objects.map(o=>o===path?{...o,...patch}:o)})
const over=(p,x,y,z,state)=>({...p,objects:[...p.objects,compileBoxes('overlay',{x,y,z},'测试',
 [[0,0,0,0,0,0,'minecraft:'+state]],{cells:0,writes:0,volume:0})]})

// Independently flood all complete cross-sections. A one-cell connection
// at an elbow would leave anchors or parts of the paving unreachable.
function connected(cells,k){
 const tiles=new Set(cells.map(({x,z})=>[x,z].join())),used=new Set(),starts=new Set()
 function visit(x,z){
  if(starts.has([x,z].join()))return
  const keys=[]
  for(let i=x;i<x+k;i++)for(let j=z;j<z+k;j++){
   const key=[i,j].join()
   if(!tiles.has(key))return
   keys.push(key)
  }
  starts.add([x,z].join())
  keys.forEach(key=>used.add(key))
  for(const [dx,dz] of [[1,0],[0,1],[-1,0],[0,-1]])visit(x+dx,z+dz)
 }
 for(const {x,z} of cells)if(!starts.size)visit(x,z)
 assert.ok(starts.size>100)
 assert.deepEqual(used,tiles)
}
const base=await waterfrontSite()
test('沿弯曲水岸新建连续等高步道，净宽 2–4 格，既有堤岸、纤道和栏杆不动',async()=>{
 const {project,area,landscape}=base
 const old=await run(project,{area,landscape})
 ready(old)
 assert.equal(old.landscape.paths,0)
 const works=new Set()
 design(project.objects,(x,_,z)=>works.add([x,z].join()))
 for(const clearWidth of [2,3,4]){
  const spec={area,landscape:{...landscape,clearWidth,promenade:true,railing:true}}
  const c=await run(project,spec)
  ready(c)
  assert.equal(c.landscape.paths,1)
  const p=reopen(project,c),o=route(p),cells=[]
  assert.deepEqual(byId(p,landscape.targetId),project.objects[0])
  generate([o],(x,y,z,state)=>{
   assert.ok(!works.has([x,z].join()))
   assert.equal(y,project.ground)
   assert.equal(state,'minecraft:smooth_stone')
   cells.push({x,z})
  })
  connected(cells,clearWidth)
  const again=await run(p,spec)
  ready(again)
  assert.deepEqual(again.batches,[])
  const half=await run(p,{area:{...area,minX:0},landscape:{...spec.landscape,density:30}})
  ready(half)
  assert.deepEqual(route(reopen(p,half)),o)
  assert.ok(half.landscape.retained.includes(o.id))
 }
})

test('滨水步道确认后复核铺面最终归属、两格净空和支撑，局部改宽与误删保留件不放行',async()=>{
 const {project,area,landscape}=base
 const spec={area,landscape:{...landscape,promenade:true}}
 const p=reopen(project,await run(project,spec)),path=route(p)
 let pos
 generate([path],(x,y,z)=>{pos??={x,y,z}})
 const {x,y,z}=pos
 const locked=change(p,path,{locked:true})
 for(const [dy,state] of [[-1,'air'],[0,'air'],[0,'smooth_stone'],[1,'stone'],[2,'stone']]){
  const bad=over(locked,x,y+dy,z,state),report=reviewTreeChanges(locked,bad)
  assert.match(treeReviewError(report),/滨水步道/)
  assert.ok(report.issues.some(i=>i.code==='WATERFRONT_PATH'&&i.id===path.id&&i.point.y===y+dy))
  const c=await run(bad,spec)
  assert.equal(c.ready,false)
  assert.ok(c.issues.some(i=>i.code==='WATERFRONT_PATH'))
  assert.throws(()=>districtProject(bad,c))
  assert.equal(treeReviewError(reviewTreeChanges(bad,locked)),undefined)
 }
 assert.match(treeReviewError(reviewTreeChanges(p,change(p,path,{hidden:true}))),/步道/)
 assert.match(treeReviewError(reviewTreeChanges(p,change(p,path,{z:path.z+6}))),/岸线工程重叠/)
 const remove={area,landscape:{...landscape,promenade:false}}
 assert.equal((await run(locked,remove)).ready,false)
 assert.equal((await run(p,{...remove,area:{...area,minX:0}})).ready,false)
 const c=await run(p,remove)
 ready(c)
 assert.ok(c.landscape.removed.includes(path.id))
 assert.equal(c.landscape.paths,0)
 const high=await run(project,{area:{...area,minY:project.ground+1},landscape:spec.landscape})
 assert.equal(high.ready,false)
 assert.ok(high.issues.some(i=>i.message.includes('等高干地')))
})

test('逐窗同高退让保留实墙与裙楼上方空间，重开和保留树复核仍看真实窗位',async()=>{
 const area={minX:-72,maxX:72,minZ:-25,maxZ:25,minY:64,maxY:88}
 const road=makeRoad('avenue',[-55,55].map(x=>({x,y:64,z:0})),{width:7,sidewalk:4,sidewalkProfile:'arcade',lamps:false})
 const home=makeBuilding('home',-15,64,10,{width:21,depth:11,style:'residential'})
 const p={...fresh(),objects:[road,home]},b=bounds(home),rays=new Set()
 windowRays(home,area,()=>{},(x,y,z)=>rays.add([x,y,z].join()))
 let windows=0,solid=0
 generate([home],(x,y,z,state)=>{
  if(z!==b.minZ)return
  const glass=state===home.glass
  if(glass)windows++
  else solid++
  for(let i=1;i<=4;i++)assert.equal(rays.has([x,y,z-i].join()),i<=3&&glass)
 })
 assert.ok(windows&&solid)
 const street={roadId:road.id,density:100,crownRadius:1,heightRange:[9,9],furniture:false}
 const loose=await run(p,{area,street:{...street,avoidWindows:false}})
 const strict=await run(p,{area,street:{...street,avoidWindows:true}})
 const c=await run(p,{area,street:{...street,windowSight:true}})
 for(const item of [loose,strict,c])ready(item)
 assert.ok(strict.street.trees<c.street.trees&&c.street.trees<loose.street.trees)
 generate(c.items.filter(o=>o.kind==='prefab'),(x,y,z)=>assert.ok(!rays.has([x,y,z].join())))
 const saved=reopen(p,c),again=await run(saved,{area,street})
 ready(again)
 assert.deepEqual(again.batches,[])
 const existing=reopen(p,loose),[record]=existing.streets
 const updated={...existing,streets:[{...record,spec:{...record.spec,windowSight:true,avoidWindows:true,minimumTrees:loose.street.trees}}]}
 const report=reviewTreeChanges(existing,updated)
 assert.ok(report.issues.some(i=>i.code==='TREE_SITE'&&i.blockerId===home.id&&i.message.includes('窗')))
 assert.ok(treeReviewError(report))
 assert.throws(()=>districtSpec(p,{area,street:{...street,windowSight:true,avoidWindows:false}}))
 assert.throws(()=>districtSpec(p,{area,street:{...street,windowSight:'yes'}}))
})

test('本地理解可显式要求新建滨水步道与逐窗退让，含糊或冲突指令不自动执行',()=>{
 const {project,area,landscape}=base
 const ask=text=>interpretDistrict(project,text,{area})
 const answer=ask('沿岸绿化，新建连续滨水步道，净宽三格，逐窗避让')
 assert.deepEqual(answer.questions,[])
 const s=answer.spec.landscape
 assert.ok(s.windowSight&&s.avoidWindows&&s.promenade)
 assert.equal(s.clearWidth,3)
 assert.ok(ask('滨水绿化，不要新建滨水步道').questions.length)
 assert.throws(()=>districtSpec(project,{area,landscape:{...landscape,promenade:1}}))
})
