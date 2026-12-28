import assert from 'node:assert/strict'
import test from 'node:test'
import {readFile} from 'node:fs/promises'
import {gunzipSync} from 'node:zlib'
import {bundle} from './bundle.mjs'
import {citySite,cityPrompt,planningContext} from './fixtures/city.mjs'
import {oldRiver} from './fixtures/nature.mjs'
import {instruction} from '../tools/river-example.mjs'

const {planDistrict,replanDistrict,districtProject,parseProject,serialize,initialView,design,districtSpec,
 baseBlocks,interpretDistrict,createGrid,emitNature,gradedCells}=bundle(`
 export {planDistrict,replanDistrict} from './src/urban/plan'
 export {districtProject} from './src/urban/stage'
 export {parseProject,serialize,initialView,design} from './src/model'
 export {districtSpec} from './src/urban/spec'
 export {interpretDistrict} from './src/urban/intent'
 export {baseBlocks} from './src/registry'
 export {createGrid} from './src/terrain/grid'
 export {emitNature} from './src/terrain/store'
 export {gradedCells} from './engine/graded.ts'
`)

const published=async suffix=>parseProject(gunzipSync(await readFile(
 new URL('../docs/examples/v0.9-city'+suffix+'.mcs',import.meta.url))).toString('utf8'))
const errors=c=>c.issues.filter(i=>i.level==='error')
function accepted(ctx,c){
 assert.deepEqual(errors(c),[])
 assert.equal(c.ready,true)
 assert.deepEqual(c.placed,c.spec.counts)
 assert.equal(c.access.passed,c.access.checked)
 assert.ok(c.city.routes.every(r=>r.reachable))
 assert.equal(c.city.requests.length,c.city.routes.length)
 return districtProject(ctx.project,c)
}
function rejected(ctx,c,code,id){
 const q=errors(c).find(i=>i.code===code&&(!id||i.id===id))
 assert.ok(q,JSON.stringify(errors(c).slice(0,4)))
 assert.ok(q.message&&q.suggestion&&q.id&&q.stage)
 assert.ok(q.point&&['x','y','z'].every(k=>Number.isInteger(q.point[k])))
 assert.equal(c.ready,false)
 assert.throws(()=>districtProject(ctx.project,c),/未通过复核/)
 return q
}

// One shared, immutable review for the adversarial revisions below. Any
// mutation will also invalidate the original review key on the next use.
let first
async function prepare(){
 const t=citySite(),source=await published('-site')
 const ctx=planningContext(t,source)
 const before=serialize(source,initialView())
 const words=interpretDistrict(source,cityPrompt,{area:t.area})
 assert.deepEqual(words.questions,[])
 assert.deepEqual(words.spec,districtSpec(source,t.spec))
 const c=await planDistrict(ctx,words.spec)
 const complete=accepted(ctx,c)
 const bridge=c.items.find(r=>r.kind==='road'&&r.network.spans.some(s=>s.kind==='bridge'))
 assert.ok(bridge)
 assert.equal(serialize(source,initialView()),before)
 return {ctx,c,complete,bridge,before}
}
const district=()=>first??=prepare()

test('C1 · 从正式原场地与中文指令重建整片工程，核对分批、附件和发布版对象',async()=>{
 const {ctx,c,complete}=await district()
 assert.equal(c.access.passed,33)
 assert.equal(c.city.before.water,0)
 assert.ok(c.survey.water>0)
 assert.equal(c.city.scores.length,2)
 assert.equal(c.city.scores.filter(q=>q.selected).length,1)
 assert.ok(c.city.scores.every(q=>q.ready||q.reasons.length))
 assert.ok(c.items.length>32&&c.batches.length>=2)
 assert.equal(c.items.filter(o=>o.kind==='building').length,32)
 assert.ok(c.items.some(o=>o.kind==='prefab'&&o.binding))
 for(const batch of c.batches){
  assert.ok(batch.ids.length<=32&&batch.estimated<=1000000&&batch.writes<=1250000)
  for(const id of batch.ids){
   const child=c.items.find(o=>o.id===id)
   if(child.binding)assert.ok(batch.ids.includes(child.binding.parentId))
  }
 }
 const reopened=parseProject(serialize(complete,initialView()))
 const archived=await published('')
 assert.deepEqual(reopened.objects,archived.objects)
 assert.deepEqual(reopened.cityPlans,archived.cityPlans)
 assert.deepEqual(reopened.objects.find(o=>o.id==='old-building'),ctx.project.objects.find(o=>o.id==='old-building'))
})

