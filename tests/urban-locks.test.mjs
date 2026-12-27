import test from 'node:test'
import assert from 'node:assert/strict'
import {bundle} from './bundle.mjs'
import {flatSite,riverSite,planningContext} from './fixtures/planning.mjs'

const {interpretDistrict,planDistrict,replanDistrict,districtProject,floorLayout}=bundle(`
 export {interpretDistrict} from './src/urban/intent'
 export {planDistrict,replanDistrict} from './src/urban/plan'
 export {districtProject} from './src/urban/stage'
 export {floorLayout} from './engine/buildings.ts'
`)
const request='沿着这条河建设一个九十年代的工业区，西侧布置厂房和仓库，东侧建设工人住宅，沿街设置商铺，保留原有建筑和河岸绿化带。'
const industrial={id:'industrial-90s',revision:1}
const base=({area,connections,counts,seed})=>({area,connections,counts,seed})
const ready=q=>assert.ok(q.ready,JSON.stringify(q.issues))
const item=(c,l)=>c.items.find(o=>o.id===c.ids[l.buildingId])
const houses=c=>c.lots.filter(l=>l.use==='residential')
const east=site=>({...site.area,minX:0})
const west=site=>({...site.area,maxX:-1})
const desktop=({spec})=>({
 uses:['warehouse','residential','shop'],counts:{...spec.counts},gap:spec.gap,seed:spec.seed,
 lockLotIds:[],lockAreas:[],excludedLotIds:[...spec.excludedLotIds],removeRoadIds:[],rebuildAffected:false
})

function sameLayout(before,after){
 ready(after)
 const diff=after.diff
 for(const k of ['added','changed','removed','affected'])assert.deepEqual(diff[k],[],k)
 assert.deepEqual(diff.retained,before.items.map(o=>o.id))
 for(const k of ['spec','network','items','ids','lots','batches','marks','placed','shortfall','access','construction'])
  assert.deepEqual(after[k],before[k],k)
}

test('沿河街区疏化东侧住宅后，MCP 单独锁定和桌面原值回传解锁均只改锁定元数据',async()=>{
 const site=riverSite(),ctx=planningContext(site)
 const first=interpretDistrict(site.project,request,{area:site.area})
 const original=await planDistrict(ctx,first.spec)
 ready(original)
 const {edit}=interpretDistrict(site.project,'只把东侧住宅改得更疏',undefined,original)
 const sparse=await replanDistrict(ctx,original,edit)
 ready(sparse)
 assert.deepEqual(sparse.placed,{warehouse:18,residential:7,shop:4})
 assert.equal(sparse.spec.gap,8)
 const id=houses(sparse)[0].id,before=structuredClone(sparse),steps=new Set()
 const locked=await replanDistrict(ctx,sparse,{lockLotIds:[id]},{onProgress:stage=>steps.add(stage)})
 sameLayout(sparse,locked)
 assert.deepEqual(locked.lockLotIds,[id])
 for(const phase of ['核对原有地块','分批复核','记录原有入口'])assert.ok(steps.has(phase))
 const fromForm=await replanDistrict(ctx,locked,{...desktop(locked),lockAreas:[west(site)]})
 sameLayout(locked,fromForm)
 assert.deepEqual(fromForm.lockLotIds,[])
 assert.deepEqual(fromForm.lockAreas,[west(site)])
 const unlocked=await replanDistrict(ctx,fromForm,desktop(fromForm))
 sameLayout(fromForm,unlocked)
 assert.deepEqual(unlocked.lockAreas,[])
 assert.deepEqual(sparse,before)
 assert.deepEqual(districtProject(site.project,unlocked).objects,districtProject(site.project,sparse).objects)
})

