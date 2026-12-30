import test from 'node:test'
import assert from 'node:assert/strict'
import {join} from 'node:path'
import {gzipSync} from 'node:zlib'
import {writeFile} from 'node:fs/promises'
import {temporary} from '../world/test/fixtures.cjs'
import {verifyUrbanWorld} from '../tools/urban-example.mjs'
import {bundle} from './bundle.mjs'
import {planningContext} from './fixtures/planning.mjs'

const api=bundle(`
 export * from './engine/index.ts'
 export {fresh,initialView,parseProject,serialize} from './src/model'
 export {updateGroup,copyGroup} from './src/assembly'
 export {checkChangedSupport} from './src/entrance-site'
 export {proposal} from './src/planner'
 export {inspectBuilding} from './src/inspect-building'
 export {auditDistrict} from './src/district-audit'
 export {compile} from './src/compile-worker'
 export {createSession} from './mcp/session'
 export {workspace} from './mcp/workspace'
`)
const x=-17,z=-9
const kinds=['piers','stepped','retaining','basement']
function terrain(){
 const width=17,depth=13
 const heights=Uint16Array.from({length:width*depth},(_,i)=>Math.round(65535*Math.floor((i%width)/5)/3))
 return {kind:'terrain',id:'hills',name:'山坡',x,y:64,z,width,depth,sourceWidth:width,sourceDepth:depth,
  heights,min:62,max:65,sea:61,water:false,invert:false,sampling:'nearest',material:'minecraft:stone'}
}
const slope=()=>({...api.fresh(),objects:[terrain()]})
function add(kind,p=slope(),base={},fields={}){
 const op={type:'building.add',style:'residential',x,z,width:17,depth:13,floors:2,
  entranceDesign:{base:{kind,plinthHeight:3,...base}},...fields}
 const {objects}=api.proposal(JSON.stringify({operations:[op]}),p)
 api.checkChangedSupport(p,objects)
 return {...p,objects}
}
const reopen=p=>api.parseProject(api.serialize(p,api.initialView()))
function read(b,boxes=[undefined]){
 const cells=new Map()
 for(const box of boxes)api.generate([b],(x,y,z,s)=>{
  const key=[x,y,z].join()
  assert.ok(!cells.has(key))
  if(box)assert.ok(api.inBounds(box,x,y,z))
  cells.set(key,s)
 },box)
 return cells
}

test('逐柱测高、台阶条基、挡土回填和带梯口半地下室按真实坡度落地',()=>{
 for(const kind of kinds){
  const p=add(kind),b=p.objects.at(-1),g=read(b)
  const block=(i,y,j)=>g.get([x+i,y,z+j].join())
  assert.equal(b.y,67)
  const {foundation:s,reachableFloors}=api.inspectBuilding(b,0)
  assert.equal(reachableFloors,b.floors)
  assert.deepEqual([s.low,s.high],[62,65])
  assert.equal(s.minY,api.objectBounds(b).minY)
  assert.deepEqual(read(reopen(p).objects.at(-1)),g)
  if(kind==='piers'){
   assert.ok(s.columns<30)
   assert.equal(block(0,62,0),'minecraft:stone_bricks')
   assert.equal(block(16,65,12),'minecraft:stone_bricks')
   assert.equal(block(16,64,12),undefined)
   assert.equal(block(1,66,0),undefined)
  }else if(kind==='stepped'){
   assert.equal(block(5,62,4),'minecraft:stone_bricks')
   assert.equal(block(6,62,4),undefined)
   assert.equal(block(0,61,0),'minecraft:stone_bricks')
  }else if(kind==='retaining'){
   assert.equal(block(1,63,4),'minecraft:dirt')
   assert.equal(block(1,66,4),'minecraft:cobblestone')
   assert.equal(block(0,61,4),'minecraft:stone_bricks')
  }else{
   assert.equal(block(1,62,10),'minecraft:stone_bricks')
   assert.equal(block(7,64,8),api.AIR)
   for(let y=63;y<=66;y++)assert.match(block(1,y,10),/ladder.*facing=east/)
   assert.match(block(1,67,10),/trapdoor.*half=top/)
   assert.deepEqual(s.hatch,{x:x+1,y:67,z:z+10})
   assert.equal(block(1,69,10),api.AIR)
   assert.deepEqual(api.inspectBuilding(b,0).issues.filter(i=>i.kind==='basement'),[])
  }
 }
})

