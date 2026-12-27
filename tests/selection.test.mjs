import test from 'node:test'
import assert from 'node:assert/strict'
import {bundle} from './bundle.mjs'

const {editSelection,fresh,serialize,parseProject,initialView,SceneIndex,readAgentBlocks,proposal,compile,bounds}=bundle(`
export {proposal} from './src/planner'
export {compile} from './src/compile-worker'
export * from './src/selection.ts'
export * from './src/model.ts'
export * from './src/spatial.ts'
export * from './src/agent-sample.ts'
`)
const air='minecraft:air',stone='minecraft:stone',glass='minecraft:glass'
const blue='custom:panel[facing=east,variant=addon:blue/1+2]'
const red='custom:panel[facing=north,variant=addon:red]'
const row=(minX,maxX=minX,y=80)=>({minX,maxX,minY:y,maxY:y,minZ:0,maxZ:0})
const at=(x,y=80)=>({x,y,z:0})
function context(){
 const vp={project:fresh(),index:new SceneIndex(),restore(){},readChunks(){throw Error('unexpected IO')}}
 function use(p){vp.project=p;vp.index.replace(p.objects)}
 const draft=req=>editSelection(vp,req)
 async function apply(req){
  const change=await draft(req)
  assert.equal(change.items.length,1)
  use({...vp.project,objects:[...vp.project.objects,...change.items]})
  return change.summary
 }
 const states=async(...xs)=>(await readAgentBlocks(vp,{points:xs.map(x=>[x,80,0])})).blocks.map(b=>b.state)
 return {vp,draft,apply,use,states}
}

test('flat area capture agrees with clipboard through bedrock, subsoil, protection and explicit air',async()=>{
 const {vp,draft,apply}=context()
 const {ground}=vp.project
 const area={...row(0,2,ground),minY:-64,maxY:ground+1}
 await apply({action:'clear',area:row(1,1,ground)})
 await apply({action:'fill',area:row(2,2,ground),state:stone})
 vp.project.zones.push({...row(2,2,ground),name:'protected',id:'keep'})
 const {template}=await draft({action:'clipboard',area})
 const args={op:'capture',items:vp.project.objects,area,old:[],zones:vp.project.zones,name:'flat'}
 const captured=await compile({...args,flat:ground})
 const states=t=>t.blocks.filter((_,i)=>i%2).map(code=>t.palette[code])
 assert.deepEqual(states(captured),states(template))
 assert.equal(states(captured)[0],'minecraft:bedrock')
 assert.deepEqual(states(captured).slice(-6),['minecraft:grass_block[snowy=false]',air,'minecraft:grass_block[snowy=false]',air,air,air])
 assert.ok(states(await compile({...args,items:[]})).every(s=>s===air))
})

test('area capture and clipboard resolve omitted vanilla and mod properties identically',async()=>{
 const {vp,draft,use}=context()
 const area=row(0,1,64)
 const id='custom:paving',catalog=[{id,properties:{wet:['true','false']},defaultState:id+'[wet=false]',blockEntity:false}]
 const items=['minecraft:oak_log',id].map((material,x)=>({
  id:'surface'+x,name:'test',kind:'terrain',x,y:64,z:0,min:64,max:64,width:1,depth:1,
  heights:new Uint16Array(1),invert:false,water:false,sea:64,material
 }))
 use({...vp.project,objects:items,catalog:{blocks:catalog,names:{}}})
 const {template}=await draft({action:'clipboard',area})
 const args={op:'capture',area,items,catalog,flat:64,zones:[],old:[],name:'test'}
 const captured=await compile(args)
 const states=t=>t.blocks.filter((_,i)=>i%2).map(code=>t.palette[code])
 assert.deepEqual(states(captured),['minecraft:oak_log[axis=y]',id+'[wet=false]'])
 assert.deepEqual(states(captured),states(template))
 for(const y of [-65,320])await assert.rejects(compile({...args,area:row(0,1,y)}),/维度高度/)
})

