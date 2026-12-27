import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {bundle} from './bundle.mjs'
import {fixtureBeam,axisState} from './fixtures/terrain-sources.mjs'

const {
  designSnapshot,withOverlapWarnings,trial,checkDesign,resetDesignCheck,
  exercise,parseSkill,fresh,pt,makeRoad,makePrefab,terrainHeight,proposal,
  baseBlocks,previewNature,natureProject,sampling
}=bundle([
  "export * from './src/agent-snapshot.ts'",
  "export * from './src/agent-check.ts'",
  "export * from './src/agent-plan.ts'",
  "export {proposal} from './src/planner.ts'",
  "export * from './src/skills.ts'",
  "export * from './src/model.ts'",
  "export {baseBlocks} from './src/registry'",
  "export {previewNature,natureProject} from './src/terrain/plan'",
  "export {sampling} from './mcp/map'",
  "export {makeRoad,makePrefab} from './engine/index.ts'"
].join('\n'))
const text=(...operations)=>JSON.stringify({operations})
const template={name:'石台',width:1,depth:1,height:1,blocks:[0,0],palette:['minecraft:stone'],warnings:[]}
const shop={type:'building.add',x:0,y:65,z:0,style:'shop',width:11,depth:11,floors:1}
const labels={'yuushya:asphalt':'沥青','yuushya:road_marking_arrow_forward':'箭头',
 'yuushya:road_fence':'护栏','yuushya:white_concrete_top':'横道','other:ignored':'未引用'}
const signal=new AbortController().signal
const terrain=(id='gray')=>({kind:'terrain',name:'高度图',id,x:-120,y:20,z:-120,min:-64,max:172,width:400,depth:300,
 sourceWidth:220,sourceDepth:200,flipX:true,flipZ:true,sampling:'linear',invert:true,water:false,sea:50,
 material:'minecraft:grass_block',heights:Uint16Array.from({length:44000},(_,i)=>i*4557&65535)})

async function compare(input,p,lesson=false){
 const snapshot=await designSnapshot(input,p,labels,lesson,signal)
 const {project,materials}=structuredClone(snapshot)
 const report=trial(input,project,undefined,materials,lesson)
 const actual=await withOverlapWarnings(report,p.objects,snapshot.edits,signal)
 const expected=trial(input,p,undefined,labels,lesson)
 assert.deepEqual(actual,expected)
 return {...snapshot,report:actual}
}

test('an edit snapshot keeps linked geometry and excludes its own children from overlap checks',async()=>{
 const md=readFileSync(new URL('../skills/china-millennium/SKILL.md',import.meta.url),'utf8')
 const p=fresh()
 const [root,front,east]=proposal(exercise(parseSkill(md),pt(0,64,0)),p).objects
 p.objects=[makePrefab('unrelated',500,64,500,template),front,root,east]
 const snap=await compare(text({type:'edit',id:root.id,set:{floors:3}}),p)
 assert.deepEqual(snap.project.objects,[front,root,east])
 assert.equal(snap.report.operations.length,1)
 assert.equal(snap.report.changed.length,3)
 assert.deepEqual(snap.report.warnings,[])
})

test('a 20,000-object project sends no unrelated templates, graymaps or history and preserves overlap order',async t=>{
 const p=fresh('private')
 p.world={path:'PRIVATE'}
 p.patches=[{history:'PRIVATE'}]
 p.library=[template]
 p.objects=Array.from({length:20000},(_,i)=>makePrefab('asset'+i,i+100,65,0,template))
 p.objects.push(terrain())
 for(let i=0;i<16;i++)p.objects.push(makePrefab('near'+i,1,65,0,template,{hidden:i<2}))
 const input=text(shop)
 const {project,materials,report}=await compare(input,p)
 assert.equal(project.objects.length,0)
 assert.equal(project.library[0],undefined)
 assert.deepEqual(Object.keys(materials),[])
 const json=JSON.stringify(project)
 assert.doesNotMatch(json,/PRIVATE|石台|heights/)
 assert.ok(json.length<512)
 assert.equal(report.warnings.length,10)
 assert.match(report.warnings[0],/near2/)
 const t0=performance.now()
 const warm=await designSnapshot(input,p,labels,false,signal)
 await withOverlapWarnings(report,p.objects,warm.edits,signal)
 t.diagnostic('20k draft, projected project '+Buffer.byteLength(json)+' bytes; warm projection + overlaps '+(performance.now()-t0).toFixed(2)+' ms')
})

