import test from 'node:test'
import assert from 'node:assert/strict'
import {bundle} from './bundle.mjs'
import {flatSite,planningContext} from './fixtures/planning.mjs'
import {join} from 'node:path'
import {temporary} from '../world/test/fixtures.cjs'
import {verifyUrbanWorld} from '../tools/urban-example.mjs'
const api=bundle(`
 export * from './engine/index.ts'
 export {fresh,parseProject,serialize,initialView} from './src/model'
 export {updateGroup,detachGroup,copyGroup,removeGroup} from './src/assembly'
 export {cost} from './src/design-limits'
 export {proposal} from './src/planner'
 export {inspectBuilding} from './src/inspect-building'
 export {SceneIndex} from './src/spatial'
 export {compile} from './src/compile-worker'
 export {createGrid} from './src/terrain/grid'
 export {planFrontage} from './src/frontage'
 export {districtSpec} from './src/urban/spec'
 export {planDistrict,replanDistrict} from './src/urban/plan'
 export {districtProject} from './src/urban/stage'
 export {createSession} from './mcp/session'
 export {workspace} from './mcp/workspace'
`)
const key=(x,y,z)=>[x,y,z].join()
const home=(h,rotation=0,design={plinthHeight:h})=>api.makeBuilding('home',-96,64+h,47,
 {style:'residential',width:17,depth:17,rotation,entranceDesign:design})
const propose=(p,...operations)=>({...p,objects:api.proposal(JSON.stringify({operations}),p).objects})
const reopen=p=>api.parseProject(api.serialize(p,api.initialView()))
const blocks=(items,boxes=[undefined])=>{
 const cells=new Map()
 for(const box of boxes)api.generate(items,(x,y,z,s)=>{
  const k=key(x,y,z)
  assert.ok(!cells.has(k),'重复写入 '+k)
  if(box)assert.ok(api.inBounds(box,x,y,z),'越过裁剪边界 '+k)
  cells.set(k,s)
 },box)
 return cells
}
test('A01 · 关闭新入口保留旧方块，拒绝字段走样和不可走的配置',()=>{
 const base=api.makeBuilding('home',-96,64,47,{style:'residential'})
 assert.deepEqual(home(0,0,{plinthHeight:0,porch:false}),base)
 assert.deepEqual(blocks([home(0,0,{plinthHeight:0,porch:false})]),blocks([base]))
 for(const o of [
  {version:2},{plinthHeight:undefined},{plinthHeight:-1},{plinthHeight:2.5},{plinthHeight:5},{porch:false},
  {porch:{depth:5}},{porch:{width:4}},{porch:{width:3,stairWidth:5}},{porch:{canopy:'yes'}},
  {porch:{stairMaterial:'bricks'}},{porch:{thresholdMaterial:'water'}},{porch:{unknown:0}},
  {entries:[{key:'shop-2'}]},{entries:[{key:'main',required:false}]},{entries:[{key:'main',minWidth:2}]}
 ])assert.throws(()=>home(2,0,{plinthHeight:2,...o}))
 assert.throws(()=>home(2,45),/朝向/)
 const doc=JSON.parse(api.serialize({...api.fresh(),objects:[home(2)]},api.initialView()))
 delete doc.objects[0].entranceDesign.porch.depth
 assert.throws(()=>api.parseProject(JSON.stringify(doc)),/入口配置不完整/)
})

test('A02 · 高 0–4、四向、负坐标和跨分片，楼体与梯脚完整且无重叠',()=>{
 for(let h=0;h<=4;h++)for(const rotation of [0,90,180,270]){
  const b=home(h,rotation),a=api.objectBounds(b)
  const all=blocks([b]),index=new api.SceneIndex([b])
  assert.equal(all.size,api.cost(b))
  assert.equal(a.minY,64)
  assert.equal(api.buildingGroundY(b),64)
  const boxes=[]
  for(let x=Math.floor(a.minX/16)*16;x<=a.maxX;x+=16)
   for(let z=Math.floor(a.minZ/16)*16;z<=a.maxZ;z+=16)
    for(let y=64;y<=a.maxY;y+=2){
     const box={minX:x,minY:y,minZ:z,maxX:x+15,maxY:y+1,maxZ:z+15}
     if(index.query(box).length)boxes.push(box)
    }
  assert.deepEqual(blocks([b],boxes),all)
  const [{x,z,dx,dz}]=api.buildingEntrances(b)
  const state=(n,y,u=0)=>all.get(key(x+n*dx+u*dz,y,z+n*dz-u*dx))
  assert.ok(state(0,b.y+1).includes('half=lower'))
  assert.ok(state(0,b.y+2).includes('half=upper'))
  assert.equal(state(0,b.y),'minecraft:smooth_stone')
  for(let n=1;n<=2;n++)for(let u=-2;u<=2;u++){
   assert.equal(state(n,b.y,u),'minecraft:smooth_stone')
   for(let y=64;y<b.y;y++)assert.equal(state(n,y,u),'minecraft:stone_bricks')
  }
  for(let i=1;i<=h;i++)for(let u=-1;u<=1;u++){
   const high=b.y+1-i,face=['north','east','south','west'][rotation/90]
   assert.equal(state(2+i,high,u),'minecraft:stone_brick_stairs[facing='+face+',half=bottom,shape=straight,waterlogged=false]')
   for(let y=64;y<high;y++)assert.equal(state(2+i,y,u),'minecraft:stone_bricks')
   assert.equal(state(2+i,high+1,u),undefined)
  }
  assert.equal(state(3+h,64),undefined)
  assert.equal(api.inspectBuilding(b,0).reachableFloors,b.floors)
  assert.deepEqual(api.inspectBuilding(b,0).plan.ascii,api.inspectBuilding({...b,entranceDesign:undefined},0).plan.ascii)
 }
})