test('selection warns on actual assembly writes and keeps the manual layer through regeneration',async()=>{
 const {vp,apply,use,draft}=context()
 const plan=op=>use({...vp.project,objects:proposal(JSON.stringify({operations:[op]}),vp.project).objects})
 plan({type:'building.add',x:-12,y:64,z:-12,width:25,depth:13,floors:6,style:'residential',
  assembly:{recipe:'cn-residence',version:1}})
 const id=vp.project.objects[0].id
 const area={...row(-6,-6,91),minZ:2,maxZ:2}
 const change=await apply({action:'fill',area,state:stone})
 assert.match(change.warnings.join(),/联动建筑的 1 格/)
 for(const floors of [3,6]){
  plan({type:'edit',id,set:{floors}})
  const {blocks}=await readAgentBlocks(vp,{points:[[-6,91,2]]})
  assert.equal(blocks[0].state,stone)
  assert.equal(blocks[0].objectId,vp.project.objects.at(-1).id)
  assert.deepEqual((await draft({action:'clear',area})).summary.warnings,[])
 }
})

test('a clipboard outlives changes to the source and keeps unregistered attributes through save and reopen',async()=>{
 const {vp,draft,apply,use,states}=context()
 const area=row(-1,0)
 await apply({action:'fill',area:row(-1),state:blue})
 await apply({action:'fill',area:row(0),state:red})
 const {template,summary}=await draft({action:'clipboard',area})
 assert.equal(summary.unregistered,2)
 assert.deepEqual(summary.missingIds,['custom:panel'])
 await apply({action:'replace',area,match:blue,state:stone})
 await apply({action:'paste',area,template,target:at(15)})
 use(parseProject(serialize(vp.project,initialView())))
 assert.deepEqual(await states(-1,0,15,16),[stone,red,blue,red])
 await apply({action:'replace',area:row(15,16),match:'custom:panel',state:glass})
 assert.deepEqual(await states(15,16),[glass,glass])
})

test('overlap reads the original cells, skips sparse air and clears only positions vacated by the move',async()=>{
 const {apply,states}=context()
 await apply({action:'fill',area:row(-1),state:blue})
 await apply({action:'fill',area:row(1),state:red})
 await apply({action:'fill',area:row(2),state:stone})
 const {changed,cleared,overwritten}=await apply({action:'move',area:row(-1,1),target:at(0)})
 assert.deepEqual([changed,cleared,overwritten],[4,2,1])
 assert.deepEqual(await states(-1,0,1,2),[air,blue,air,red])
 await apply({action:'copy',area:row(0,1),target:at(1)})
 assert.deepEqual(await states(0,1,2),[blue,blue,red])
})

test('patch crops must keep both ends of a move after renaming, saving and rotating it',async()=>{
 const {vp,apply}=context()
 await apply({action:'fill',area:row(-2,-1),state:stone})
 await apply({action:'move',area:row(-2,-1),target:at(7)})
 const original=vp.project.objects.at(-1)
 original.name='改名后'
 const patch=(items,area)=>compile({op:'patch',items,zones:[],old:[],area})
 const saved=serialize(vp.project,initialView())
 const moved=parseProject(saved).objects.at(-1)
 for(const crop of [row(-2,-1),row(7,8),row(-1,7)])
  await assert.rejects(patch([moved],crop),/移动选区.*源区.*目标区/)
 const rotated={...moved,x:3,z:11,rotation:90,mirror:true}
 await assert.rejects(patch([rotated],{...bounds(rotated),maxZ:12}),/移动选区/)
 const full=await patch([rotated],bounds(rotated))
 assert.deepEqual([full.count,full.air],[4,2])
 // Older projects did not distinguish manual moves from manual copies.
 const legacy=JSON.parse(saved)
 delete legacy.objects.at(-1).selectionMove
 const old=parseProject(JSON.stringify(legacy)).objects.at(-1)
 await assert.rejects(patch([old],row(-2,-1)),/旧版.*手动投影/)
 assert.equal((await patch([old],row(-2,8))).count,4)
 original.selectionMove='yes'
 assert.throws(()=>parseProject(serialize(vp.project,initialView())),/移动标记/)
})

test('ordinary copies can be cropped inside the empty gap of a move, even with explicit air',async()=>{
 const {vp,apply}=context()
 await apply({action:'fill',area:row(-5),state:stone})
 await apply({action:'move',area:row(-5),target:at(5)})
 await apply({action:'fill',area:row(1),state:glass})
 await apply({action:'copy',area:row(5,6),target:at(0),includeAir:true})
 const {objects}=parseProject(serialize(vp.project,initialView()))
 const patch=area=>compile({op:'patch',items:objects,zones:[],old:[],area})
 assert.equal((await patch(row(0))).count,1)
 assert.equal((await patch(row(1))).air,1)
 // A move can require only clears if the destination already matches.
 await apply({action:'move',area:row(5),target:at(0)})
 await assert.rejects(compile({op:'patch',items:[vp.project.objects.at(-1)],zones:[],old:[],area:row(5)}),/移动选区/)
})

