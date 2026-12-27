import test from 'node:test'
import assert from 'node:assert/strict'
import {readdir,readFile} from 'node:fs/promises'
import {join} from 'node:path'
import {openWorld} from '../world/index.cjs'
import {bundle} from './bundle.mjs'
import {urbanPatch} from './fixtures/urban-patch.mjs'

const {design,readBlock,stateResolver,within,MAX_OPS,MAX_CELLS,MAX_TRIAL_WRITES}=bundle(`
 export {design,readBlock} from './src/model'
 export {within} from './src/baseline'
 export {stateResolver} from './src/registry'
 export {MAX_OPS} from './src/planner'
 export {MAX_CELLS} from './src/structure'
 export {MAX_TRIAL_WRITES} from './src/agent-plan'
`)

const style={id:'industrial-90s',revision:1}
const styles={warehouse:style,residential:style,shop:style,road:style}
const counts={warehouse:18,residential:10,shop:4}
const zoning={warehouse:'west',residential:'east',shop:'main'}
const center=async(call,layer)=>(await call('read_blocks',{points:[[0,64,0]],layer})).blocks[0]

async function draft(site){
 const {call,large,area,connections,greenbelt,water}=site
 const status=await call('studio_status')
 assert.equal(status.world.dataVersion,3465)
 assert.equal(status.pendingPatches,0)
 assert.equal((await center(call,'world')).state,'minecraft:stone')
 const {revision}=await call('manage_design',{revision:status.revision,action:'protect',area:greenbelt,name:'沿河绿带'})
 const params=large?{counts,zoning,styles}:{counts:{shop:1},spacing:0}
 const plan=await call('plan_district',{revision,area,connections,seed:1997,...params})
 assert.ok(plan.ready&&plan.connected,JSON.stringify(plan.issues))
 assert.equal(plan.survey.water,water)
 assert.equal(plan.survey.unknown,0)
 assert.equal(plan.survey.protected,(greenbelt.maxX-greenbelt.minX+1)*(greenbelt.maxZ-greenbelt.minZ+1))
 assert.equal(plan.access.passed,plan.buildings.length)
 assert.equal((await call('studio_status')).objects,0)
 const done=await call('apply_district',{revision,districtId:plan.districtId,confirm:true})
 assert.equal(done.applied,true)
 assert.deepEqual(plan.batches.flatMap(b=>b.ids),done.objectIds)
 const state=await call('studio_status')
 assert.equal(state.pendingPatches,0)
 assert.equal(state.objects,done.added)
 const combined=await center(call,'combined')
 assert.ok(combined.state&&combined.state!=='minecraft:stone')
 assert.deepEqual(await readdir(site.root),['source'])
 await site.unchanged()
 const patch=args=>call('export_design',{revision:state.revision,format:'patch',area,...args})
 const preview=await patch({dryRun:true})
 assert.ok(preview.valid&&preview.dryRun,JSON.stringify(preview))
 assert.ok(preview.count>0&&preview.count<=500000&&preview.bytes<=64*1024*1024)
 assert.equal(preview.skipped,0)
 assert.equal(preview.revision,state.revision)
 assert.equal((await call('studio_status')).pendingPatches,0)
 assert.deepEqual(await readdir(site.root),['source'])
 await site.unchanged()
 return {plan,state,patch,preview}
}

// Rebuild the approved drawing without the patch compiler. Compare every
// final cell with a fresh Anvil reader, including no-op air writes. This
// catches omitted batches as well as spurious writes and wrong originals.
async function checkPacket({call,area,greenbelt,world},plan,data){
 assert.equal(data.format,'mc-map-patch-1')
 assert.equal(data.dimension,'minecraft:overworld')
 assert.equal(data.dataVersion,3465)
 const roads=[]
 for(const r of plan.roads){
  const o=await call('read_object',{id:r.objectId,limit:512})
  assert.equal(o.hasMore,false)
  roads.push({...o,points:o.points.map(([x,y,z])=>({x,y,z}))})
 }
 const groups=new Map(),resolve=stateResolver()
 const position=(x,y,z)=>y*256+(z&15)*16+(x&15)
 const key=(x,z)=>[x>>4,z>>4].join()
 design([...roads,...plan.buildings],(x,y,z,state)=>{
  assert.ok(within(area,x,y,z))
  assert.ok(z>greenbelt.maxZ)
  const k=key(x,z)
  if(!groups.has(k))groups.set(k,{cx:x>>4,cz:z>>4,wanted:new Map(),rows:new Map()})
  groups.get(k).wanted.set(position(x,y,z),resolve(state))
 })
 for(const row of data.changes){
  assert.ok(row.length===5&&row.every(Number.isSafeInteger))
  const [x,y,z,to,from]=row
  assert.ok(within(area,x,y,z)&&data.palette[to]&&data.palette[from])
  const group=groups.get(key(x,z)),p=position(x,y,z)
  assert.ok(group?.wanted.has(p)&&!group.rows.has(p))
  group.rows.set(p,row)
 }
 const source=await openWorld(world.path,data.dimension,{cacheMiB:0})
 let changes=0
 try{
  for(const {cx,cz,wanted,rows} of groups.values()){
   const chunk=await source.getChunk(cx,cz,true)
   assert.ok(chunk&&!chunk.partial)
   for(const [p,next] of wanted){
    const x=cx*16+(p&15),z=cz*16+((p>>4)&15),y=p>>8
    const original=readBlock(chunk,x,y,z)
    if(resolve(original)===next){assert.ok(!rows.has(p));continue}
    const row=rows.get(p)
    assert.ok(row,'施工包漏写 '+[x,y,z].join())
    assert.equal(data.palette[row[4]],original)
    assert.equal(data.palette[row[3]],next)
    changes++
   }
  }
 }finally{await source.close()}
 assert.equal(data.changes.length,changes)
 return {chunks:groups.size,cells:[...groups.values()].reduce((n,g)=>n+g.wanted.size,0)}
}

