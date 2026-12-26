import test from 'node:test'
import assert from 'node:assert/strict'
import {bundle} from './bundle.mjs'
import {tools} from '../mcp/tools.cjs'
import {tools as editor} from '../mcp/editor-tools.cjs'
import {check} from '../mcp/protocol.cjs'

const {createSession,createSkills,skillInfo,planText}=bundle(`
 export {createSession} from './mcp/session'
 export {createSkills} from './mcp/skills'
 export {skillInfo,planText} from './src/agent-plan'
`)
const name='china-millennium',origin={x:231,y:65,z:-117}
const validate=(tools,method,args)=>check(args,tools.find(t=>t.name===method).inputSchema)

test('MCP validates a named template, reuses its exact plan and can apply a different variant directly',async t=>{
 const session=await createSession({root:process.cwd(),enabled:[name]})
 t.after(()=>session.close())
 const signal=new AbortController().signal
 async function call(method,args){
  validate(tools,method,args)
  return session.call(method,args,signal)
 }
 const {revision,skills}=await call('list_skills',{})
 for(const variant of ['hall','landmark','campus','courtyard'])assert.ok(skills[0].variants.includes(variant))
 const read=async args=>JSON.parse((await call('read_skill',{name,part:'template',...args})).markdown).operations
 const primary=await read({}),tower=await read({variant:'landmark'}),hall=await read({variant:'hall'})
 assert.equal(new Set([primary,tower,hall].map(ops=>ops[0].name)).size,3)
 const args={template:name,origin,revision,variant:'landmark'}
 const plan=await call('validate_design',args)
 assert.ok(plan.valid&&plan.planId)
 assert.equal(plan.changed[0].name,tower[0].name)
 await assert.rejects(read({part:'guide',variant:'hall'}),/variant/)
 await assert.rejects(read({variant:'absent'}),/variant/)
 await assert.rejects(call('apply_design',{...args,variant:'absent'}),/variant/)
 await assert.rejects(call('validate_design',{revision,operations:primary,variant:'hall'}),/variant/)
 await assert.rejects(call('apply_design',{revision,planId:plan.planId,variant:'hall'}),/planId/)
 const placed=await call('apply_design',{revision,planId:plan.planId})
 assert.ok(placed.applied)
 assert.equal((await call('read_object',{id:placed.ids[0]})).name,tower[0].name)
 const next=await call('apply_design',{...args,revision:placed.revision,origin:{...origin,x:0},variant:'hall'})
 assert.ok(next.applied)
 assert.equal(next.changed[0].name,hall[0].name)
})

test('desktop MCP uses the chosen shared exercise for preview and submission',()=>{
 const docs=[createSkills(process.cwd(),[name]).get(name)]
 const args={exercise:name,origin,variant:'landmark',revision:'current'}
 validate(editor,'validate_design',args)
 validate(editor,'submit_design',{...args,title:'地标'})
 const query={name,part:'exercise',variant:args.variant}
 validate(editor,'read_skill',query)
 const page=skillInfo('read_skill',query,docs,()=>true)
 const [local]=JSON.parse(page.markdown).operations
 const [placed]=JSON.parse(planText(args,docs)).operations
 assert.deepEqual(placed,{...local,x:local.x+origin.x,y:local.y+origin.y,z:local.z+origin.z})
 assert.throws(()=>planText(args,[]),/未分享/)
 assert.throws(()=>planText({...args,variant:'absent'},docs),/variant/)
 assert.throws(()=>planText({operations:[placed],variant:'hall'},docs),/variant/)
 for(const variant of ['',null,1,'x'.repeat(65)]){
  assert.throws(()=>validate(editor,'read_skill',{...query,variant}))
  assert.throws(()=>validate(tools,'validate_design',{revision:'current',template:name,origin,variant}))
 }
})
