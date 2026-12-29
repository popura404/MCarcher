import test from 'node:test'
import assert from 'node:assert/strict'
import {bundle} from './bundle.mjs'
import {context,estateSite} from './fixtures/estate.mjs'
import {parkSite} from './fixtures/park.mjs'
import {medianSite} from './fixtures/median.mjs'
import {waterfrontSite} from './fixtures/waterfront.mjs'

const {fresh,planDistrict,replanDistrict,districtProject,serialize,parseProject,initialView,generate,
 districtSpec,makeRoad,bounds,compileBoxes,makeBuilding,auditWalkWidth,reviewMaterials,interpretDistrict}=bundle(`
 export {planDistrict,replanDistrict} from './src/urban/plan'
 export {districtProject} from './src/urban/stage'
 export {fresh,serialize,parseProject,initialView,bounds} from './src/model'
 export {generate,makeRoad,makeBuilding} from './engine/index.ts'
 export {districtSpec} from './src/urban/spec'
 export {interpretDistrict} from './src/urban/intent'
 export {reviewMaterials} from './src/agent-plan'
 export {auditWalkWidth} from './src/streets/width'
 export {compileBoxes} from './src/structure'
`)
const point=(x,z)=>({x,y:64,z})
const streetArea={minX:-72,maxX:72,minZ:-25,maxZ:25,minY:64,maxY:88}
const road=(opts={})=>makeRoad('avenue',[-55,55].map(x=>point(x,0)),
 {width:7,sidewalk:4,sidewalkProfile:'arcade',lamps:false,...opts})
const site=(r=road())=>({...fresh(),objects:[r]})
const plan=(p,street,area=streetArea)=>planDistrict(context(p),{area,
 street:{roadId:p.objects[0].id,density:100,furniture:false,...street}})
const run=({project,area,landscape},extra)=>planDistrict(context(project),{area,landscape:{...landscape,...extra}})
const ready=c=>assert.ok(c.ready,JSON.stringify(c.issues))
const reopen=(p,c)=>parseProject(serialize(districtProject(p,c),initialView()))
const prefab=(id,x,y,z,X=x,Y=y,Z=z)=>compileBoxes(id,{x:0,y:0,z:0},id,[[x,y,z,X,Y,Z,'minecraft:stone']],
 {cells:0,volume:0,writes:0})
const items=(c,key)=>(c.street??c.landscape).record.links.filter(l=>l.key.startsWith(key+'-'))
 .map(l=>c.items.find(o=>o.id===l.id))

test('树高、真实水平半径及步道上方净空按最终树形复核，树冠不跨步道时向外退让',async()=>{
 const p=site(),walk=new Set()
 const emit=()=>{}
 emit.roadSurface=s=>{if(s.kind==='sidewalk')walk.add([s.x,s.z].join())}
 generate(p.objects,emit)
 for(const [height,radius,shade] of [[5,1,false],[9,3,true],[9,3,false],[14,5,false]]){
  const c=await plan(p,{heightRange:[height,height],crownRadius:radius,allowCanopyOverWalk:shade})
  ready(c)
  assert.ok(c.street.trees>=12)
  assert.equal(c.street.width.minimum,4)
  let over=false,spread=0
  for(const tree of items(c,'tree')){
   const leaves=[]
   let root
   generate([tree],(x,y,z,state)=>{
    if(state==='minecraft:rooted_dirt')root={x,z}
    if(!state.includes('_leaves'))return
    assert.match(state,/persistent=true/)
    if(walk.has([x,z].join())){over=true;assert.ok(y>=69)}
    leaves.push({x,z})
   })
   assert.equal(bounds(tree).maxY,64+height)
   for(const {x,z} of leaves)spread=Math.max(spread,Math.hypot(x-root.x,z-root.z))
  }
  assert.equal(over,shade)
  assert.equal(spread,radius)
  const q=reopen(p,c),again=await plan(q,{})
  ready(again)
  assert.deepEqual(again.batches,[])
 }
})