test('关联真实 Anvil 底图，MCP 跨批确认和预检后仅输出一份待审 Forge 施工包',async t=>{
 const site=await urbanPatch(t,true)
 const {call,root}=site
 const {plan,state,patch,preview}=await draft(site)
 assert.deepEqual(plan.placed,counts)
 assert.ok(state.objects>MAX_OPS&&plan.batches.length>1)
 for(const b of plan.batches)assert.ok(b.ids.length<=MAX_OPS&&b.estimated<=MAX_CELLS&&b.writes<=MAX_TRIAL_WRITES)
 await assert.rejects(call('export_design',{revision:state.revision,format:'world',path:'not-a-world'}),/关联工程/)
 const packet='review.json'
 const written=await patch({path:packet})
 assert.ok(written.valid&&!written.dryRun&&written.saveRequired,JSON.stringify(written))
 assert.notEqual(written.revision,state.revision)
 for(const k of ['count','bytes','chunks','air','replace','skipped','restored','deferred'])assert.equal(written[k],preview[k])
 const bytes=await readFile(join(root,packet))
 assert.equal(bytes.length,preview.bytes)
 const data=JSON.parse(bytes.toString('utf8'))
 assert.equal(data.changes.length,preview.count)
 const checked=await checkPacket(site,plan,data)
 assert.equal(checked.chunks,preview.chunks)
 const status=await call('studio_status')
 assert.equal(status.pendingPatches,1)
 assert.equal(status.objects,state.objects)
 const review=await call('export_design',{revision:written.revision,format:'verify',dryRun:true})
 assert.equal(review.waiting,preview.count)
 assert.deepEqual([review.applied,review.different,review.unavailable],[0,0,0])
 assert.equal((await center(call,'world')).state,'minecraft:stone')
 assert.equal((await call('studio_status')).pendingPatches,1)
 assert.deepEqual((await readdir(root)).sort(),[packet,'source'])
 await site.unchanged()
 t.diagnostic(state.objects+' 项 / '+plan.batches.length+' 批，'+preview.chunks+' 区块，'+checked.cells+' 设计格逐格核对，'+
  preview.count+' 处原值与目标匹配，待施工 '+review.waiting+'，文件 '+bytes.length+' 字节')
})

test('整片确认后预检，施工范围内原值改变一格会拒绝旧预检，不留历史和文件',async t=>{
 const site=await urbanPatch(t)
 const {state,patch}=await draft(site)
 await assert.rejects(patch({path:'source/inside.json'}),/Cannot write inside a Minecraft world/)
 await site.unchanged()
 const unchanged=await site.changeSource()
 const failed=await patch({path:'stale.json'})
 assert.equal(failed.valid,false)
 assert.equal(failed.previewStale,true)
 assert.equal(failed.conflicts,1)
 assert.deepEqual(failed.examples,[{x:0,y:64,z:0,kind:'changed',previous:'minecraft:stone',
  actual:'minecraft:diamond_block',next:(await center(site.call,'combined')).state}])
 const after=await site.call('studio_status')
 assert.deepEqual([after.revision,after.pendingPatches,after.undo],[state.revision,0,state.undo])
 assert.deepEqual((await readdir(site.root)).sort(),['altered','source'])
 await unchanged()
})

test('施工区块在预检后缺失，写包和再次预检都被拒绝，底图保持缺块原状',async t=>{
 const site=await urbanPatch(t)
 const {state,patch}=await draft(site)
 const unchanged=await site.omitChunk()
 for(const args of [{path:'partial.json'},{dryRun:true}])await assert.rejects(patch(args),/区块 0,0 未完整生成/)
 const after=await site.call('studio_status')
 assert.deepEqual([after.revision,after.pendingPatches,after.undo],[state.revision,0,state.undo])
 assert.deepEqual(await readdir(site.root),['source'])
 assert.equal((await center(site.call,'world')).state,null)
 await unchanged()
})