test('四种住宅台基在四向旋转、分层裁剪、入口巡检与施工导出中使用同一接地点',async()=>{
 for(const kind of kinds)for(const rotation of [0,90,180,270]){
  const project=add(kind,api.fresh(),{},{rotation}),b=project.objects[0]
  assert.ok(!Object.hasOwn(b,'foundationTerrain'))
  const area=api.objectBounds(b)
  assert.deepEqual(read(b,[{...area,maxY:63},{...area,minY:64,maxY:66},{...area,minY:67}]),read(b))
  const audit=await api.auditDistrict(planningContext({project}),{ids:[b.id]},undefined,true)
  assert.equal(audit.summary.pass,1,JSON.stringify(audit.issues))
  const patch=await api.compile({op:'patch',items:[b],old:[],zones:[],flat:64})
  assert.deepEqual(patch.problems,[])
 }
})

test('填切预算、地形适用范围、测量数据和实际支撑失效均阻止提交',async()=>{
 assert.throws(()=>add('piers',slope(),{maxFill:0}),/填切/)
 assert.throws(()=>add('basement',slope(),{maxCut:0}),/填切/)
 assert.throws(()=>add('basement',slope(),{plinthHeight:4}),/悬空/)
 assert.throws(()=>add('piers',slope(),{plinthHeight:1}),/地形不适用/)
 assert.throws(()=>add('stepped',slope(),{maxCut:4097}),/最大切方/)
 assert.throws(()=>add('retaining',slope(),{maxFill:16385}),/最大填方/)
 assert.throws(()=>add('piers',slope(),{},{style:'warehouse'}),/独立住宅/)
 assert.throws(()=>add('piers',slope(),{},{width:128,depth:128}),/4096/)
 const wet=slope()
 Object.assign(wet.objects[0],{water:true,sea:63})
 assert.throws(()=>add('piers',wet),/水面/)
 const p=add('piers'),b=p.objects.at(-1)
 const invalid=JSON.parse(api.serialize(p,api.initialView()))
 invalid.objects.at(-1).foundationTerrain.pop()
 assert.throws(()=>api.parseProject(JSON.stringify(invalid)),/测高记录/)
 assert.throws(()=>api.checkChangedSupport(p,[b]),/重新勘测/)
 const copy=api.copyGroup(p,b,35,0,0)[0]
 assert.equal(copy.foundationTerrain,undefined)
 assert.equal(api.objectBounds(copy).minY,64)
 const changed=api.updateGroup(p,{...b,entranceDesign:undefined,y:64})
 assert.equal(changed.at(-1).foundationTerrain,undefined)
 const hole=api.makePrefab('hole',x,61,z,{name:'空洞',width:1,depth:1,height:1,palette:[api.AIR],blocks:[0,0],warnings:[]},{includeAir:true})
 const broken={...p,objects:[...p.objects,hole]}
 assert.throws(()=>api.checkChangedSupport(p,broken.objects),/支撑不足/)
 const audit=await api.auditDistrict(planningContext({project:broken}),{ids:[b.id]},undefined,true)
 assert.ok(audit.issues.some(i=>i.code==='ENTRY_UNSUPPORTED'&&i.at.y===61))
 await assert.rejects(api.compile({op:'patch',items:broken.objects,old:[],zones:[],flat:64}),/支撑不足/)
 const brokenPier={...p,objects:[...p.objects,{...hole,y:65}]}
 assert.throws(()=>api.checkChangedSupport(p,brokenPier.objects),/支撑不足/)
 await assert.rejects(api.compile({op:'patch',items:brokenPier.objects,old:[],zones:[],flat:64}),/台基被后写/)
 const overwrite={...hole,y:65,template:{...hole.template,palette:['minecraft:stone_bricks']}}
 assert.throws(()=>api.checkChangedSupport(p,[...p.objects,overwrite]),/支撑不足/)
})

