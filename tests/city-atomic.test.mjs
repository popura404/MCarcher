import test from 'node:test'
import assert from 'node:assert/strict'
import {gzipSync,gunzipSync} from 'node:zlib'
import {readFile,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {temporary} from '../world/test/fixtures.cjs'
import {bundle} from './bundle.mjs'
import {citySite,planningContext} from './fixtures/city.mjs'

const {planDistrict,replanDistrict,stageBatches,districtProject,reviewKey,verifySite,scene,editStyle,revisit,
 initialView,serialize,parseProject,updateGroup,design,bounds}=bundle(`
 export {planDistrict,replanDistrict} from './src/urban/plan'
 export {stageBatches,districtProject,reviewKey} from './src/urban/stage'
 export {verifySite} from './src/urban/evidence'
 export {scene} from './src/city/assemble'
 export {revisit} from './src/city/revisit'
 export {editStyle} from './src/styles/presets'
 export {initialView,serialize,parseProject,design,bounds} from './src/model'
 export {updateGroup} from './src/assembly'
`)

const save=p=>serialize(p,initialView())
const errors=issues=>issues.filter(q=>q.level==='error')

// Keep the timestamp, surface, palettes and world identity unchanged. Only
// one cell in a single detailed chunk differs from the reviewed source.
function chunks(){
 const sections=Array.from({length:9},(_,i)=>({y:i-4,blocks:new Uint16Array(4096).fill(i===8?0:1)}))
 sections[0].blocks.fill(3,0,256)
 sections.at(-1).blocks.fill(2,0,256)
 const biomes=Array.from({length:24},(_,i)=>({y:i-4,palette:['minecraft:plains','minecraft:forest'],cells:new Uint8Array(64)}))
 const base={partial:false,status:'minecraft:full',dataVersion:3465,timestamp:1,blockEntities:[],
  palette:['minecraft:air','minecraft:stone','minecraft:grass_block[snowy=false]','minecraft:bedrock','minecraft:granite'],
  top:new Uint16Array(256).fill(2),heights:new Int16Array(256).fill(64),colors:new Uint32Array(256).fill(0x91bd59)}
 return change=>async (coords,detail)=>coords.map(([cx,cz])=>{
  const c={...base,cx,cz}
  if(!detail)return c
  const data={sections,biomes}
  if(cx===-1&&cz===0&&change){
   if(change==='block'){
    data.sections=structuredClone(sections)
    data.sections[7].blocks[4*256+15]=4 // (-1,52,0), below the height map
   }else{
    data.biomes=structuredClone(biomes)
    data.biomes[8].cells[3]=1 // quart containing (-1,64,0)
   }
  }
  return {...c,...data}
 })
}

let first
const district=()=>first??=prepare()
async function prepare(){
 const site=citySite(),read=chunks()
 const p=editStyle(site.project,{action:'copy',ref:site.styles.warehouse,name:'厂区定制'})
 const {id,revision}=p.stylePresets[0]
 const spec={...site.spec,styles:{warehouse:{id,revision},road:{id,revision}}}
 p.world={path:'memory://city-atomic',dimension:'minecraft:overworld',name:p.name,dataVersion:3465}
 const world={...p.world,minY:-64,maxY:319,serial:1}
 const context=(change,project=p)=>planningContext({world,readChunks:read(change)},project)
 const ctx=context(),before=save(p)
 const c=await planDistrict(ctx,spec)
 assert.deepEqual(errors(c.issues).slice(0,5),[])
 assert.equal(c.ready,true)
 assert.equal(c.access.passed,33)
 assert.ok(c.evidence.some(([x,z,key])=>x===-1&&z===0&&key.length===64))
 const unchanged=()=>{
  assert.equal(save(p),before)
  assert.equal(reviewKey(p,c),c.reviewKey)
 }
 unchanged()
 return {ctx,c,context,unchanged}
}

async function confirm(ctx,c,options){
 await verifySite(ctx,c.evidence,options)
 return districtProject(ctx.project,c)
}

test('C6 · 复核后只改一个地下方块、一个群系单元或引用的风格修订，整片确认均失败',async t=>{
 const {ctx,c,context,unchanged}=await district()
 t.diagnostic('关联底图共 '+c.evidence.length+' 个区块，每次仅变更一个单元')
 for(const change of ['block','biome']){
  await assert.rejects(confirm(context(change),c),/底图区块 \(-1, 0\) 已变化/)
  unchanged()
 }
 const ref=c.spec.styles.warehouse
 const next=editStyle(ctx.project,{action:'rename',ref,name:'厂区改版'})
 assert.equal(next.stylePresets[0].revision,ref.revision+1)
 const before=save(next)
 await assert.rejects(confirm(context(undefined,next),c),/修订号/)
 assert.equal(save(next),before)
 unchanged()
})

test('C6 · 确认期间换风格、取消第二次读取或在读完最后区块时取消，发布前均停止',async()=>{
 const {c,context,unchanged}=await district()
 const ctx=context()
 const changed=editStyle(ctx.project,{action:'rename',ref:c.spec.styles.warehouse,name:'厂区另版'})
 const before=save(changed)
 await assert.rejects(confirm(ctx,c,{onProgress:(_,done)=>{
  if(done>0)ctx.project=changed
 }}),/试算期间工程或底图已变化/)
 assert.equal(ctx.project,changed)
 assert.equal(save(changed),before)
 unchanged()
 for(const at of [8,c.evidence.length]){
  await cancelWhen(options=>confirm(context(),c,options),'核对底图',at)
  unchanged()
 }
})

async function cancelWhen(run,stage,at){
 const controller=new AbortController()
 await assert.rejects(run({signal:controller.signal,onProgress:(name,done)=>{
  if(name===stage&&done===at)controller.abort()
 }}),{name:'AbortError'})
 assert.ok(controller.signal.aborted,stage)
}

// C1 has two construction batches. Add four residences through the actual
// local replanner so that "second" and "last" are different boundaries.
let expanded
const construction=()=>expanded??=prepareConstruction()
async function prepareConstruction(){
 const {ctx,c,unchanged}=await district()
 const next=await replanDistrict(ctx,c,{uses:['residential'],counts:{residential:14}})
 assert.deepEqual(errors(next.issues).slice(0,4),[])
 assert.equal(next.ready,true)
 const batches=next.batches.filter(b=>!b.tiles)
 assert.ok(batches.length>=3)
 const roots=next.items.filter(o=>o.kind!=='terrain'&&!o.binding)
 const ids=Object.fromEntries(roots.map(o=>[o.id,o.id]))
 const land=scene(ctx,next.items.filter(o=>next.city.layers.some(l=>l.id===o.id&&l.stage!=='finish')))
 const stage=(items,issues,options)=>stageBatches(land,next.spec,items,issues,options,ids)
 const issues=[],clean=await stage(roots,issues)
 assert.deepEqual(errors(issues),[])
 assert.deepEqual(clean.batches,batches)
 const check=()=>{
  unchanged()
  assert.equal(reviewKey(ctx.project,next),next.reviewKey)
 }
 check()
 return {roots,batches,stage,check}
}

test('C6 · 第二批及末批实际材料审核失败，已通过的批次和联动附件全部丢弃',async t=>{
 const {roots,batches,stage,check}=await construction()
 t.diagnostic('地貌之后的对象复核各批含附件 '+batches.map(b=>b.ids.length).join(' / ')+' 项')
 for(const index of [1,batches.length-1]){
  const target=roots.find(o=>o.kind==='building'&&batches[index].ids.includes(o.id))
  assert.ok(target)
  const issues=[],seen=[],missing='mcarcher_missing:cladding'
  const raw=roots.map(o=>o===target?{...o,wall:missing}:o)
  const result=await stage(raw,issues,{onProgress:(_,i)=>seen.push(i)})
  assert.equal(seen.at(-1),index)
  const failures=errors(issues)
  assert.ok(failures.some(q=>q.code==='MATERIAL'&&q.message.startsWith('第 '+(index+1)+' 批')&&q.message.includes(missing)),JSON.stringify(failures))
  assert.deepEqual(result,{items:[],ids:{},batches:[]})
  check()
 }
})

test('C6 · 原场地勘测后、批次之间、全部建筑完成及最终联合复核时均可取消',async()=>{
 const {ctx,c}=await district()
 const {stage,roots,batches,check}=await construction()
 await cancelWhen(options=>planDistrict(ctx,c.spec,options),'复核原场地与保留范围',1)
 check()
 for(const at of [1,batches.length-1,batches.length]){
  await cancelWhen(options=>stage(roots,[],options),'分批复核',at)
  check()
 }
 await cancelWhen(options=>replanDistrict(ctx,c,{uses:['residential'],counts:{residential:7}},options),'核对联合方案',1)
 check()
})

test('C6 · 道路和建筑全批通过后，终审报错仍不可确认任何对象',async()=>{
 const {ctx,c,unchanged}=await district()
 let complete=false
 const failure='注入通行复核中断'
 const draft=await replanDistrict(ctx,c,{uses:['residential'],counts:{residential:7}},{
  onProgress(stage,done,total){
   if(stage==='分批复核'&&done===total)complete=true
   if(stage==='核对货运、过街与滨河步道')throw Error(failure)
  }
 })
 assert.ok(complete)
 assert.ok(draft.items.some(o=>o.kind==='building'))
 assert.ok(errors(draft.issues).some(q=>q.stage==='finish'&&q.message===failure))
 assert.equal(draft.ready,false)
 assert.throws(()=>districtProject(ctx.project,draft),/未通过复核/)
 unchanged()
})

test('C6 · 独立拒绝地貌分块遗漏或重复，即使试算摘要与传入内容一致也不能提交',async()=>{
 const {ctx,c,unchanged}=await district()
 const tiles=c.batches.filter(b=>b.tiles)
 assert.ok(tiles.length>2)
 for(const [index,offset] of [[1,1],[tiles.length-1,-1]]){
  const batches=c.batches.map(b=>b===tiles[index]?{...b,tiles:{...b.tiles,start:b.tiles.start+offset}}:b)
  const bad={...c,batches}
  assert.throws(()=>districtProject(ctx.project,bad),/规划内容已变化/)
  bad.reviewKey=reviewKey(ctx.project,bad)
  assert.throws(()=>districtProject(ctx.project,bad),/批次与复核结果不一致/)
  unchanged()
 }
})

function materialChanges(before,after,area,from,to){
 const blocks=p=>{
  const positions=new Map()
  design(p.objects,(x,y,z,value)=>positions.set([x,y,z].join(),value),area)
  return positions
 }
 const old=blocks(before)
 let changes=0
 for(const [position,state] of blocks(after))if(state===to&&old.get(position)===from)changes++
 return changes
}

test('C6 · 关联工程确认、保存重开、手改分级路面和单栋外墙，再存档后两处改动都可施工',async t=>{
 const {ctx,c,context,unchanged}=await district()
 const tmp=await temporary()
 t.after(()=>tmp.cleanup())
 async function archive(p,name){
  const path=join(tmp.dir,name+'.mcs')
  await writeFile(path,gzipSync(save(p)))
  return parseProject(gunzipSync(await readFile(path)).toString('utf8'))
 }
 const committed=await confirm(ctx,c)
 const opened=await archive(committed,'city')
 const record=opened.cityPlans[0]
 const spec={...record.spec,revisit:record.links[0].id}
 const manual=p=>revisit(context(undefined,p),spec).protectedItems.map(o=>o.id).sort()
 assert.deepEqual(manual(opened),[])
 const road=opened.objects.find(o=>o.kind==='road'&&o.network&&o.network.spans.some(s=>s.kind==='bridge'))
 const building=opened.objects.find(o=>o.kind==='building'&&o.style==='warehouse'&&!o.locked)
 assert.ok(road&&building)
 const edits=[[road,'material','minecraft:cyan_concrete'],[building,'wall','minecraft:polished_andesite']]
 let edited=opened
 for(const [o,key,value] of edits){
  assert.notEqual(o[key],value)
  edited={...edited,objects:updateGroup(edited,{...o,[key]:value})}
 }
 const saved=await archive(edited,'edited')
 assert.deepEqual(manual(saved),[road.id,building.id].sort())
 assert.deepEqual(saved.cityPlans,opened.cityPlans)
 assert.deepEqual(saved.world,opened.world)
 assert.deepEqual(saved.patches,opened.patches)
 assert.deepEqual(saved.objects.map(o=>o.id),opened.objects.map(o=>o.id))
 for(const [o,key,value] of edits){
  const item=saved.objects.find(i=>i.id===o.id)
  assert.deepEqual(item,{...o,[key]:value})
  const changes=materialChanges(opened,saved,bounds(o),o[key],value)
  assert.ok(changes>0)
  t.diagnostic(item.name+' · '+changes+' 格从 '+o[key]+' 改为 '+value)
 }
 unchanged()
})
