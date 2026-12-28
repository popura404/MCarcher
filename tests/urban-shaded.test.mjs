import test from 'node:test'
import assert from 'node:assert/strict'
import {bundle} from './bundle.mjs'
import {planningContext} from './fixtures/planning.mjs'
import {tools} from '../mcp/tools.cjs'
import {tools as editorTools} from '../mcp/editor-tools.cjs'
import {check} from '../mcp/protocol.cjs'
import {temporary} from '../world/test/fixtures.cjs'

const {fresh,bounds,touches,design,interpretDistrict,districtSpec,planDistrict,replanDistrict,districtProject}=bundle(`
 export * from './src/model'
 export {interpretDistrict} from './src/urban/intent'
 export {districtSpec} from './src/urban/spec'
 export {planDistrict,replanDistrict} from './src/urban/plan'
 export {districtProject} from './src/urban/stage'
`)
const area={minX:-112,maxX:111,minZ:-64,maxZ:63,minY:-64,maxY:319}
const spec={area,shaded:true}
const site=()=>planningContext({project:fresh()})
const show=c=>JSON.stringify(c.issues)

test('only an explicit shaded request changes the ordinary district defaults',()=>{
 const p=fresh()
 assert.deepEqual(districtSpec(p,{area,shaded:false}),districtSpec(p,{area}))
 const normal=interpretDistrict(p,'规划一个工业区',{area})
 assert.ok(normal.spec.counts.warehouse&&!normal.spec.shaded)
 for(const term of ['林荫商住街','榕荫路']){
  const result=interpretDistrict(p,'规划'+term+'，建八栋商住楼',{area})
  assert.deepEqual(result.questions,[])
  assert.equal(result.spec.shaded,true)
  assert.deepEqual(result.spec.counts,{warehouse:0,residential:8,shop:0})
  assert.deepEqual([result.spec.gap,result.spec.spacing,result.spec.setback],[1,0,7])
  assert.equal(result.spec.city,undefined)
 }
 assert.throws(()=>districtSpec(p,{...spec,city:{water:'none'}}),/仅街区/)
 assert.throws(()=>districtSpec(p,{...spec,counts:{warehouse:1}}),/仓库/)
 assert.throws(()=>districtSpec(p,{...spec,spacing:54}),/支路/)
 assert.throws(()=>districtSpec(p,{...spec,setback:3}),/退距/)
})

test('default street dimensions agree across planners and retain user-supplied dimensions',()=>{
 const p=fresh(),dims=s=>[s.mainWidth,s.sidewalk,s.setback]
 assert.deepEqual(dims(districtSpec(p,spec)),[7,2,7])
 for(const setback of [5,6,8,12]){
  const options={mainWidth:11,sidewalk:3,setback}
  assert.deepEqual(dims(districtSpec(p,{...spec,...options})),[11,3,setback])
  assert.deepEqual(dims(interpretDistrict(p,'规划榕荫路',{area,...options}).spec),[11,3,setback])
 }
 assert.deepEqual(dims(interpretDistrict(p,'规划林荫商住街，退距 6 格',{area}).spec),[7,2,6])
})

test('the complete flat street survives batch review with real shop doors, canopies and accessible lobbies',async()=>{
 const ctx=site(),c=await planDistrict(ctx,spec)
 assert.ok(c.ready,show(c))
 assert.ok(c.batches.length>1)
 assert.equal(c.network.roads.length,1)
 const center=c.network.roads[0].road.points[0].z
 for(const lot of c.lots.filter(l=>l.status==='built')){
  assert.equal(Math.abs(lot.entry.z-center),13)
  for(const t of lot.trees)assert.equal(Math.abs(t.z-center),6)
 }
 assert.deepEqual(c.placed,{warehouse:0,residential:12,shop:0})
 assert.equal(c.access.passed,12)
 assert.equal(ctx.project.objects.length,0)
 const p=districtProject(ctx.project,c)
 assert.equal(p.objects.length,c.items.length)
 const doors=new Set(),trees=new Set()
 design(p.objects,(x,y,z,state)=>{
  if(state.includes('_door[')&&state.includes('half=lower')&&y===65)doors.add([x,z].join())
  if(state==='minecraft:rooted_dirt')trees.add([x,z].join())
 },area)
 assert.equal(doors.size,12*5)
 assert.ok(trees.size>=12)
 assert.deepEqual(new Set(c.lots.flatMap(l=>l.trees?.map(t=>[t.x,t.z].join())??[])),trees)
 await assert.rejects(replanDistrict(ctx,c,{gap:4}),/整片/)
})

