import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {tools} from '../mcp/tools.cjs'
import {tools as editor} from '../mcp/editor-tools.cjs'
import {check} from '../mcp/protocol.cjs'
import {bundle} from './bundle.mjs'

const {createSession}=bundle("export {createSession} from './mcp/session'")
const template='china-millennium'
const wall=(x,z)=>({type:'structure.add',name:'wall',x,y:65,z,boxes:[[0,0,0,0,1,0,'minecraft:bricks']]})
const home=x=>({type:'building.add',x,y:64,z:0,width:21,depth:21,style:'residential',floors:5})
const street={type:'road.add',points:[[-50,64,32],[150,64,32]],width:7,sidewalk:2,lamps:false}
const schema=(list,name)=>list.find(t=>t.name===name).inputSchema
async function client(t){
 const root=await mkdtemp(join(tmpdir(),'district-mcp-'))
 const session=await createSession({root,enabled:[template]})
 t.after(async()=>{await session.close();await rm(root,{recursive:true,force:true})})
 const signal=new AbortController().signal
 let {revision}=await session.call('studio_status',{},signal)
 return async(name,args={},cancel=signal)=>{
  const spec=schema(tools,name)
  if(spec.required.includes('revision'))args={revision,...args}
  check(args,spec)
  const result=await session.call(name,args,cancel)
  if(name==='inspect_district'||name==='validate_design')assert.equal(result.revision,revision)
  revision=result.revision
  return result
 }
}

test('both tools are read-only, only a standalone session accepts planId',()=>{
 for(const [list,count] of [[tools,27],[editor,16]]){
  assert.equal(list.length,count)
  const {annotations,inputSchema}=list.find(t=>t.name==='inspect_district')
  assert.ok(annotations.readOnlyHint&&!annotations.destructiveHint)
  const args={revision:'r',ids:['b'],radius:16,includePath:true}
  check(args,inputSchema)
  for(const bad of [{ids:['b']},{...args,radius:65},{...args,ids:Array(33).fill('x')},{...args,preview:true}])
   assert.throws(()=>check(bad,inputSchema))
  assert.equal(!!inputSchema.properties.planId,list===tools)
 }
})

test('candidate wall affects just one existing home, and is independent of the draft and indoor checks',async t=>{
 const call=await client(t)
 const {ids:[,id,second]}=await call('apply_design',{operations:[street,home(0),home(80)]})
 const query={ids:[id,second],includePath:true}
 const audit=args=>call('inspect_district',{...query,...args})
 const before=await call('studio_status')
 const plan=await call('validate_design',{operations:[wall(10,21)]})
 assert.ok(plan.valid)
 assert.deepEqual(plan.warnings,[])
 assert.deepEqual(plan.districtAudit.affectedIds,[id])
 assert.equal(plan.districtAudit.errors,1)
 assert.equal(plan.changed[0].id,plan.ids[0])
 const candidate=await audit({planId:plan.planId})
 assert.equal(candidate.scope,'candidate')
 assert.deepEqual(candidate.summary,{fail:1,pass:1,unknown:0,not_applicable:0})
 const [issue]=candidate.issues
 assert.equal(issue.code,'ENTRY_BLOCKED')
 assert.equal(issue.blockerId,plan.ids[0])
 assert.equal(issue.state,'minecraft:bricks')
 assert.deepEqual(issue.at,{x:10,y:65,z:21})
 const draft=await audit()
 assert.equal(draft.scope,'draft')
 assert.equal(draft.summary.pass,2)
 assert.equal(draft.buildings[0].distance,6)
 assert.deepEqual(draft.buildings[0].path,[{x:10,y:65,z:21},{x:10,y:65,z:27}])
 await assert.rejects(audit({revision:'stale'}),/Stale/)
 await assert.rejects(audit({planId:'expired'}),/expired/)
 await assert.rejects(call('inspect_district',query,AbortSignal.abort()),{name:'AbortError'})
 assert.deepEqual(await call('studio_status'),before)
 assert.deepEqual((await call('apply_design',{planId:plan.planId})).ids,plan.ids)
 await assert.rejects(audit({planId:plan.planId}),/expired/)
 assert.equal((await audit()).summary.fail,1)
 assert.equal((await call('inspect_building',{id})).issueCount,0)
 await call('manage_design',{action:'undo'})
 assert.equal((await audit()).summary.pass,2)
 await call('manage_design',{action:'redo'})
 await call('save_project',{path:'wall.mcs'})
 await call('open_project',{mode:'open',path:'wall.mcs'})
 assert.equal((await audit()).summary.fail,1)
 await call('manage_design',{action:'remove',ids:plan.ids})
 assert.equal((await audit()).summary.pass,2)
})

