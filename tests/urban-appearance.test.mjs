import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {gunzipSync} from 'node:zlib'
import {check} from '../mcp/protocol.cjs'
import {tools} from '../mcp/tools.cjs'
import {bundle} from './bundle.mjs'
import {flatSite,planningContext} from './fixtures/planning.mjs'

const {districtSpec,planDistrict,replanDistrict,appearanceStats,varyFrontages,
 parseProject,serialize,initialView,createSession}=bundle(`
 export {districtSpec} from './src/urban/spec'
 export {planDistrict,replanDistrict} from './src/urban/plan'
 export {appearanceStats,varyFrontages} from './src/urban/lot-appearance'
 export {parseProject,serialize,initialView} from './src/model'
 export {createSession} from './mcp/session'
`)
const appearance='frontage-v1'
const structural=({wall,glass,roof,trim,facade,...rest})=>rest
const buildings=c=>{
 const byId=new Map(c.items.map(o=>[o.id,o]))
 return c.lots.filter(l=>l.buildingId).map(({buildingId:id})=>({...byId.get(c.ids[id]),id}))
}

// Vary only the exterior of the accepted parcels in memory. The fixtures
// retain their original terrain, object IDs, road network and roof heights.
for(const [sample,homes,shops] of [['city',[4,7,3],[2,2,3]],['scale',[16,54,3],[9,9,5]]]){
 test('frontage-v1 measures and varies the frozen '+sample+' frontages without migrating the file',()=>{
  const bytes=readFileSync(new URL('../docs/examples/v0.9-'+sample+'.mcs',import.meta.url))
  const raw=gunzipSync(bytes).toString()
  const project=JSON.parse(raw)
  const {spec,parcels}=project.cityPlans[0]
  assert.equal(spec.appearance,undefined)
  const source=project.objects.filter(o=>o.kind==='building'),original=structuredClone(source)
  const old=appearanceStats(parcels,source,spec.gap)
  for(const [use,expected] of [['residential',homes],['shop',shops]]){
   const {same,pairs,longest}=old[use]
   assert.deepEqual([same,pairs,longest],expected)
  }
  if(sample==='scale'){
   assert.deepEqual(old.residential.sizes,{'17×17':61,'17×16':3})
   assert.deepEqual(old.shop.sizes,{'19×15':16})
  }
  const choices=new Set()
  function paint(seed){
   const next=source.slice()
   varyFrontages(project,{...spec,appearance},parcels,next,0,seed)
   return next
  }
  for(const seed of [1997,1998,2000]){
   const next=paint(seed),stats=appearanceStats(parcels,next,spec.gap)
   assert.deepEqual(next,paint(seed))
   choices.add(next.map(o=>o.wall).join())
   assert.deepEqual(next.map(structural),source.map(structural))
   assert.deepEqual(stats.warehouse,old.warehouse)
   for(const use of ['residential','shop'])
    assert.deepEqual(stats[use],{...old[use],same:0,longest:1})
  }
  assert.equal(choices.size,3)
  assert.deepEqual(source,original)
  if(sample==='scale')return
  // Only explicitly opted-in city records carry the rule into a revisit.
  const data=JSON.parse(serialize(parseProject(raw),initialView()))
  data.cityPlans[0].spec.appearance=appearance
  const p=parseProject(JSON.stringify(data))
  assert.equal(districtSpec(p,{area:spec.area,revisit:p.cityPlans[0].links[0].id}).appearance,appearance)
  data.cityPlans[0].spec.appearance='unsupported'
  assert.throws(()=>parseProject(JSON.stringify(data)),/联合规划参数/)
 })
}

test('a protected irregular site keeps doors, assignments, local style overrides and retained lots',async()=>{
 const s=flatSite(),ctx=planningContext(s),{area,connections}=s
 const input={area,connections,counts:{residential:8,shop:10},
  noBuild:[{...area,minX:0,maxX:16,minZ:-84,maxZ:-23}]}
 const old=await planDistrict(ctx,input)
 const next=await planDistrict(ctx,{...input,appearance})
 for(const q of [old,next]){
  assert.ok(q.ready,JSON.stringify(q.issues))
  assert.equal(q.access.passed,19)
  assert.equal(q.access.failed,0)
  assert.deepEqual(q.placed,{warehouse:0,...input.counts})
 }
 assert.deepEqual(next.lots,old.lots)
 assert.deepEqual(buildings(next).map(structural),buildings(old).map(structural))
 assert.equal(old.issues.some(q=>q.code==='APPEARANCE'),false)
 assert.match(next.issues.find(q=>q.code==='APPEARANCE').message,/商铺临街相邻同款 0\/3/)
 const locked=next.lots.find(l=>l.use==='shop')
 const ref={id:'industrial-90s',revision:1}
 const edited=await replanDistrict(ctx,next,{uses:['shop'],lockLotIds:[locked.id],styles:{shop:ref}})
 assert.ok(edited.ready,JSON.stringify(edited.issues))
 const byId=new Map(buildings(next).map(o=>[o.id,o]))
 for(const b of buildings(edited)){
  if(b.style==='residential'||b.id===locked.buildingId)assert.deepEqual(b,byId.get(b.id))
  else assert.equal(b.wall,'minecraft:bricks')
 }
 assert.throws(()=>districtSpec(s.project,{...input,appearance,shaded:true}),/林荫商住街/)
 assert.throws(()=>districtSpec(s.project,{...input,appearance:'future'}),/appearance/)
})

test('MCP preview accepts the versioned option and honors explicit residential styles',async t=>{
 const schema=tools.find(o=>o.name==='plan_district').inputSchema
 const session=await createSession({root:process.cwd(),enabled:[]})
 t.after(()=>session.close())
 const signal=new AbortController().signal
 const {revision}=await session.call('studio_status',{},signal)
 const args={revision,area:flatSite().area,counts:{residential:5,shop:8},appearance,
  styles:{residential:{id:'residential-00s',revision:1}}}
 check(args,schema)
 assert.throws(()=>check({...args,appearance:'future'},schema))
 const preview=await session.call('plan_district',args,signal)
 assert.ok(preview.ready,JSON.stringify(preview.issues))
 assert.equal(preview.buildings.length,13)
 assert.ok(preview.issues.some(q=>q.code==='APPEARANCE'))
 for(const b of preview.buildings.filter(b=>b.style==='residential')){
  assert.equal(b.wall,'minecraft:white_terracotta')
  assert.equal(b.finish,'warm')
 }
})
