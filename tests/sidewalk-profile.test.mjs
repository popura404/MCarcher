import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {temporary} from '../world/test/fixtures.cjs'
import {tools} from '../mcp/tools.cjs'
import {tools as editor} from '../mcp/editor-tools.cjs'
import {check} from '../mcp/protocol.cjs'
import {bundle} from './bundle.mjs'

const {makeRoad,generate,gradedRoad,gradedCells,regrade,validateNetworkRoad,sidewalkProfiles,withSidewalkProfile,
 materialResolver,proposal,describe,fresh,serialize,parseProject,initialView,valid,archiveDelta,archiveSnapshot,
 fileFeatures,requiresNewFile}=bundle(`
 export * from './engine/index.ts'
 export {materialResolver} from './src/terrain/properties'
 export {proposal,describe} from './src/planner'
 export {fresh,serialize,parseProject,initialView,valid} from './src/model'
 export {archiveDelta,archiveSnapshot} from './src/archive'
 export {fileFeatures,requiresNewFile} from './src/assembly-data'
`)
const pt=(x,z,y=64)=>({x,y,z})
const line=[pt(-32,0),pt(32,0)]
const project=road=>({...fresh(),objects:[road]})
const run=(p,op)=>proposal(JSON.stringify({operations:[op]}),p).objects[0]
const edit=(road,set)=>run(project(road),{type:'edit',id:road.id,set})
const add={type:'road.add',points:[[-32,64,0],[32,64,0]],sidewalkProfile:'plaza'}
const save=p=>serialize(p,initialView())
function bake(roads,clip){
 const blocks=new Map(),tops=new Map()
 let owner
 const emit=(x,y,z,state)=>blocks.set([x,y,z].join(),[owner,state])
 emit.source=id=>{owner=id}
 emit.roadSurface=({x,y,z,roadId,kind})=>{
  assert.equal(owner,roadId)
  tops.set([x,y,z].join(),[roadId,kind])
 }
 generate(roads,emit,clip)
 return {blocks,tops}
}

test('十种预设按单侧宽度生成实心铺面，左右对称，保留道路归属和车道',()=>{
 const ranges={'old-alley':[1,2,1],plain:[2,3,2],shaded:[4,6,2],market:[5,9,3],arterial:[6,12,3],
  riverside:[3,8,2],estate:[2,4,2],park:[2,5,2],arcade:[3,6,2],plaza:[8,24,4]}
 const resolve=materialResolver(),styles=new Set()
 assert.deepEqual(Object.keys(sidewalkProfiles),Object.keys(ranges))
 for(const [id,p] of Object.entries(sidewalkProfiles)){
  assert.equal(p.id,id)
  assert.deepEqual([p.min,p.max,p.clear],ranges[id])
  const r=makeRoad('street',line,{sidewalkProfile:id,markings:false})
  assert.equal(r.sidewalk,p.width)
  assert.equal(r.sidewalkMaterial,p.material)
  for(const sidewalk of [p.min,p.width,p.max]){
   const {blocks,tops}=bake([{...r,sidewalk}],{minX:-16,maxX:16})
   const states=new Set()
   for(let x=-16;x<=16;x++){
    assert.deepEqual(blocks.get([x,64,0].join()),[r.id,r.material])
    for(let z=4;z<4+sidewalk;z++){
     const key=[x,64,z].join(),sample=blocks.get(key)
     assert.deepEqual(tops.get(key),[r.id,'sidewalk'])
     assert.deepEqual(sample,blocks.get([x,64,-z].join()))
     states.add(sample[1])
    }
   }
   assert.equal(blocks.size,33*(r.width+2*sidewalk))
   assert.ok(states.has(p.material)&&states.size>=2,id)
   for(const s of states)assert.equal(resolve(s).support,true,s)
   if(sidewalk===p.width)styles.add([...states].sort().join())
  }
  for(const sidewalk of [p.min-1,p.max+1,1.5,'2',null,Infinity])
   assert.throws(()=>makeRoad(r.id,line,{sidewalkProfile:id,sidewalk}),/单侧宽度/)
 }
 assert.equal(styles.size,10)
})

test('斜路、圆头、折线和交叉口沿里程排砖，切片、混合路网、远处分级路不改变主材与归属',()=>{
 const r=makeRoad('walk',[pt(-81,-22),pt(-10,2),pt(15,2),pt(66,37)],{sidewalkProfile:'plaza',width:6})
 const area={minX:-98,maxX:86,minZ:-48,maxZ:64}
 const full=bake([r],area)
 const far=gradedRoad('far',[pt(200,0),pt(300,0)],'L1')
 assert.deepEqual(bake([r,far],area),full)
 const plain=bake([withSidewalkProfile(r,null)],area)
 assert.deepEqual(plain.tops,full.tops)
 for(const [key,[owner,kind]] of full.tops){
  assert.equal(owner,r.id)
  if(kind==='lane')assert.deepEqual(full.blocks.get(key),plain.blocks.get(key))
 }
 const cross=gradedRoad('cross',[pt(0,-70),pt(0,70)],'L5',{lamps:false})
 const roads=[r,cross],merged=bake(roads,area)
 assert.deepEqual(merged.tops.get('0,64,7'),[cross.id,'lane'])
 for(const c of gradedCells(roads,area))if(c.roadId===r.id&&c.kind==='sidewalk'){
  const key=[c.x,c.y,c.z].join()
  assert.deepEqual(merged.blocks.get(key),[r.id,c.state])
  assert.deepEqual(merged.blocks.get(key),full.blocks.get(key))
 }
 for(const scene of [[r],roads]){
  const pieces={blocks:new Map(),tops:new Map()}
  for(let minX=area.minX;minX<=area.maxX;minX+=23){
   const part=bake(scene,{...area,minX,maxX:Math.min(area.maxX,minX+22)})
   for(const k of ['blocks','tops'])for(const [key,value] of part[k])pieces[k].set(key,value)
  }
  assert.deepEqual(pieces,scene===roads?merged:full)
 }
})