test('proposals preserve referenced template indices, road connections, edits, catalog membership and zones',async()=>{
 const p=fresh()
 p.library=[{...template,name:'unused'},template]
 const a=makeRoad('a',[pt(-10,65,0),pt(10,65,0)])
 const b=makeRoad('b',[pt(-10,65,2),pt(10,65,2)])
 p.objects=[a,b,makePrefab('background',4,65,1,template)]
 const input=text(
  {type:'road.add',points:[[0,65,0],[0,65,16]],material:'yuushya:asphalt',connectTo:'a'},
  {type:' edit ',id:' b ',set:{width:9}},
  {type:' prefab.add ',index:1,x:4,y:65,z:1},
  {type:'structure.add',x:6,y:65,z:0,boxes:[[0,0,0,0,0,0,'yuushya:road_fence[facing=south,pos=none]']]}
 )
 const {project,materials}=await compare(input,p)
 assert.deepEqual(project.objects,[a,b])
 assert.equal(project.library[0],undefined)
 assert.equal(project.library[1],template)
 assert.deepEqual(Object.keys(materials).sort(),['yuushya:asphalt','yuushya:road_fence'])
 p.zones=[{id:'protected',name:'保护区',minX:0,maxX:1,minZ:0,maxZ:1,minY:65,maxY:68}]
 const snap=await designSnapshot(input,p,labels,false,signal)
 assert.throws(()=>trial(input,snap.project,undefined,snap.materials),/保护区/)
})

test('implicit elevations use local samples with matching flipped, inverted and interpolated Y',async()=>{
 const p=fresh(),o=terrain()
 p.objects=[{...terrain('far'),x:1000},o,{...terrain('hidden'),hidden:true}]
 const input=text({type:'road.add',centerlineXZ:[[-4,4],[5,6],[9,1]]},{...shop,y:undefined})
 const {project}=await compare(input,p)
 assert.equal(project.objects.length,1)
 const crop=project.objects[0]
 assert.ok(crop.heights.byteLength<1024)
 for(let z=0;z<=6;z++)for(let x=-4;x<=9;x++)
  assert.equal(terrainHeight(crop,x,z),terrainHeight(o,x,z))
 // A moved, edited layer must keep its original source data and order.
 const edited={...terrain('move'),x:300,width:3,depth:3}
 p.objects.push(edited)
 const snap=await compare(text({type:'edit',id:'move',set:{x:0,z:0}},{...shop,y:undefined}),p)
 assert.equal(snap.project.objects.at(-1),edited)
})

test('lesson snapshot keeps original crossing objects and excludes distant and hidden drafts',async()=>{
 const md=readFileSync(new URL('../skills/yuushya-roads/SKILL.md',import.meta.url),'utf8')
 const input=exercise(parseSkill(md),pt(-10003,65,20481))
 const p=fresh(),cross=makeRoad('cross',[pt(-10003,65,20450),pt(-10003,65,20510)])
 p.objects=[makePrefab('far',0,65,0,template),{...cross,id:'hidden',hidden:true},cross]
 const {project,report}=await compare(input,p,true)
 assert.deepEqual(project.objects,[cross])
 assert.ok(report.checks.some(c=>!c.pass))
 assert.equal(report.warnings.length,1)
 p.objects.pop()
 assert.ok((await compare(input,p,true)).report.checks.every(c=>c.pass))
})

// Run the actual bundled worker entry behind a structured-clone boundary.
// Delay delivery for cancellation tests, without starting Electron.
function workerHarness(t){
 const saved=globalThis.Worker
 const workers=[],messages=[]
 let hold=false
 globalThis.Worker=class {
  constructor(name){
   assert.equal(name,'agent-check-worker.js')
   const previous=globalThis.self
   globalThis.self={}
   try{
    bundle("import './src/agent-check-worker.ts'")
    this.respond=globalThis.self.onmessage
   }finally{
    if(previous===undefined)delete globalThis.self
    else globalThis.self=previous
   }
   workers.push(this)
  }
  postMessage(message){
   const data=structuredClone(message)
   messages.push(message)
   if(hold)return
   queueMicrotask(()=>{
    if(this.ended)return
    const previous=globalThis.postMessage
    globalThis.postMessage=data=>this.onmessage({data:structuredClone(data)})
    try{this.respond({data})}
    finally{
     if(previous===undefined)delete globalThis.postMessage
     else globalThis.postMessage=previous
    }
   })
  }
  terminate(){this.ended=true}
 }
 t.after(()=>{
  resetDesignCheck()
  if(saved===undefined)delete globalThis.Worker
  else globalThis.Worker=saved
 })
 return {workers,messages,delay(value){hold=value}}
}