test('开关避窗仅影响外侧缓冲带，不能穿楼或碰入口，非法参数及伪造存档被拒绝',async()=>{
 const p=site(),home=makeBuilding('home',-15,64,10,{width:21,depth:11,style:'residential'})
 p.objects.push(home)
 const settings={heightRange:[9,9],crownRadius:1}
 const strict=await plan(p,{...settings,avoidWindows:true}),relaxed=await plan(p,{...settings,avoidWindows:false})
 ready(strict);ready(relaxed)
 assert.ok(strict.street.trees<relaxed.street.trees)
 for(const [candidate,gap] of [[strict,3],[relaxed,0]])for(const tree of items(candidate,'tree')){
  const b=bounds(home)
  generate([tree],(x,y,z)=>assert.ok(x<b.minX-gap||x>b.maxX+gap||z<b.minZ-gap||z>b.maxZ+gap))
 }
 for(const bad of [{heightRange:[4,7]},{heightRange:[9,7]},{heightRange:[8]},{heightRange:[9,10,11]},
  {heightRange:[7,15]},{crownRadius:0},{crownRadius:6},{coveragePercent:101},{streetscape:'stop'},
  {avoidWindows:1},{allowCanopyOverWalk:'yes'},{railing:true}])
  assert.throws(()=>districtSpec(p,{area:streetArea,street:{roadId:'avenue',...bad}}))
 const saved=JSON.parse(serialize(reopen(p,strict),initialView()))
 saved.streets[0].spec.heightRange=[12,4]
 assert.throws(()=>parseProject(JSON.stringify(saved)))
})

test('真实柱廊、候车棚及栏杆自动沿完整路缘布置，不覆盖路面，跨界手改和锁定件重开后保留',async()=>{
 for(const [profile,role,width] of [['arcade','arcade',4],['market','shelter',5],['riverside','railing',4]]){
  const p=site(road({sidewalkProfile:profile,sidewalk:width}))
  const c=await plan(p,{streetscape:'auto',density:0})
  ready(c)
  assert.equal(c.street.width.minimum,width)
  const fixtures=items(c,role),ground=new Set(),placed=new Set()
  assert.ok(fixtures.length>=4)
  assert.deepEqual([...reviewMaterials(fixtures,p).problems],[])
  generate(p.objects,(x,y,z)=>ground.add([x,z].join()))
  let covered=false
  for(const o of fixtures)generate([o],(x,y,z)=>{
   const key=[x,y,z].join()
   assert.ok(!placed.has(key))
   placed.add(key)
   if(ground.has([x,z].join())){covered=true;assert.ok(y>=69)}
  })
  assert.equal(covered,role!=='railing')
  const q=reopen(p,c),live=fixtures.map(o=>q.objects.find(v=>v.id===o.id))
  const again=await plan(q,{density:0})
  ready(again);assert.deepEqual(again.batches,[])
  const left=live.filter(o=>bounds(o).minX<0),right=live.filter(o=>bounds(o).minX>=0)
  right[0].locked=true
  right[1].name='自定设施'
  const change=await plan(q,{density:0,streetscape:'none'},{...streetArea,minX:0})
  ready(change)
  const after=reopen(q,change)
  for(const o of [...left,...right.slice(0,2)])assert.deepEqual(after.objects.find(t=>t.id===o.id),o)
  for(const o of right.slice(2))assert.ok(change.street.removed.includes(o.id))
 }
})

test('窄巷、架空障碍和保护范围不放顶棚',async()=>{
 const narrow=site(road({sidewalkProfile:'old-alley',sidewalk:1}))
 const a=await plan(narrow,{streetscape:'arcade',density:0})
 ready(a)
 assert.equal(a.street.furniture,0)
 assert.ok(a.issues.some(i=>i.code==='FACILITY_SPACE'))
 const p=site()
 p.objects.push(prefab('beam',-55,67,6,55,67,7))
 p.zones.push({minX:-55,maxX:55,minY:70,maxY:71,minZ:-10,maxZ:-6})
 const c=await plan(p,{streetscape:'arcade',density:0})
 ready(c)
 assert.equal(c.street.furniture,0)
 const voids=site()
 voids.objects.push(compileBoxes('hollow',{x:0,y:0,z:0},'下方挖空',
  [[-72,63,-25,72,63,25,'minecraft:air']],{cells:0,writes:0,volume:0}))
 const empty=await plan(voids,{streetscape:'shelter'})
 ready(empty)
 assert.equal(empty.street.furniture+empty.street.trees+empty.street.shrubs,0)
})

