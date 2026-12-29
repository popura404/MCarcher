import test from 'node:test'
import assert from 'node:assert/strict'
import {copyFile,mkdtemp,readFile,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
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

async function client(t,template=name,prepare){
 const root=await mkdtemp(join(tmpdir(),'millennium-'))
 if(prepare)await prepare(root)
 const session=await createSession({root,enabled:[template]})
 t.after(async()=>{await session.close();await rm(root,{recursive:true,force:true})})
 let {revision}=await session.call('studio_status',{},new AbortController().signal)
 return async(method,args={})=>{
  const spec=tools.find(t=>t.name===method).inputSchema
  if(spec.required.includes('revision'))args={revision,...args}
  check(args,spec)
  const r=await session.call(method,args,new AbortController().signal)
  revision=r.revision
  return r
 }
}

test('both MCP transports describe numeric building angles on creation and edit',()=>{
 for(const [transport,commit] of [[tools,'apply_design'],[editor,'submit_design']]){
  for(const method of ['validate_design',commit]){
   const spec=transport.find(t=>t.name===method).inputSchema
   const fields=spec.properties.operations.items.properties
   for(const angle of [fields.rotation,fields.set.properties.rotation]){
    assert.equal(angle.type,'number')
    assert.match(angle.description,/建筑/)
   }
   const run=operation=>validate(transport,method,{revision:'current',operations:[operation],
    ...(method==='submit_design'?{title:'斜街商铺'}:{})})
   for(const op of [rotation=>({type:'building.add',x:0,y:64,z:0,rotation}),
    rotation=>({type:'edit',id:'house',set:{rotation}})]){
    for(const angle of [-38.8,0,45,382.5])run(op(angle))
    for(const angle of [null,'38.8',NaN,Infinity,{}])assert.throws(()=>run(op(angle)),/rotation/)
   }
  }
 }
})

test('MCP retains oblique buildings in checked plans, exact blocks, edits and reopened projects',async t=>{
 const call=await client(t)
 for(const topic of ['building','edit'])assert.match((await call('design_schema',{topic})).rules.join(),/rotation.*任意/)
 for(const topic of ['prefab','structure'])assert.match((await call('design_schema',{topic})).rules.join(),/rotation.*270/)
 const building={type:'building.add',style:'shop',x:-32,y:64,z:-16,width:17,depth:13,floors:3,rotation:-38.8}
 const plan=await call('validate_design',{operations:[building]})
 assert.ok(plan.valid,plan.issues.join())
 const {ids:[id]}=await call('apply_design',{planId:plan.planId})
 const read=()=>call('read_object',{id})
 const obj=await read()
 assert.equal(obj.rotation,321.2)
 assert.deepEqual(obj.bounds,plan.changed[0].bounds)
 const {minX,minZ,maxX,maxZ}=obj.bounds
 assert.deepEqual([minX,minZ],[building.x,building.z])
 assert.ok(maxX-minX+1>building.width && maxZ-minZ+1>building.depth)
 const {blocks}=await call('read_blocks',{layer:'design',points:[[minX,64,minZ],[maxX,64,maxZ],
  [Math.floor((minX+maxX)/2),64,Math.floor((minZ+maxZ)/2)]]})
 assert.deepEqual(blocks.map(b=>b.source),['none','none','design'])
 const info=await call('inspect_building',{id,level:0})
 assert.equal(info.rotation,obj.rotation)
 assert.deepEqual([info.plan.width,info.plan.depth],[17,13])
 assert.ok(info.plan.frontVector.x>0 && info.plan.frontVector.z>0)
 const edit=set=>call('apply_design',{operations:[{type:'edit',id,set}]})
 await edit({rotation:382.5})
 await edit({floors:2})
 assert.equal((await read()).rotation,22.5)
 await call('save_project',{path:'rotated.mcs'})
 await call('open_project',{mode:'open',path:'rotated.mcs'})
 assert.equal((await read()).rotation,22.5)
})

test('assembly follows its oblique root, while standalone structures and projections stay cardinal',async t=>{
 const call=await client(t)
 const shape={type:'structure.add',x:0,y:64,z:40,boxes:[[0,0,0,2,1,2,'minecraft:stone']]}
 const apply=op=>call('apply_design',{operations:[op]})
 await assert.rejects(apply({...shape,rotation:15}),/rotation|旋转/)
 await assert.rejects(apply({type:'prefab.add',index:0,x:0,y:64,z:40,rotation:15}),/rotation|旋转/)
 const {ids:[projection]}=await apply({...shape,rotation:90})
 await assert.rejects(apply({type:'edit',id:projection,set:{rotation:12.5}}),/rotation|旋转/)
 assert.equal((await call('read_object',{id:projection})).rotation,90)
 const {ids,groups}=await apply({type:'building.add',style:'residential',width:25,depth:13,x:-18,y:64,z:-26,
  rotation:32.5,assembly:{recipe:'cn-residence',version:1}})
 assert.equal(ids.length,3)
 const edited=await apply({type:'edit',id:ids[0],set:{rotation:45}})
 assert.deepEqual(edited.groups,groups)
 await call('save_project',{path:'group.mcs'})
 await call('open_project',{mode:'open',path:'group.mcs'})
 const root=await call('read_object',{id:ids[0]})
 assert.equal(root.rotation,45)
 for(const id of ids.slice(1)){
  const part=await call('read_object',{id})
  assert.equal(part.binding.parentId,root.id)
  assert.deepEqual(part.groupBounds,root.groupBounds)
 }
})

test('a validated assembly keeps IDs through atomic edits, save, detach, remove and undo',async t=>{
 const call=await client(t)
 const plan=await call('validate_design',{template:name,origin:{x:0,y:64,z:0}})
 const [id,front,east]=plan.ids
 assert.equal(plan.operations.length,1)
 assert.deepEqual(plan.groups,[{rootId:id,childIds:[front,east]}])
 assert.match(plan.warnings.join(),/mc-map-studio-2/)
 const placed=await call('apply_design',{planId:plan.planId})
 assert.deepEqual(placed.groups,plan.groups)
 assert.deepEqual(placed.ids,plan.ids)
 const obj=id=>call('read_object',{id})
 assert.deepEqual((await obj(id)).assembly.slots,{front,east})
 assert.equal((await obj(east)).binding.parentId,id)
 assert.deepEqual((await obj(id)).groupBounds,(await obj(front)).groupBounds)
 const edit=(id,set)=>call('apply_design',{operations:[{type:'edit',id,set}]})
 const manage=(action,args)=>call('manage_design',{action,...args})
 const status=await call('studio_status')
 await assert.rejects(edit(east,{x:99}),new RegExp(id))
 await assert.rejects(manage('remove',{ids:[front]}),new RegExp(id))
 await assert.rejects(edit(id,{width:26}),/ASSEMBLY_UNSUPPORTED_EDIT/)
 assert.deepEqual(await call('studio_status'),status)
 const updated=await edit(id,{floors:3,rotation:90,x:-32})
 assert.deepEqual(updated.ids,placed.ids)
 assert.equal((await obj(front)).bounds.maxY,79)
 await manage('undo')
 assert.equal((await obj(front)).bounds.maxY,94)
 await manage('redo')
 assert.equal((await call('save_project',{path:'three.mcs'})).format,'mc-map-studio-2')
 await call('open_project',{mode:'open',path:'three.mcs'})
 assert.equal((await obj(front)).binding.parentId,id)
 await manage('detach_group',{id:east})
 assert.equal((await obj(id)).assembly,undefined)
 assert.equal((await obj(front)).binding,undefined)
 await edit(east,{x:99})
 await manage('undo')
 await manage('undo')
 assert.equal((await obj(front)).binding.parentId,id)
 await manage('remove',{ids:[id]})
 assert.equal((await call('list_objects')).total,0)
 await manage('undo')
 assert.deepEqual((await call('list_objects')).entries.map(e=>e.id),placed.ids)
})

test('S11 protect old v1–v4 files on first shop-house save, then allow edits to the new copy',async t=>{
 let folder
 const call=await client(t,name,async root=>{
  folder=root
  for(const [v,file] of [[1,'v0.7-site'],[3,'v0.7-heightmap'],[4,'v0.8-crossing']])
   await copyFile(new URL('../docs/examples/'+file+'.mcs',import.meta.url),join(root,'old'+v+'.mcs'))
 })
 const home=await call('apply_design',{template:name,origin})
 await call('save_project',{path:'old2.mcs'})
 for(const v of [1,2,3,4]){
  const path='old'+v+'.mcs',copy='new'+v+'.mcs'
  const original=await readFile(join(folder,path))
  assert.equal((await call('open_project',{mode:'open',path})).format,'mc-map-studio-'+v)
  const {ids:[id,front]}=await call('apply_design',{operations:[{type:'building.add',
   x:-1200,y:64,z:1200,assembly:{recipe:'shop-house',version:1}}]})
  const oldStatus=await call('studio_status')
  await assert.rejects(call('save_project'),/商住楼.*新文件名/)
  await assert.rejects(call('save_project',{path}),/新文件名/)
  assert.deepEqual(await call('studio_status'),oldStatus)
  assert.equal((await call('save_project',{path:copy})).format,'mc-map-studio-'+Math.max(v,2))
  await call('open_project',{mode:'open',path:copy})
  await call('apply_design',{operations:[{type:'edit',id,set:{floors:7}}]})
  assert.equal((await call('save_project')).path,copy)
  await call('open_project',{mode:'open',path:copy})
  const root=await call('read_object',{id})
  assert.equal(root.floors,7)
  assert.deepEqual(root.assembly.slots,{front})
  if(v===2)assert.equal((await call('read_object',{id:home.ids[0]})).assembly.recipe,'cn-residence')
  assert.deepEqual(await readFile(join(folder,path)),original)
 }
})

test('S12 template pages describe linked, independent and static placement',async t=>{
 const call=await client(t)
 const scope=async variant=>(await call('read_skill',{name,part:'template',variant,limit:42})).editScope
 assert.match(await scope('shop-house'),/商住楼联动/)
 assert.match(await scope('campus'),/仅编辑主体/)
 assert.match(await scope('arena'),/静态投影/)
})

for(const [template,count] of [[name,18],['china-districts',9],['street-layout',4],['irregular-building',5]])
test('all '+count+' '+template+' templates validate, apply and reopen with the original object order',async t=>{
 const call=await client(t,template)
 const {skills:[skill]}=await call('list_skills')
 assert.equal(skill.variants.length,count-1)
 for(const variant of [undefined,...skill.variants]){
  const path=(variant??'default')+'.mcs'
  await call('open_project',{mode:'new'})
  const plan=await call('validate_design',{template,origin,...(variant?{variant}:{})})
  assert.ok(plan.valid,plan.issues.join())
  const placed=await call('apply_design',{planId:plan.planId})
  assert.deepEqual(placed.ids,plan.ids)
  const saved=await call('save_project',{path})
  const shop=template===name&&variant==='shop-house'
  assert.equal(saved.format,template===name&&(!variant||shop)?'mc-map-studio-2':'mc-map-studio-1')
  await call('open_project',{mode:'open',path})
  assert.deepEqual((await call('list_objects',{limit:64})).entries.map(o=>o.id),plan.ids)
  if(shop){
   const [rootId,front]=plan.ids
   assert.equal(plan.ids.length,2)
   assert.deepEqual(plan.groups,[{rootId,childIds:[front]}])
   assert.deepEqual((await call('read_object',{id:rootId})).assembly,{recipe:'shop-house',version:1,slots:{front}})
   assert.deepEqual((await call('read_object',{id:front})).binding,{parentId:rootId,slot:'front'})
   assert.match(plan.warnings.join(),/商住楼联动/)
  }
 }
})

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

test('desktop MCP uses the chosen shared template and still accepts the old argument',()=>{
 const docs=[createSkills(process.cwd(),[name]).get(name)]
 const args={template:name,origin,variant:'landmark',revision:'current'}
 const {template,...rest}=args,legacy={...rest,exercise:template}
 assert.equal(planText(args,docs),planText(legacy,docs))
 validate(editor,'validate_design',legacy)
 validate(editor,'submit_design',{...legacy,title:'地标'})
 assert.throws(()=>planText({...args,exercise:name},docs),/不可同时/)
 validate(editor,'validate_design',args)
 validate(editor,'submit_design',{...args,title:'地标'})
 const query={name,part:'template',variant:args.variant}
 validate(editor,'read_skill',query)
 const page=skillInfo('read_skill',query,docs,()=>true)
 assert.equal(page.template,true)
 const oldQuery={...query,part:'exercise'}
 validate(editor,'read_skill',oldQuery)
 assert.equal(skillInfo('read_skill',oldQuery,docs,()=>true).markdown,page.markdown)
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
