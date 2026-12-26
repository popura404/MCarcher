// .\gradlew.bat --offline -PmcpQa verifyMcpPatch
// Exercise the built MCP session against an isolated, generated source world.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import {canonicalState} from '../../engine/index.ts'
import storage from '../../world/index.cjs'
import runtime from '../../dist/session.cjs'

const root=new URL('../build/verification/mcp/',import.meta.url)
const at=relative=>new URL(relative,root)
async function prepare(){
  const dir=await fs.realpath(root)
  const work=await fs.mkdtemp(path.join(dir,'source-'))
  const session=await runtime.createSession({root:work,enabled:[]})
  const signal=new AbortController().signal
  let revision
  async function call(name,args={}){
    const result=await session.call(name,{...args,revision},signal)
    revision=result.revision
    return result
  }
  const build=async boxes=>{
    const result=await call('apply_design',{operations:[
      {type:'structure.add',name:'MCP fixture',x:-24,y:-61,z:-14,boxes}
    ]})
    assert.equal(result.applied,true,JSON.stringify(result))
  }
  try{
    await call('studio_status')
    await call('open_project',{mode:'new',ground:-61})
    await build([[0,0,0,47,0,14,'minecraft:stone']])
    await call('export_design',{format:'world',path:'base'})
    await call('open_project',{mode:'world',path:'base',discard:true})
    // 48 × 7 × 14 + 18 = 4,722 rows with both stone and air as expected states.
    await build([[0,0,0,47,6,13,'minecraft:bricks'],[0,0,14,17,0,14,'minecraft:glowstone']])
    const out=await call('export_design',{format:'patch',path:'build.json'})
    assert.equal(out.valid,true,JSON.stringify(out))
    assert.equal(out.count,4722)
    await fs.mkdir(at('config/mapstudio/'),{recursive:true})
    await fs.rename(path.join(work,'build.json'),at('config/mapstudio/build.json'))
  }finally{
    await session.close()
    if(path.dirname(work)===dir&&/^source-[a-z0-9]{6}$/i.test(path.basename(work))&&await fs.realpath(work)===work){
      await fs.rm(work,{recursive:true,maxRetries:3})
    }
  }
}
if(process.argv[2]==='prepare')await prepare()
const raw=await fs.readFile(at('config/mapstudio/build.json'))
const sha256=createHash('sha256').update(raw).digest('hex')
const patch=JSON.parse(raw)
assert.equal(patch.format,'mc-map-patch-1')
assert.equal(patch.dimension,'minecraft:overworld')
if('dataVersion' in patch)assert.equal(patch.dataVersion,3465)
assert.equal(patch.changes.length,4722)
const palette=patch.palette.map(s=>canonicalState(s))
const coords=new Set()
const base={}
for(const row of patch.changes){
  const [x,y,z,next,expected]=row
  assert.ok(row.length===5&&row.every(Number.isInteger)&&next>=0&&expected>=0)
  assert.ok(palette[next]&&palette[expected]&&palette[next]!==palette[expected])
  assert.ok(x>=-49&&x<=49&&y>=-62&&y<=-49&&z>=-35&&z<=6)
  const key=[x,y,z].join(',')
  assert.ok(!coords.has(key))
  coords.add(key)
  base[palette[expected]]=(base[palette[expected]]??0)+1
}

if(process.argv[2]==='prepare'){
  await fs.writeFile(at('input.sha256'),sha256)
  console.log('Validated original MCP patch',coords.size,sha256,base)
}else if(process.argv[2]==='verify'){
  assert.equal(await fs.readFile(at('input.sha256'),'utf8'),sha256)
  const log=await fs.readFile(at('logs/latest.log'),'utf8')
  assert.match(log,/检查 4722 格，待写入 4722，已经一致 0，冲突 0。/)
  const completion=log.match(/施工已写入 4722 格，原本一致 0 格。.*\/mapstudio undo ([a-f0-9-]+)/)
  assert.ok(completion,'no successful application recorded')
  const journal='world/mapstudio/history/'+completion[1]
  const checkpoint=await fs.readFile(at(journal+'.progress'))
  assert.equal(checkpoint.length%8,0)
  assert.equal(checkpoint.readInt32BE(checkpoint.length-8),4722)
  assert.equal(checkpoint.readInt32BE(checkpoint.length-4),~4722)
  const reverse=JSON.parse(await fs.readFile(at(journal+'.json'),'utf8'))
  const inverse=new Map(reverse.changes.map(([x,y,z,b,n])=>
    [[x,y,z].join(','),[reverse.palette[b],reverse.palette[n]]]))
  assert.equal(inverse.size,coords.size)
  const world=await storage.openWorld(fileURLToPath(at('world/')))
  const chunks=new Map()
  let checked=0
  try{
    for(const [x,y,z,next,expected] of patch.changes){
      const key=[x>>4,z>>4].join(','),pos=[x,y,z].join(',')
      if(!chunks.has(key))chunks.set(key,await world.getChunk(x>>4,z>>4,true))
      const chunk=chunks.get(key)
      assert.ok(chunk&&!chunk.partial,'unavailable chunk '+key)
      assert.equal(storage.blockAt(chunk,x,y,z),palette[next],'post-save mismatch '+pos)
      assert.deepEqual(inverse.get(pos),[palette[expected],palette[next]],'undo state mismatch '+pos)
      checked++
    }
  }finally{
    await world.close()
  }
  const report={sha256,dataVersion:patch.dataVersion,checked,chunks:chunks.size,originalStates:base,rollbackRows:inverse.size,journal:completion[1]}
  await fs.writeFile(at('report.json'),JSON.stringify(report,null,2)+'\n')
  console.log('Verified saved MCP patch and undo records:',report)
}else throw Error('Expected prepare or verify')