test('A04 · 门前 5、7 格保护、缺失支撑、道路及高度上限均阻止提交',()=>{
 const b=home(4),[{x,z}]=api.buildingEntrances(b)
 const p={...api.fresh(),objects:[b]}
 const grid=api.createGrid(p,api.objectBounds(b))
 for(const n of [5,7]){
  const q={...p,zones:[{id:'zone',name:'保留',minX:x,maxX:x,minZ:z+n,maxZ:z+n,minY:64,maxY:66}]}
  assert.match(grid.blocked(x,64,z+n),/地基|入口/)
  assert.throws(()=>api.updateGroup(q,{...b,floors:4}),/保护区/)
 }
 assert.equal(grid.blocked(x+6,64,z+1),undefined)
 assert.throws(()=>api.updateGroup(p,{...b,y:69}),/地面/)
 assert.throws(()=>api.updateGroup(p,{...b,y:318}),/高度/)
 const road=api.makeRoad('street',[{x:x-10,y:64,z:z+5},{x:x+10,y:64,z:z+5}])
 assert.throws(()=>api.updateGroup({...p,objects:[b,road]},{...b,floors:4}),/重叠/)
 const field={kind:'terrain',id:'pond',name:'小池塘',x:x-1,y:64,z:z+6,width:2,depth:2,
  sourceWidth:2,sourceDepth:2,min:62,max:65,heights:new Uint16Array(4),material:'minecraft:stone',sea:64,water:true,invert:false}
 assert.throws(()=>api.updateGroup({...p,objects:[b,field]},{...b,floors:4}),/水面/)
})

test('A05/A06 · 四铺与住宅五门联动，编辑保持基底与手改，重开和复位不残留',async()=>{
 let p=propose(api.fresh(),{type:'building.add',x:-12,z:-12,assembly:{recipe:'shop-house',version:1},
  floorPlans:{5:{finish:'warm',details:[[2,1,2,2,1,2,'bricks']]}}})
 const [first]=p.objects,id=first.id,wanted=first.floorPlans[5],ids=p.objects.map(o=>o.id)
 for(const [plinthHeight,floors] of [[4,3],[1,7],[0,6]]){
  const entranceDesign=plinthHeight?{version:1,base:{kind:'solid',plinthHeight,material:'stone'},
   porch:{thresholdMaterial:'bricks',stairMaterial:'oak_stairs'},entries:[{key:'main',role:'residential',required:true}]}:null
  p=reopen(propose(p,{type:'edit',id,set:{floors,entranceDesign}}))
  const [b]=p.objects
  assert.deepEqual(ids,p.objects.map(o=>o.id))
  assert.equal(b.y,64+plinthHeight)
  assert.deepEqual(b.floorPlans[5],wanted)
  const entrances=api.buildingEntries(b)
  assert.deepEqual(entrances.map(e=>e.key),['shop-1','shop-2','shop-3','shop-4','main'])
  assert.deepEqual(entrances.map(e=>e.lanes[0].x),[-10,-5,0,5,10])
  const actual=blocks([b])
  for(const {lanes:[{x}]} of entrances){
   assert.equal(actual.get(key(x,b.y,0)),plinthHeight?'minecraft:bricks':'minecraft:polished_andesite')
   assert.equal(actual.get(key(x,b.y,1)),plinthHeight?'minecraft:bricks':undefined)
  }
  if(plinthHeight)assert.throws(()=>api.detachGroup(p,b),/解除关联/)
  const out=await api.compile({op:'patch',items:p.objects,old:[],zones:[],flat:64})
  assert.deepEqual(out.problems,[])
 }
 assert.deepEqual(blocks([first]),blocks([p.objects[0]]))
})

test('A07 · 临街预览按路面抬高并核对新台基的最小退让',()=>{
 const street=api.makeRoad('street',[{x:-62,y:64,z:0},{x:62,y:64,z:0}])
 const options={count:4,entranceDesign:{plinthHeight:3}}
 const result=api.planFrontage(street,options,api.fresh())
 assert.equal(result.items.length,4)
 assert.ok(result.items.every(b=>b.y===67&&api.buildingGroundY(b)===64))
 assert.throws(()=>api.planFrontage(street,{...options,setback:2},api.fresh()),/退让/)
})