test('C2 · 直接读取 v0.6 原场地，核对全河床、水源、保留指令冲突和旧参数的 44 项增量',async()=>{
 const {project,area}=await oldRiver()
 const ctx=planningContext({project})
 const prompt='沿河建设，保留原河道'
 const answer=interpretDistrict(project,prompt,{area})
 assert.deepEqual(answer.questions,[])
 assert.equal(answer.spec.city.water,'existing')
 const trial=await planDistrict(ctx,answer.spec)
 const final=accepted(ctx,trial)
 const original=createGrid(project,area),after=createGrid(final,area)
 const wet=new Map()
 let sources=0
 for(let x=area.minX;x<=area.maxX;x++)for(let z=area.minZ;z<=area.maxZ;z++){
  const c=original.column(x,z)
  if(c.water===null)continue
  wet.set(x+','+z,c)
  assert.equal(after.column(x,z).depth,c.depth)
  assert.equal(after.biome(x,c.water,z),original.biome(x,c.water,z))
  for(let y=c.ground;y<=c.water;y++){
   assert.equal(after.block(x,y,z),original.block(x,y,z))
   if(y>c.ground)sources++
  }
 }
 assert.ok(wet.size>6000&&sources>wet.size)
 design(trial.items,(x,y,z)=>{
  const c=wet.get(x+','+z)
  if(c&&y>=c.ground&&y<=c.water)assert.fail('覆盖原有河床或水源 '+[x,y,z])
 })
 for(const [source,text] of [[citySite().project,prompt],[project,prompt+'，同时开挖新河']]){
  const q=interpretDistrict(source,text,{area})
  assert.ok(q.questions.length)
  assert.equal(q.spec,undefined)
  assert.equal(q.edit,undefined)
 }
 const old=interpretDistrict(project,instruction,{area})
 assert.equal(old.spec.city,undefined)
 const result=await planDistrict(ctx,old.spec)
 const legacy=districtProject(project,result)
 assert.equal(result.items.length,44)
 assert.equal(legacy.objects.length,project.objects.length+44)
 assert.equal(legacy.cityPlans,undefined)
})

test('C3 · 锁定全部仓库和西片，核对七宅方案和锁区内河道移动的拒绝与恢复',async()=>{
 const {ctx,c,before}=await district()
 const {area}=c.spec
 const warehouses=c.items.filter(o=>o.style==='warehouse').map(o=>o.id)
 const edit={area:{...area,minX:0},lockAreas:[{...area,maxX:-1}],city:{lockIds:warehouses},
  uses:['residential'],counts:{residential:7},gap:8}
 const next=await replanDistrict(ctx,c,edit)
 const sparse=accepted(ctx,next)
 assert.deepEqual(next.placed,{warehouse:18,residential:7,shop:4})
 assert.equal(next.access.passed,30)
 assert.equal(next.spec.gap,8)
 assert.deepEqual(next.network,c.network)
 assert.deepEqual(new Set(next.city.locks),new Set(warehouses))
 const fixed=items=>items.filter(o=>!o.binding&&o.style!=='residential'&&o.nature?.operation!=='plants')
 assert.deepEqual(fixed(c.items),fixed(next.items))
 const west=items=>{
  const cells=new Map()
  for(const t of items)if(t.nature?.operation==='plants')
   emitNature(t.nature,(x,y,z,state)=>{if(x<0)cells.set([x,y,z].join(),state)})
  return cells
 }
 assert.deepEqual(west(c.items),west(next.items))
 assert.deepEqual(parseProject(serialize(sparse,initialView())).objects,(await published('-sparse')).objects)
 const river=structuredClone(next.spec.city.river)
 river[2].z+=8
 const blocked=await replanDistrict(ctx,next,{city:{params:{river}}})
 const conflict=rejected(ctx,blocked,'CITY_LOCK','city-river')
 assert.ok(conflict.point.x<0)
 assert.deepEqual(accepted(ctx,next),sparse)
 assert.equal(serialize(ctx.project,initialView()),before)
})