test('编辑住宅重勘台基、维持原门廊与楼层定制，禁止遮挡梯口或侵入保护区',async()=>{
 const form={base:{kind:'piers',plinthHeight:3},porch:{approach:'ramp',canopy:true,rails:true}}
 const floorPlans={0:{details:[[4,1,5,4,1,5,'stone']]}}
 const p=add('piers',slope(),{},{entranceDesign:form,floorPlans}),b=p.objects.at(-1)
 const edit=(set,project=p)=>api.proposal(JSON.stringify({operations:[{type:'edit',id:b.id,set}]}),project)
 const changes={entranceDesign:{...b.entranceDesign,base:{kind:'basement',plinthHeight:3}}}
 const {objects,notes}=edit(changes),changed=objects.at(-1)
 assert.match(notes[0],/承重.+切方.+填方/)
 assert.deepEqual(changed.entranceDesign.porch,b.entranceDesign.porch)
 assert.deepEqual(changed.floorPlans,b.floorPlans)
 assert.equal(b.entranceDesign.base.kind,'piers')
 assert.throws(()=>edit({foundationTerrain:[0]}))
 assert.throws(()=>edit({...changes,floorPlans:{0:{details:[[1,1,10,1,1,10,'stone']]}}}),/半地下室梯口/)
 const zone={id:'z',name:'保留',minX:x+4,maxX:x+4,minY:63,maxY:63,minZ:z+4,maxZ:z+4}
 assert.throws(()=>edit(changes,{...p,zones:[zone]}),/保护区/)
 const restored=reopen({...p,objects})
 const patch=await api.compile({op:'patch',items:p.objects,old:[],zones:[],flat:64})
 const update=await api.compile({op:'patch',items:restored.objects,old:patch.history,zones:[],flat:64})
 assert.deepEqual(update.problems,[])
 assert.equal(api.inspectBuilding(restored.objects.at(-1),0).checks.find(c=>c.title==='半地下室梯口').pass,true)
})

test('实地导出 · 高度图上四种住宅进入同一世界，逐区块核验台基及地下通道',async t=>{
 const tmp=await temporary()
 let session
 t.after(async()=>{try{await session?.close()}finally{await tmp.cleanup()}})
 const site={...api.fresh(),objects:kinds.map((_,i)=>({...terrain(),id:'hill'+i,x:x+i*26}))}
 await writeFile(join(tmp.dir,'site.mcs'),gzipSync(api.serialize(site,api.initialView())))
 session=await api.createSession({root:tmp.dir,enabled:[]})
 const signal=new AbortController().signal
 let {revision}=await session.call('studio_status',{},signal)
 async function call(name,args){
  const result=await session.call(name,{revision,...args},signal)
  revision=result.revision
  return result
 }
 await call('open_project',{mode:'open',path:'site.mcs'})
 const operations=kinds.map((kind,i)=>({type:'building.add',style:'residential',x:x+i*26,z,width:17,depth:13,floors:2,
  entranceDesign:{base:{kind,plinthHeight:3},porch:{approach:i%2?'ramp':'switchback'}}}))
 await call('apply_design',{operations})
 await call('save_project',{path:'survey.mcs'})
 const {project}=await api.workspace(tmp.dir).load('survey.mcs')
 const output=await call('export_design',{format:'world',path:'houses',spawn:{x:0,z:24}})
 assert.ok(output.valid,JSON.stringify(output.issues))
 const actual=await verifyUrbanWorld(project,join(tmp.dir,'houses'))
 assert.ok(actual.chunks>=8&&actual.solid>4000)
 t.diagnostic('读回 '+actual.cells+' 格，'+actual.chunks+' 个区块')
})