test('A04/A06 · 复制、转向和移除楼栋，增量施工清除旧梯并检查真实支撑',async()=>{
 const p={...api.fresh(),objects:[home(4)]},b=p.objects[0]
 const automatic=api.copyGroup(p,b)[0]
 assert.equal(automatic.x,b.x+b.width+4)
 assert.equal(automatic.z,b.z)
 const copy=api.copyGroup(p,b,32,0,-64)[0]
 assert.notEqual(copy.id,b.id)
 assert.equal(copy.y,b.y)
 assert.deepEqual(copy.entranceDesign,b.entranceDesign)
 const first=await api.compile({op:'patch',items:p.objects,old:[],zones:[],flat:64})
 const turned=api.updateGroup(p,{...b,rotation:90})
 const next=await api.compile({op:'patch',items:turned,old:first.history,zones:[],flat:64})
 const patch=JSON.parse(next.text),values=new Map(patch.changes.map(([x,y,z,i])=>[key(x,y,z),patch.palette[i]]))
 assert.equal(values.get(key(-88,68,66)),'minecraft:air')
 assert.equal(values.get(key(-88,64,66)),'minecraft:grass_block[snowy=false]')
 assert.match(values.get(key(-99,68,55)),/stairs\[facing=east/)
 assert.deepEqual(api.removeGroup({...p,objects:turned},turned[0]),[])
 const world={minY:-64,maxY:319,dimension:'minecraft:overworld'}
 for(const state of ['minecraft:air','minecraft:water[level=0]']){
  const reader=async coords=>coords.map(([cx,cz])=>{
   const section={y:3,blocks:new Uint16Array(4096).fill(1)}
   if(cx===-6&&cz===4)section.blocks[15*256+2*16+8]=2
   return {cx,cz,sections:[section],palette:['minecraft:air','minecraft:stone',state],blockEntities:[]}
  })
  await assert.rejects(api.compile({op:'patch',items:p.objects,old:[],zones:[],world},reader),/支撑不足.*-88,63,66/)
 }
})

test('A07 · 普通与联合规划采用地面退距，抬升层高重勘后保持，拒绝篡改门槛',async()=>{
 const {area,connections}=flatSite(),project=api.fresh(),ctx=planningContext({project})
 const options={area,connections,counts:{residential:4},entranceDesign:{plinthHeight:3}}
 assert.throws(()=>api.districtSpec(project,{...options,setback:5}),/退距/)
 assert.equal(api.districtSpec(project,{...options,setback:7}).setback,7)
 for(const city of [undefined,{water:'none'}]){
  const c=await api.planDistrict(ctx,{...options,city})
  assert.equal(c.ready,true,JSON.stringify(c.issues))
  assert.equal(c.spec.setback,6)
  assert.equal(c.access.passed,4)
  const lots=c.lots.filter(l=>l.buildingId)
  assert.equal(lots.length,4)
  assert.ok(lots.every(l=>l.y===64&&l.sidewalk.y===65&&l.entry.y===68))
  const r=await api.replanDistrict(ctx,c,{lockLotIds:[lots[0].id],counts:{residential:3}})
  assert.equal(r.ready,true,JSON.stringify(r.issues))
  const locked=c.ids[lots[0].buildingId]
  assert.ok(r.items.some(o=>o.id===locked&&o.y===67))
  if(!city)continue
  assert.ok(c.city.routes.length&&c.city.routes.every(r=>r.reachable))
  const saved=reopen(api.districtProject(project,r)),plan=saved.cityPlans[0]
  const revisit=await api.planDistrict(planningContext({project:saved}),{area,revisit:plan.links[0].id})
  assert.equal(revisit.ready,true,JSON.stringify(revisit.issues))
  assert.deepEqual(revisit.items.map(o=>o.id),r.items.map(o=>o.id))
  plan.parcels.find(l=>l.buildingId).entry.y--
  assert.throws(()=>reopen(saved),/联合规划参数/)
 }
})

test('T06 · 独立会话新建带台基商住楼，四铺与门廊跨负区块导出并逐格读回',async t=>{
 const tmp=await temporary()
 let session
 t.after(async()=>{try{await session?.close()}finally{await tmp.cleanup()}})
 session=await api.createSession({root:tmp.dir,enabled:[]})
 const signal=new AbortController().signal
 let {revision}=await session.call('studio_status',{},signal)
 async function call(name,args){
  const out=await session.call(name,{revision,...args},signal)
  revision=out.revision
  return out
 }
 const added=await call('apply_design',{operations:[{type:'building.add',x:-12,y:66,z:-13,rotation:0,
  assembly:{recipe:'shop-house',version:1},entranceDesign:{plinthHeight:2}}]})
 assert.equal(added.ids.length,2)
 await call('save_project',{path:'entry.mcs'})
 const {project}=await api.workspace(tmp.dir).load('entry.mcs')
 const result=await call('export_design',{format:'world',path:'entry',spawn:{x:0,z:10}})
 assert.ok(result.valid,JSON.stringify(result.issues))
 const actual=await verifyUrbanWorld(project,join(tmp.dir,'entry'))
 assert.ok(actual.chunks>=4&&actual.solid>1000)
 t.diagnostic('实际回读 '+actual.cells+' 格，'+actual.chunks+' 个区块')
})