test('公园、隔离带、滨水和院内按叶片投影去重计覆盖，保留树木超过限额时提示',async()=>{
 for(const f of [parkSite,medianSite,waterfrontSite]){
  const env=await f(),extra={heightRange:[9,9],crownRadius:3,coveragePercent:10,allowCanopyOverWalk:false,
   ...(f===waterfrontSite?{railing:true}:{})}
  const c=await run(env,extra)
  ready(c)
  const {coverage}=c.landscape,columns=new Set()
  for(const t of items(c,'tree'))generate([t],(x,y,z,state)=>{if(state.includes('_leaves'))columns.add([x,z].join())})
  assert.equal(coverage.canopy,columns.size)
  assert.equal(coverage.limit,Math.floor(coverage.area/10))
  assert.ok(coverage.canopy>0&&coverage.canopy<=coverage.limit)
  if(f===waterfrontSite)assert.ok(items(c,'railing').length>4)
  const q=reopen(env.project,c),again=await run({...env,project:q},extra)
  ready(again)
  assert.deepEqual(again.batches,[])
  const tree=items(c,'tree')[0]
  q.objects.find(o=>o.id===tree.id).locked=true
  const sparse=await run({...env,project:q},{...extra,coveragePercent:0,minimumTrees:0})
  ready(sparse)
  assert.equal(sparse.landscape.trees,1)
  assert.ok(sparse.issues.some(i=>i.code==='CANOPY_RETAINED'))
 }
 const {project,ctx,spec}=estateSite()
 const p=reopen(project,await planDistrict(ctx,spec)),area={...spec.area,minZ:-64,maxZ:64}
 const a=await plan(p,{coveragePercent:10},area)
 ready(a);assert.ok(a.street.coverage.canopy>0)
 const b=await replanDistrict(context(p),a,{street:{coveragePercent:0}})
 ready(b);assert.equal(b.street.coverage.canopy,0)
 assert.ok(items(b,'tree').length>0)
})

test('公园只接入所在街段，跨街、同段障碍和整条道路的断点不可忽略',async()=>{
 const env=parkSite(),p=env.project,r=p.objects[0]
 const cross=x=>makeRoad('cross',[point(x,-52),point(x,72)],{width:7,sidewalk:4,lamps:false})
 p.objects.push(cross(-45))
 const c=await run(env,{})
 ready(c)
 assert.deepEqual(c.landscape.width.frontage,{axis:'x',min:-37,max:48})
 assert.equal(auditWalkWidth(p,r,2).passed,false)
 const beam=prefab('wall',42,65,28,42,66,31)
 p.objects.push(beam)
 assert.equal((await run(env,{})).ready,false)
 p.objects=[r,cross(0)]
 assert.equal((await run(env,{})).ready,false)
})

test('本地理解树形、覆盖率和设施，含糊要求不直接执行',()=>{
 const p=site(),request=text=>interpretDistrict(p,text,{area:streetArea})
 const answer=request('沿街绿化，候车棚，树高八至十二格，树冠半径三格，避窗，树冠不跨步道，树冠覆盖率上限15%')
 assert.deepEqual(answer.questions,[])
 const s=answer.spec.street
 assert.deepEqual(s.heightRange,[8,12])
 assert.equal(s.crownRadius,3)
 assert.equal(s.allowCanopyOverWalk,false)
 assert.equal(s.avoidWindows,true)
 assert.equal(s.coveragePercent,15)
 assert.equal(s.streetscape,'shelter')
 assert.ok(request('沿街绿化，候车棚和骑楼柱廊').questions.length)
 assert.ok(request('沿街绿化，树高八至十二').questions.length)
})