test('C01–02 rotated assembly, blocked candidate, move, export and read back at both sites',async t=>{
 const call=await client(t)
 const plan=await call('validate_design',{template,origin:{x:0,y:64,z:0}})
 const area={minX:0,maxX:0,minY:65,maxY:65,minZ:0,maxZ:0}
 const preview=await call('inspect_district',{area,planId:plan.planId})
 assert.equal(preview.buildings[0].id,plan.ids[0])
 assert.equal(preview.summary.not_applicable,1)
 const {ids:[id,child]}=await call('apply_design',{planId:plan.planId})
 const edit=set=>({type:'edit',id,set})
 // Keep both chunks generated even when empty of buildings. An omitted
 // chunk reads as unknown and cannot prove that an old door is gone.
 const marker=(x,z)=>({type:'structure.add',x,y:64,z,boxes:[[0,0,0,0,0,0,'minecraft:stone']]})
 await call('apply_design',{operations:[edit({floors:3,rotation:90}),{...street,points:[[-24,64,-50],[-24,64,50]]},
  marker(-1,15),marker(95,79)]})
 const audit=args=>call('inspect_district',{ids:[child,id],...args})
 const good=await audit()
 assert.equal(good.buildings.length,1)
 assert.equal(good.buildings[0].distance,6)
 assert.deepEqual(good.buildings[0].start,{x:-13,y:65,z:0})
 const blocked=await call('validate_design',{operations:[wall(-13,0)]})
 assert.equal((await audit({planId:blocked.planId})).issues[0].blockerId,blocked.ids[0])
 assert.deepEqual(await audit(),good)
 await call('export_design',{format:'world',path:'west'})
 const move=await call('validate_design',{operations:[edit({x:80,z:64})]})
 assert.equal((await audit({planId:move.planId})).summary.not_applicable,1)
 await call('apply_design',{planId:move.planId})
 await assert.rejects(audit({planId:blocked.planId}),/expired/)
 const read=async layer=>(await call('read_blocks',{layer,points:[[-12,65,0],[80,65,76],[-13,65,0]]})).blocks.map(b=>b.state)
 const moved=await read('combined')
 assert.equal(moved[0],'minecraft:air')
 assert.match(moved[1],/oak_door/)
 await call('save_project',{path:'moved.mcs'})
 await call('open_project',{mode:'open',path:'moved.mcs'})
 assert.deepEqual(await read('combined'),moved)
 await call('export_design',{format:'world',path:'east'})
 await call('open_project',{mode:'world',path:'west'})
 const original=await read('world')
 assert.match(original[0],/oak_door/)
 assert.equal(original[1],'minecraft:air')
 assert.equal(original[2],'minecraft:air')
 await call('open_project',{mode:'world',path:'east'})
 const data=await read('world')
 assert.equal(data[0],'minecraft:air')
 assert.equal(data[1],moved[1])
 // A missing region is not a synthetic flat map.
 const unknown=await call('apply_design',{operations:[home(4000)]})
 const missing=await audit({ids:unknown.ids})
 assert.equal(missing.summary.unknown,1)
 assert.ok(!missing.complete&&missing.stats.missingChunks>0)
 assert.equal(missing.issues[0].code,'UNKNOWN_CHUNK')
})