test('C3、C4 · 改级后先复核真实路缘，继续调整楼距不复活删路，不给快速路开厂门',async()=>{
 const {ctx,c}=await district()
 const main=c.network.roads.find(r=>r.id==='city-main')
 const service=c.network.roads.find(r=>r.id==='city-yard')
 const narrow=await replanDistrict(ctx,c,{removeRoadIds:[service.id],
  city:{grades:[{id:main.id,grade:'L5'}]}})
 accepted(ctx,narrow)
 const fronts=narrow.lots.filter(l=>l.roadId===main.id&&l.buildingId)
 assert.ok(fronts.length>1)
 for(const l of fronts){
  const previous=c.lots.find(q=>q.id===l.id)
  assert.deepEqual(l.entry,previous.entry)
  assert.equal(l.depth,previous.depth+1)
  assert.equal(Math.abs(l.sidewalk.z-main.road.points[0].z),3)
 }
 const next=await replanDistrict(ctx,narrow,{area:{...c.spec.area,minX:0},uses:['residential'],counts:{residential:7},gap:8})
 accepted(ctx,next)
 assert.equal(next.network.roads.find(r=>r.id===main.id).road.network.grade,'L5')
 assert.equal(next.network.roads.some(r=>r.id===service.id),false)
 const barred=await replanDistrict(ctx,c,{city:{grades:[{id:main.id,grade:'L1'}]}})
 const reason=rejected(ctx,barred,'CITY_FRONTAGE',main.id)
 assert.match(reason.message,/L1/)
 assert.equal(main.road.network.grade,'L4')
})

test('C4 · 抬水至唯一桥面之上及单独删除该桥都标明失效路段，原候选仍可确认',async()=>{
 const {ctx,c,complete,bridge}=await district()
 const waterY=Math.max(...bridge.points.map(p=>p.y))+1
 const flood=await replanDistrict(ctx,c,{city:{params:{waterY}}})
 const risk=rejected(ctx,flood,'CITY_FLOODED_ROAD',bridge.id)
 const {x,y,z}=risk.point
 assert.ok(y<waterY)
 assert.ok(gradedCells([bridge],c.spec.area).some(q=>q.x===x&&q.y===y&&q.z===z&&q.structure==='bridge'))
 assert.ok(c.city.routes.some(q=>q.mode==='vehicle'&&q.roads.includes(bridge.id)))
 const cut=await replanDistrict(ctx,c,{removeRoadIds:[bridge.id]})
 rejected(ctx,cut,'ROAD_DEPENDENCY',bridge.id)
 assert.ok(cut.diff.affected.includes(bridge.id))
 assert.deepEqual(accepted(ctx,c),complete)
})

/** Immutable, uniformly solid synthetic columns. Never open a player's
 * save. The missing chunk is chosen from an actually placed dry pier. */
function missingPier(t,hole){
 const world={name:'桥墩缺块试验',path:'memory://city-audit',dimension:'minecraft:overworld',
  dataVersion:3465,minY:32,maxY:159,serial:1}
 const palette=['minecraft:air','minecraft:stone','minecraft:grass_block[snowy=false]']
 const top=new Uint16Array(256).fill(2),heights=new Int16Array(256).fill(64)
 const sections=[2,3,4].map(y=>({y,blocks:y===4?new Uint16Array(4096).fill(2,0,256):new Uint16Array(4096).fill(1)}))
 const project={...t.project,world}
 const readChunks=async coords=>coords.map(([cx,cz])=>cx===hole[0]&&cz===hole[1]?null:
  {cx,cz,partial:false,status:'minecraft:full',dataVersion:3465,timestamp:0,palette,top,heights,blockEntities:[],sections})
 return planningContext({project,world,readChunks})
}
test('C4 · 仅缺少承载桥墩的区块时，标明受影响的桥与区块，禁止跳过路基检查',async()=>{
 const {bridge}=await district()
 const pier=bridge.network.works.filter(w=>w.role==='pier').at(-1)
 const hole=[pier.x>>4,pier.z>>4]
 const t=citySite(),ctx=missingPier(t,hole)
 // Keep shoreline works clear of the missing chunk so the bearing
 // survey itself is exercised even if unknown terrain stops planting.
 const result=await planDistrict(ctx,{...t.spec,city:{water:'new',bank:2,biomes:false,trees:0}})
 const failure=rejected(ctx,result,'ROAD_UNKNOWN',bridge.id)
 assert.deepEqual([failure.point.x>>4,failure.point.z>>4],hole)
 assert.ok(result.evidence.some(([x,z,hash])=>x===hole[0]&&z===hole[1]&&hash==='unknown'))
 assert.equal(result.network.connected,false)
})

test('C4 · 工业道路风格的实际标线材料缺失，不能替代材质或退回无风格道路',async()=>{
 const t=citySite(),absent='minecraft:yellow_concrete'
 const blocks=baseBlocks.filter(b=>b.id!==absent)
 assert.equal(blocks.length,baseBlocks.length-1)
 const ctx=planningContext(t,{...t.project,catalog:{blocks}})
 const result=await planDistrict(ctx,t.spec)
 const missing=rejected(ctx,result,'CITY_ROAD_MATERIAL')
 assert.ok(missing.message.includes(absent))
 assert.ok(result.network.roads.some(r=>r.id===missing.id))
})