test('north–south layouts respect no-build strips, exclusions, project zones and existing lots',async()=>{
 const ctx=site(),vertical={...area,minX:-64,maxX:63,minZ:-112,maxZ:111}
 const park={...vertical,minX:9,maxX:28,minZ:19,maxZ:60}
 const school={...vertical,minX:-32,maxX:-10,minZ:-94,maxZ:-64}
 ctx.project.zones.push({...park,id:'park',name:'保留公园'})
 const first=await planDistrict(ctx,{...spec,area:vertical,noBuild:[school],counts:{residential:6}})
 assert.ok(first.ready,show(first))
 assert.equal(first.placed.residential,6)
 const omit=first.lots.find(o=>o.status==='built')
 const c=await planDistrict(ctx,{...first.spec,excludedLotIds:[omit.id]})
 assert.ok(c.ready,show(c))
 assert.equal(c.lots.find(o=>o.id===omit.id).status,'excluded')
 for(const o of c.items){
  for(const protectedArea of [park,school,omit.bounds])assert.ok(!touches(bounds(o),protectedArea),o.name)
 }
 assert.equal(c.access.passed,c.placed.residential)
})

test('a diagonal alignment never falls back to warehouses and does not publish an incomplete street',async()=>{
 const ctx=site(),connections=[{x:-88,y:64,z:-23},{x:88,y:64,z:23}]
 const c=await planDistrict(ctx,{...spec,connections})
 assert.ok(!c.ready&&c.issues.some(i=>i.code==='SHADED_ALIGNMENT'),show(c))
 assert.equal(c.items.length,0)
 assert.throws(()=>districtProject(ctx.project,c),/未通过复核/)
})

test('MCP accepts the reviewed shaded spec in both transports and commits its objects together',async t=>{
 const {createSession}=bundle("export {createSession} from './mcp/session'")
 const tmp=await temporary()
 t.after(()=>tmp.cleanup())
 const session=await createSession({root:tmp.dir})
 t.after(()=>session.close())
 const schema=(list,name)=>list.find(tool=>tool.name===name).inputSchema
 const call=(name,args={})=>{
  check(args,schema(tools,name))
  return session.call(name,args,new AbortController().signal)
 }
 const before=await call('studio_status'),{revision}=before
 const request={revision,prompt:'榕荫路，建四栋商住楼',base:spec}
 check(request,schema(editorTools,'interpret_district'))
 const answer=await call('interpret_district',request)
 assert.deepEqual(answer.questions,[])
 assert.equal(answer.spec.shaded,true)
 check({revision,spec:answer.spec,title:'林荫商住街'},schema(editorTools,'submit_district'))
 assert.throws(()=>check({revision,area,shaded:'true'},schema(tools,'plan_district')))
 const c=await call('plan_district',{...answer.spec,revision})
 assert.ok(c.ready,show(c))
 assert.equal(c.shadedStreet.shopfronts,16)
 assert.ok(c.shadedStreet.trees>0)
 assert.equal(c.access.passed,4)
 assert.deepEqual(await call('studio_status'),before)
 const done=await call('apply_district',{districtId:c.districtId,revision,confirm:true})
 assert.equal(done.added,c.batches.flatMap(b=>b.ids).length)
 const undo=await call('manage_design',{action:'undo',revision:done.revision})
 assert.equal(undo.objects,before.objects)
})