test('东侧住宅局部换色后锁定仓库，西侧住宅和其他对象不改材质、形状、位置或编号',async()=>{
 const site=flatSite(),ctx=planningContext(site)
 const first=await planDistrict(ctx,base(site))
 ready(first)
 const chosen=houses(first).filter(l=>l.bounds.minX>=0)
 assert.ok(chosen.length&&chosen.length<houses(first).length)
 const changed=await replanDistrict(ctx,first,{area:east(site),uses:['residential'],styles:{residential:industrial}})
 ready(changed)
 const targets=new Set(chosen.map(l=>first.ids[l.buildingId]))
 assert.deepEqual(new Set(changed.diff.changed),targets)
 assert.deepEqual(changed.diff.added,[])
 assert.deepEqual(changed.diff.removed,[])
 for(const old of first.items){
  const result=changed.items.find(o=>o.id===old.id)
  if(!targets.has(old.id)){assert.deepEqual(result,old);continue}
  assert.equal(result.wall,'minecraft:bricks')
  for(let i=0;i<old.floors;i++)assert.deepEqual(floorLayout(result,i),floorLayout(old,i))
  for(const k of ['x','y','z','width','depth','floors','rotation','doorOffset','name','style'])
   assert.equal(result[k],old[k],k)
 }
 const warehouse=changed.lots.find(l=>l.use==='warehouse')
 const locked=await replanDistrict(ctx,changed,{lockLotIds:[warehouse.id]})
 sameLayout(changed,locked)
 const unselected=houses(locked).filter(l=>l.bounds.minX<0)
 assert.ok(unselected.every(l=>item(locked,l).wall==='minecraft:white_concrete'))
 assert.deepEqual(locked.spec.styles,first.spec.styles)
 const more=await replanDistrict(ctx,locked,{uses:['residential'],counts:{residential:6}})
 ready(more)
 assert.equal(more.placed.residential,6)
 assert.ok(houses(more).some(l=>l.bounds.minX>=0))
 assert.ok(houses(more).some(l=>l.bounds.minX<0))
 for(const l of houses(more))assert.equal(item(more,l).wall,l.bounds.minX>=0?'minecraft:bricks':'minecraft:white_concrete')
 const forged=structuredClone(locked)
 houses(forged).find(l=>l.bounds.minX>=0).local.residential.style.revision++
 assert.throws(()=>districtProject(site.project,forged),/变化/)
 await assert.rejects(replanDistrict(ctx,forged,{lockLotIds:[]}),/变化/)
})

test('东侧局部种子和楼距不传到后续的西区仓库数量调整，作用域参数也绑定复核结果',async()=>{
 const site=riverSite(),ctx=planningContext(site)
 const original=await planDistrict(ctx,interpretDistrict(site.project,request,{area:site.area}).spec)
 ready(original)
 const sparse=await replanDistrict(ctx,original,{area:east(site),uses:['residential'],counts:{residential:7},gap:8,seed:483})
 ready(sparse)
 assert.deepEqual(sparse.layoutDefaults,{gap:original.spec.gap,seed:original.spec.seed})
 assert.ok(houses(sparse).every(l=>l.local.residential.seed===483&&l.local.residential.gap===8))
 const form=desktop(sparse)
 form.counts.warehouse--
 const changed=await replanDistrict(ctx,sparse,form)
 const control=await replanDistrict(ctx,original,{uses:['warehouse'],counts:{warehouse:17}})
 ready(changed);ready(control)
 const warehouses=c=>c.items.filter(o=>o.style==='warehouse')
 assert.equal(warehouses(changed).length,17)
 assert.deepEqual(warehouses(changed),warehouses(control))
 for(const o of sparse.items)if(o.style!=='warehouse')assert.deepEqual(changed.items.find(q=>o.id===q.id),o)
 assert.deepEqual(changed.layoutDefaults,sparse.layoutDefaults)
 const forged=structuredClone(changed)
 forged.layoutDefaults.gap++
 assert.throws(()=>districtProject(site.project,forged),/变化/)
 await assert.rejects(replanDistrict(ctx,forged,{lockLotIds:[]}),/变化/)
})

test('局部重算和锁定框均按原选区整列操作，Y 端点不相同即拒绝',async()=>{
 const site=flatSite(),ctx=planningContext(site)
 const c=await planDistrict(ctx,base(site)),before=structuredClone(c)
 ready(c)
 const {minY,maxY}=site.area
 for(const mismatch of [{minY:200,maxY:220},{minY:minY+1},{maxY:maxY-1},{minY:minY-1},{maxY:maxY+1}]){
  const area={...east(site),...mismatch}
  for(const edit of [{area,counts:{residential:0}},{lockAreas:[area]}])
   await assert.rejects(replanDistrict(ctx,c,edit),/Y.*原规划选区|原规划选区.*Y/)
 }
 assert.deepEqual(c,before)
})
