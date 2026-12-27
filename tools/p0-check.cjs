'use strict'
// 从仓库根目录执行，只向本次创建的临时工作区写入。
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const {spawn} = require('node:child_process')
const {createInterface} = require('node:readline')
const {once} = require('node:events')
const phase = process.argv[2] || 'fixed'
assert.ok(['baseline','links','district','fixed'].includes(phase))
const links = phase === 'links' || phase === 'fixed'
const district = phase === 'district' || phase === 'fixed'
const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'mcarcher-p0-'))
const child = spawn(process.execPath, ['mcp/stdio.cjs','--workspace',root,
  '--skills','china-millennium'], {stdio:['pipe','pipe','inherit']})
const exit = once(child,'exit')
const lines = createInterface({input:child.stdout})[Symbol.asyncIterator]()
const deadline = setTimeout(()=>child.kill(),90000)
let seq = 0, revision
async function rpc(method,params) {
  const id = ++seq
  child.stdin.write(JSON.stringify({jsonrpc:'2.0',id,method,params})+'\n')
  const next = await lines.next()
  assert.ok(!next.done,'服务提前退出或超时')
  const r = JSON.parse(next.value)
  assert.equal(r.id,id)
  if(r.error) throw Error(r.error.message)
  return r.result
}
async function call(name,args={}) {
  const r = await rpc('tools/call',{name,arguments:args})
  if(r.isError) throw Error(name+' '+r.content[0].text)
  revision = r.structuredContent.revision
  return r.structuredContent
}
const write = (name,args)=>call(name,{...args,revision})
const apply = operations=>write('apply_design',{operations})
const read = async points=>(await call('read_blocks',{points,layer:'combined'})).blocks
async function testBuilding() {
  await write('apply_design',{template:'china-millennium',origin:{x:0,y:64,z:0}})
  const list = async ()=>(await call('list_objects')).entries
  const objects = await list()
  const {id} = objects.find(o=>o.kind==='building')
  const children = objects.filter(o=>o.kind==='prefab').map(o=>o.id)
  assert.equal(children.length,2)
  const points = []
  for(let y=64;y<=96;y++) for(let z=-12;z<=3;z++)
    for(let x=-12;x<=13;x++) points.push([x,y,z])
  async function sample() {
    const out = []
    for(let i=0;i<points.length;i+=512) out.push(...await read(points.slice(i,i+512)))
    return out.filter(b=>children.includes(b.objectId) && b.state!=='minecraft:air')
      .map(b=>[b.x,b.y,b.z,b.state,b.objectId])
  }
  const before = await sample()
  assert.equal(before.length,705)
  const resize = floors=>apply([{type:'edit',id,set:{floors}}])
  await resize(3)
  await write('save_project',{path:'three.mcs'})
  await write('open_project',{mode:'open',path:'three.mcs'})
  const after = await sample()
  const high = after.filter(p=>p[1]>81).length
  assert.equal((await list()).find(o=>o.id===id).bounds.maxY,81)
  assert.equal(high,links?0:323)
  if(links) {
    assert.ok(after.length>0 && after.every(p=>p[1]<=79))
    const cells = await read([[-6,79,1],[13,79,-8],[-6,91,2],[10,85,1]])
    for(const c of cells.slice(0,2)) {
      assert.ok(children.includes(c.objectId))
      assert.match(c.state,/^minecraft:smooth_stone_slab\[.*type=bottom/)
    }
    for(const c of cells.slice(2)) assert.equal(c.state,'minecraft:air')
  } else assert.deepEqual(after,before)
  await resize(6)
  assert.deepEqual(await sample(),before)
  console.log('楼层往返',{before:before.length,after:after.length,high})
}
async function testStreet() {
  await write('open_project',{mode:'new',ground:64,discard:true})
  await apply([
    {type:'road.add',name:'主路',points:[[-50,64,32],[50,64,32]],
      width:7,sidewalk:2,lamps:false},
    {type:'building.add',name:'临街住宅',style:'residential',
      x:0,y:64,z:0,width:21,depth:21,floors:5,rotation:0}
  ])
  const {id} = (await call('list_objects',{kind:'building'})).entries[0]
  const single = ()=>call('inspect_building',{id})
  assert.deepEqual((await single()).entry,{x:10,y:65,z:20})
  async function audit(expected,planId) {
    const rev = revision
    const r = await call('inspect_district',{revision,ids:[id],radius:16,planId})
    assert.equal(revision,rev)
    const item = r.buildings.find(b=>b.id===id)
    assert.equal(item.status,expected)
    if(expected==='fail') assert.ok(r.issues.some(i=>i.code==='ENTRY_BLOCKED' &&
      i.at.x===10 && i.at.y===65 && i.at.z===21))
    else assert.equal(item.distance,6)
  }
  if(district) await audit('pass')
  const p = await write('validate_design',{operations:[
    {type:'structure.add',name:'外墙',x:0,y:65,z:21,
      boxes:[[0,0,0,20,2,0,'minecraft:bricks']]}
  ]})
  assert.equal(p.valid,true)
  assert.ok(p.planId)
  if(district) { await audit('fail',p.planId); await audit('pass') }
  await write('apply_design',{planId:p.planId})
  assert.equal((await single()).issueCount,0)
  const front = [[10,65,21],[10,66,21]]
  assert.ok((await read(front)).every(b=>b.state==='minecraft:bricks'))
  if(district) await audit('fail')
  await write('export_design',{format:'world',path:'street',name:'P0'})
  await write('manage_design',{action:'undo'})
  assert.ok((await read(front)).every(b=>b.state==='minecraft:air'))
  if(district) await audit('pass')
  await write('manage_design',{action:'redo'})
  if(district) await audit('fail')
  await write('open_project',{mode:'world',path:'street',discard:true})
  const disk = await call('read_blocks',{points:front,layer:'world'})
  assert.ok(disk.blocks.every(b=>b.state==='minecraft:bricks'))
  console.log('外墙、撤销与存档回读通过',{district})
}
async function run() {
  await rpc('initialize',{protocolVersion:'2025-11-25',capabilities:{},
    clientInfo:{name:'mcarcher-p0-review',version:'1'}})
  child.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n')
  await call('studio_status')
  await testBuilding()
  await testStreet()
}
run().catch(e=>{console.error(e);process.exitCode=1}).finally(async()=>{
  child.stdin.end()
  const [code] = await exit
  clearTimeout(deadline)
  if(code!==0) process.exitCode=1
  if(process.exitCode && process.argv.includes('--keep')) console.error('保留测试现场',root)
  else fs.rmSync(root,{recursive:true,force:true})
})
