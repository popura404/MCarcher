import test from 'node:test'
import assert from 'node:assert/strict'
import {copyFile,readFile,readdir} from 'node:fs/promises'
import {gunzipSync} from 'node:zlib'
import path from 'node:path'
import {tools} from '../mcp/tools.cjs'
import {check} from '../mcp/protocol.cjs'
import {bundle} from './bundle.mjs'
import {flatSite} from './fixtures/planning.mjs'
import {planningWorld} from './fixtures/planning-world.mjs'
import {temporary} from '../world/test/fixtures.cjs'

const {createSession,parseProject}=bundle(`
 export {createSession} from './mcp/session'
 export {parseProject} from './src/model'
`)
const schema=name=>tools.find(t=>t.name===name).inputSchema
const signal=new AbortController().signal
const area=flatSite().area
const industry={id:'industrial-90s',revision:1}
const ref=({id,revision})=>({id,revision})
async function client(t,args){
 const s=await createSession(args)
 t.after(()=>s.close())
 return (name,params={},token=signal)=>{
  check(params,schema(name))
  return s.call(name,params,token)
 }
}
async function street(t){
 const tmp=await temporary()
 t.after(tmp.cleanup)
 const project='old.mcs'
 const src=path.join(tmp.dir,project)
 await copyFile(new URL('../docs/examples/v0.4-neighborhood.mcs',import.meta.url),src)
 const call=await client(t,{root:tmp.dir,project})
 const file=name=>readFile(path.join(tmp.dir,name))
 const disk=async name=>parseProject(gunzipSync(await file(name)).toString())
 return {call,file,disk,old:await disk(project)}
}

test('风格接口拒绝越权几何、文件地址、缺少明确确认和错误范围',()=>{
 const draft={name:'办公楼',appliesTo:['residential'],building:{wall:'quartz_block'}}
 for(const building of [{use:'office'},{x:0},{floors:1},{bay:3},{details:[]},{style:'shop'},{autoLayout:'program'}])
  assert.throws(()=>check({revision:'r',action:'create',draft:{...draft,building}},schema('edit_style')))
 for(const confirm of [false,'yes',undefined,1,null])
  assert.throws(()=>check({revision:'r',previewId:'test',confirm},schema('apply_style')))
 for(const patch of [{ref:{id:'bad'}},{filename:'other'},{excludeIds:[1]},{target:{x:1}},{ref:{...industry,revision:0}}])
  assert.throws(()=>check({revision:'r',ref:industry,target:{area},...patch},schema('preview_style')))
})

test('选区整批换色单次撤销和重做，保存重开一致、另存不改动源工程',async t=>{
 const {call,disk,file,old}=await street(t)
 const initial=await file('old.mcs')
 const {revision:start}=await call('studio_status')
 const copied=await call('edit_style',{action:'copy',revision:start,ref:industry,name:'河畔旧厂房'})
 const revision=copied.revision
 const request={revision,ref:ref(copied.style),target:{area}}
 const before=await call('studio_status')
 const p=await call('preview_style',request)
 assert.ok(p.ready)
 assert.equal(p.affected.length,21)
 assert.equal(p.skippedCount,3)
 assert.deepEqual(await call('studio_status'),before)
 const done=await call('apply_style',{revision,previewId:p.previewId,confirm:true})
 assert.equal((await call('studio_status')).undo,before.undo+1)
 const undo=await call('manage_design',{action:'undo',revision:done.revision})
 assert.equal((await call('read_object',{id:'old-street'})).material,old.objects[2].material)
 const redo=await call('manage_design',{action:'redo',revision:undo.revision})
 const saved=await call('save_project',{revision:redo.revision,path:'painted.mcs'})
 const project=await disk('painted.mcs')
 assert.equal(project.stylePresets[0].id,copied.style.id)
 assert.equal(project.stylePresets[0].revision,1)
 assert.equal(project.objects.length,old.objects.length)
 for(const [i,o] of project.objects.entries()){
  if(!p.affected.includes(o.id)){assert.deepEqual(o,old.objects[i]);continue}
  for(const [k,v] of Object.entries(copied.style[o.kind]))assert.equal(o[k],v)
 }
 const opened=await call('open_project',{mode:'open',path:'painted.mcs',revision:saved.revision})
 assert.deepEqual((await call('list_styles',{offset:2,limit:1})).styles,[copied.style])
 const again=await call('preview_style',{...request,revision:opened.revision})
 assert.ok(!again.ready)
 assert.equal(again.affected.length,0)
 assert.deepEqual(await file('old.mcs'),initial)
})

test('工程变化淘汰风格预览，预设修订无效及缺失模组均无部分写入',async t=>{
 const {call}=await street(t)
 const {revision:start}=await call('studio_status')
 const first=await call('edit_style',{action:'copy',ref:industry,revision:start,name:'草案'})
 const request={revision:first.revision,ref:ref(first.style),target:{id:'old-street'}}
 const p=await call('preview_style',request)
 const rename=await call('edit_style',{revision:first.revision,action:'rename',ref:request.ref,name:'定稿'})
 assert.equal(rename.style.revision,2)
 const action={revision:first.revision,previewId:p.previewId,confirm:true}
 await assert.rejects(call('apply_style',action),/Stale/)
 await assert.rejects(call('apply_style',{...action,revision:rename.revision}),/过期/)
 await assert.rejects(call('preview_style',{...request,revision:rename.revision}),/修订号/)
 const update=await call('edit_style',{action:'update',revision:rename.revision,ref:ref(rename.style),
  draft:{name:'试验',appliesTo:['road'],road:{sidewalkMaterial:'sample:missing_paver'}}})
 assert.equal(update.style.revision,3)
 const changed={...request,ref:ref(update.style),revision:update.revision}
 assert.equal(update.style.materials[0].code,'missing')
 const status=await call('studio_status')
 await assert.rejects(call('preview_style',changed,AbortSignal.abort()),{name:'AbortError'})
 const failed=await call('preview_style',changed)
 assert.ok(!failed.ready)
 assert.equal(failed.materials[0].field,'sidewalkMaterial')
 await assert.rejects(call('apply_style',{revision:changed.revision,previewId:failed.previewId,confirm:true}),/未通过/)
 assert.deepEqual(await call('studio_status'),status)
})

test('底图替换使真实 Anvil 道路换色预览失效，旧对象和撤销栈没有变动',async t=>{
 const s=await planningWorld(t)
 const call=await client(t,{root:s.root,world:'base'})
 const {revision:start}=await call('studio_status')
 const {ids:[id],revision}=await call('apply_design',{revision:start,operations:[
  {type:'road.add',points:[[3,64,6],[32,64,6]],width:5,sidewalk:2,lamps:false}
 ]})
 const original=await call('read_object',{id})
 const p=await call('preview_style',{revision,target:{id},ref:industry})
 assert.ok(p.ready,JSON.stringify(p.issues))
 const before=await call('studio_status')
 await s.replace()
 const action={revision,previewId:p.previewId,confirm:true}
 await assert.rejects(call('apply_style',action),/底图区块/)
 await assert.rejects(call('apply_style',action),/过期/)
 assert.deepEqual(await call('read_object',{id}),original)
 const after=await call('studio_status')
 for(const k of ['revision','undo','redo','dirty','pendingPatches','objects'])assert.equal(after[k],before[k])
 assert.deepEqual((await readdir(s.root)).sort(),['base','changed'])
})