test('普通路提案采用推荐值，允许改铺面和解除预设，拒绝截宽、未知预设与分级路混用',()=>{
 const legacy=makeRoad('old',line),base=save(project(legacy))
 assert.equal(legacy.sidewalk,2)
 assert.ok(!base.includes('sidewalkProfile'))
 assert.equal(save(parseProject(base)),base)
 const plaza=run(fresh(),add)
 assert.equal(plaza.sidewalk,sidewalkProfiles.plaza.width)
 assert.equal(describe(plaza).sidewalkProfile,'plaza')
 const market=edit(plaza,{sidewalkProfile:'market',sidewalk:9,sidewalkMaterial:'smooth_stone'})
 assert.equal(market.sidewalkMaterial,'minecraft:smooth_stone')
 assert.equal(market.sidewalk,9)
 const custom=edit(market,{sidewalkMaterial:'stone'})
 assert.deepEqual(custom,{...market,sidewalkMaterial:'minecraft:stone'})
 const cleared=edit(custom,{sidewalkProfile:null})
 assert.equal(Object.hasOwn(cleared,'sidewalkProfile'),false)
 assert.equal(cleared.sidewalk,9)
 assert.equal(cleared.sidewalkMaterial,'minecraft:stone')
 for(const id of ['__proto__','constructor','unknown',null,{},0]){
  assert.throws(()=>run(fresh(),{...add,sidewalkProfile:id}))
  assert.throws(()=>valid({...legacy,sidewalkProfile:id}))
 }
 for(const sidewalk of [0,4,10,24,65,2.5,null])assert.throws(()=>edit(market,{sidewalk}))
 const graded=regrade(market,'L5')
 assert.equal(Object.hasOwn(graded,'sidewalkProfile'),false)
 const bad={...graded,sidewalkProfile:'plain'}
 assert.throws(()=>gradedRoad('x',line,'L5',{sidewalkProfile:'plain'}),/分级道路/)
 assert.throws(()=>validateNetworkRoad(bad),/分级道路/)
 assert.throws(()=>bake([bad]),/分级道路/)
 assert.throws(()=>edit(graded,{sidewalkProfile:'plain'}),/分级道路/)
})

test('铺装增量、回退和重开保留原始对象，首次另存不依赖工程格式版本',()=>{
 const p=project(makeRoad('street',line)),next=project(edit(p.objects[0],{sidewalkProfile:'shaded'}))
 const delta=(a,b)=>archiveSnapshot(a,structuredClone(archiveDelta(a,b)))
 const saved=delta(p,next)
 assert.deepEqual(parseProject(save(saved)),parseProject(save(next)))
 assert.deepEqual(parseProject(save(delta(saved,p))),parseProject(save(p)))
 assert.deepEqual(parseProject(save(saved)).objects,next.objects)
 for(const i of [1,2,3,4]){
  const format='mc-map-studio-'+i
  assert.ok(requiresNewFile(format,format,fileFeatures(p),fileFeatures(next)))
  assert.ok(!requiresNewFile(format,format,fileFeatures(next),fileFeatures(next)))
 }
 const bad=JSON.parse(save(saved))
 bad.objects[0].sidewalk=3
 assert.throws(()=>parseProject(JSON.stringify(bad)),/单侧宽度/)
 assert.throws(()=>save(bad),/单侧宽度/)
})

test('两端 MCP 预设一致，旧工程首次保存新铺装必须另存，重开可继续编辑',async t=>{
 for(const [transport,submit] of [[tools,'apply_design'],[editor,'submit_design']]){
  for(const name of ['validate_design',submit]){
   const field=transport.find(o=>o.name===name).inputSchema.properties.operations
   assert.deepEqual(field.items.properties.sidewalkProfile.enum,Object.keys(sidewalkProfiles))
   check([add,{type:'edit',id:'road',set:{sidewalkProfile:null}}],field)
   assert.throws(()=>check([{...add,sidewalkProfile:'unknown'}],field),/sidewalkProfile/)
  }
 }
 const {createSession}=bundle("export {createSession} from './mcp/session'")
 const tmp=await temporary(),file=join(tmp.dir,'old.mcs'),before=save(project(makeRoad('old',line)))
 let session
 t.after(async()=>{try{await session?.close()}finally{await tmp.cleanup()}})
 await writeFile(file,before,{flag:'wx'})
 session=await createSession({root:tmp.dir,project:'old.mcs'})
 let revision
 const call=async(name,args={})=>{
  const result=await session.call(name,{revision,...args},new AbortController().signal)
  revision=result.revision
  return result
 }
 await call('studio_status')
 const operations=[{type:'edit',id:'old',set:{sidewalkProfile:'plaza',sidewalk:24}}]
 const plan=await call('validate_design',{operations})
 assert.ok(plan.valid)
 assert.match(plan.warnings.join(),/另存/)
 await call('apply_design',{planId:plan.planId})
 await assert.rejects(call('save_project'),/首次保存人行道铺装/)
 await call('save_project',{path:'paved.mcs'})
 assert.equal(await readFile(file,'utf8'),before)
 await call('open_project',{mode:'open',path:'paved.mcs'})
 const road=await call('read_object',{id:'old'})
 assert.equal(road.sidewalkProfile,'plaza')
 assert.equal(road.sidewalk,24)
})