test('validate then submit reuse the same worker and registry, clearing on catalog replacement and reset',async t=>{
 const {workers,messages}=workerHarness(t)
 const p=fresh(),id='yuushya:asphalt'
 const block={id,properties:{},blockEntity:false,defaultState:id}
 p.catalog={blocks:[block],names:labels,sources:['PRIVATE']}
 const input=text({type:'structure.add',x:0,y:0,z:0,boxes:[[0,0,0,1,0,0,id]]})
 const check=()=>checkDesign(input,p,undefined,labels,false)
 assert.equal((await check()).valid,true)
 assert.equal((await check()).valid,true)
 assert.equal(workers.length,1)
 assert.equal(messages[0].reuse,false)
 assert.equal(messages[1].reuse,true)
 assert.equal(messages[1].project.catalog,undefined)
 assert.doesNotMatch(JSON.stringify(messages),/PRIVATE/)
 p.catalog={...p.catalog,blocks:[{...block,blockEntity:true}]}
 assert.match((await check()).issues[0],/方块实体/)
 assert.equal(messages[2].reuse,false)
 delete p.catalog
 assert.match((await check()).issues[0],/未在当前目录注册/)
 resetDesignCheck()
 assert.equal(workers[0].ended,true)
 assert.equal((await check()).valid,false)
 assert.equal(workers.length,2)
})

test('自然地层提案按需传区块、复用精确模组状态，关联存档不携带路径、不回退到平地',async t=>{
 const {messages}=workerHarness(t)
 const source=fresh()
 source.catalog={blocks:[...baseBlocks,fixtureBeam],names:{},sources:['PRIVATE']}
 const area={minX:-32,maxX:31,minZ:-16,maxZ:15,minY:60,maxY:79}
 const field={x:-32,z:-16,width:64,depth:32,min:70,max:70,heights:new Uint16Array(64*32),invert:false}
 const recipe={format:'mc-terrain-recipe-1',name:'材料',id:'river',revision:1,seed:1997,
  layers:[{id:'bedrock',role:'rock',thickness:'base',material:[{state:axisState('x'),weight:1}]}]}
 const candidate=await previewNature(sampling({project:source,signal}),{area,spec:{kind:'heightmap',field,recipe,baseY:60}})
 const project=natureProject(source,candidate)
 const input=text({type:'road.add',centerlineXZ:[[2,4],[12,4]]})
 const check=()=>checkDesign(input,project,undefined,{},false)
 const expected=trial(input,project,undefined,{})
 assert.deepEqual(await check(),expected)
 assert.deepEqual(await check(),expected)
 const slim=messages[1].project
 assert.equal(slim.catalog,undefined)
 assert.equal(slim.objects[0].nature.chunks.length,1)
 assert.equal(slim.objects[0].nature.parameters.field,undefined)
 project.world={path:'PRIVATE',name:'PRIVATE',dimension:'minecraft:overworld',dataVersion:3465}
 await assert.rejects(check(),/精读存档/)
 assert.ok(messages.at(-1).project.world)
 assert.doesNotMatch(JSON.stringify(messages.at(-1).project),/PRIVATE/)
})

test('abort and reset immediately release the outstanding check and ignore late replies',async t=>{
 const {workers,messages,delay}=workerHarness(t)
 const p=fresh(),input=text(shop)
 const check=signal=>checkDesign(input,p,undefined,{},false,signal)
 await assert.rejects(check(AbortSignal.abort()),{name:'AbortError'})
 assert.equal(messages.length,0)
 for(const reset of [false,true]){
  delay(true)
  const ctrl=new AbortController()
  const old=assert.rejects(check(ctrl.signal),{name:'AbortError'})
  await assert.rejects(check(),/另一个提案/)
  const previous=workers.at(-1)
  const late=previous.onmessage
  if(reset)resetDesignCheck()
  else ctrl.abort()
  assert.equal(previous.ended,true)
  delay(false)
  const next=check()
  late({data:{error:'stale'}})
  assert.equal((await next).valid,true)
  await old
 }
})