test('move safety compares only its sparse writes with the final design, including later overrides',async()=>{
 const {vp,apply}=context()
 await apply({action:'fill',area:row(-5,-4),state:stone})
 await apply({action:'move',area:row(-5,-4),target:at(5)})
 const move=vp.project.objects.at(-1)
 const patch=(items,zones=[])=>compile({op:'patch',items,zones,old:[]})
 for(const zone of [row(-4),row(5,6)])for(const o of [move,{...move,selectionMove:undefined}]){
  await assert.rejects(patch([o],[zone]),/移动选区.*保护区/)
 }
 assert.equal((await patch([move],[row(-3,4)])).count,4)
 await apply({action:'clear',area:row(5,6)})
 await assert.rejects(patch(vp.project.objects),/移动选区.*覆盖/)
 await apply({action:'fill',area:row(5,6),state:stone})
 const restored=await patch(vp.project.objects)
 assert.deepEqual([restored.count,restored.air],[4,2])
})

test('protected writes, invalid coordinates, disconnected worlds and mid-read changes reject without a partial edit',async()=>{
 const {vp,draft,apply}=context()
 await apply({action:'fill',area:row(-1),state:stone})
 vp.project.zones.push({...row(0),id:'protected',name:'protected'})
 for(const req of [
  {action:'move',area:row(-1),target:at(0)},
  {action:'fill',area:row(-1,1),state:glass},
  {action:'copy',area:row(-1),target:at(0)},
 ])await assert.rejects(draft(req),/保护/)
 for(const area of [row(-1,0,-65),row(0,1,320),row(0,8192),row(0.1),row(3,1),row(29999984)])
  await assert.rejects(draft({action:'inspect',area}))
 assert.equal(vp.project.objects.length,1)
 vp.project.world={path:'unavailable'}
 await assert.rejects(draft({action:'clipboard',area:row(0)}),/重新关联/)
 vp.world={minY:-64,maxY:319,serial:1}
 vp.readChunks=async()=>[null]
 await assert.rejects(draft({action:'inspect',area:row(0)}),/未完整生成/)
 vp.readChunks=async()=>{vp.world.serial++;return []}
 await assert.rejects(draft({action:'clear',area:row(0)}),/已变化/)
})

test('entity positions are protected independently of the local registry and palette',async()=>{
 const {vp,draft}=context()
 vp.world={minY:-64,maxY:319,serial:2}
 vp.readChunks=async ids=>ids.map(([cx,cz])=>({
  cx,cz,sections:[{y:5,blocks:new Uint16Array(4096).fill(1)}],palette:[air,blue],
  blockEntities:[{x:1,y:80,z:0,id:'other:inventory'}]
 }))
 for(const action of ['copy','clipboard','move','clear','replace']){
  const req={action,area:row(1)}
  if(action==='replace')Object.assign(req,{match:'custom:panel',state:stone})
  if(['copy','move'].includes(action))req.target=at(2)
  await assert.rejects(draft(req),/方块实体/)
 }
 await assert.rejects(draft({action:'copy',area:row(0,0,64),includeAir:true,target:at(1)}),/方块实体/)
 assert.equal(vp.project.objects.length,0)
})

test('large sparse reads are bounded and never decode the gap between source and destination',async()=>{
 const {vp,draft}=context()
 vp.world={minY:-64,maxY:319,serial:1}
 let reads=0
 vp.readChunks=async ids=>{
  assert.ok(ids.length<=8)
  reads+=ids.length
  return ids.map(([cx,cz])=>({cx,cz,blockEntities:[],palette:[air,stone],
   sections:cx<0?[{y:5,blocks:new Uint16Array(4096).fill(1)}]:[]}))
 }
 const area=row(-4096,-1)
 const {summary}=await draft({action:'copy',area,target:at(16_000_000)})
 assert.equal(reads,512)
 assert.equal(summary.changed,4096)
})
