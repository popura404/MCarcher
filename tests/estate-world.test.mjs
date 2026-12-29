import test from 'node:test'
import assert from 'node:assert/strict'
import {writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {gzipSync} from 'node:zlib'
import {openWorld,blockAt} from '../world/index.cjs'
import {temporary} from '../world/test/fixtures.cjs'
import {verifyUrbanWorld} from '../tools/urban-example.mjs'
import {bundle} from './bundle.mjs'
import {estateSite} from './fixtures/estate.mjs'

const {planDistrict,replanDistrict,districtProject,compile,createSession,initialView,serialize}=bundle(`
 export {planDistrict,replanDistrict} from './src/urban/plan'
 export {districtProject} from './src/urban/stage'
 export {compile} from './src/compile-worker'
 export {createSession} from './mcp/session'
 export {initialView,serialize} from './src/model'
`)

test('T06 · 六栋共院移门后导出 Java 世界，核对逐格预览、负坐标跨区块台阶与既有人行道',async t=>{
 const {project,spec,road,ctx}=estateSite()
 road.sidewalkMaterial='minecraft:polished_andesite'
 const first=await planDistrict(ctx,spec)
 assert.ok(first.ready,JSON.stringify(first.issues))
 const preview=await replanDistrict(ctx,first,{estate:{gateOffset:56}})
 assert.ok(preview.ready,JSON.stringify(preview.issues))
 assert.equal(preview.access.passed,6)
 const accepted=districtProject(project,preview)
 const patch=await compile({op:'patch',items:accepted.objects,old:[],zones:[],flat:64})
 assert.deepEqual(patch.problems,[])
 const tmp=await temporary()
 t.after(()=>tmp.cleanup())
 await writeFile(join(tmp.dir,'estate.mcs'),gzipSync(serialize(accepted,initialView())),{flag:'wx'})
 const session=await createSession({root:tmp.dir,project:'estate.mcs',enabled:[]})
 try{
  const signal=new AbortController().signal
  const {revision}=await session.call('studio_status',{},signal)
  const result=await session.call('export_design',{revision,format:'world',path:'estate',spawn:{x:8,z:38}},signal)
  assert.ok(result.valid,JSON.stringify(result.issues))
  assert.equal(result.count,patch.count)
 }finally{await session.close()}

 const folder=join(tmp.dir,'estate')
 const checked=await verifyUrbanWorld(accepted,folder)
 assert.equal(checked.cells,patch.count)
 t.diagnostic('Java 1.20.1 · '+checked.chunks+' 个区块，逐格核对 '+checked.cells+' 格')
 const world=await openWorld(folder)
 try{
  const read=async(x,y,z)=>blockAt(await world.getChunk(x>>4,z>>4,true),x,y,z)
  // Geometry assertions are independent of the preview renderer. The
  // centre pair of three-wide flights straddles negative/positive chunks.
  let crosses=false
  for(const b of preview.items.filter(o=>o.kind==='building')){
   const x=b.x+8,z=b.z+16
   crosses||=x-1<0&&x+1>=0
   const lower=await read(x,67,z)
   assert.match(lower,/^minecraft:oak_door\[.*half=lower/)
   assert.equal(await read(x,68,z),lower.replace('half=lower','half=upper'))
   assert.equal(await read(x,66,z),'minecraft:smooth_stone')
   for(let d=1;d<=2;d++){
    assert.equal(await read(x,66,z+d),'minecraft:smooth_stone')
    for(let i=-1;i<=1;i++)assert.equal(await read(x+i,67-d,z+2+d),
     'minecraft:stone_brick_stairs[facing=north,half=bottom,shape=straight,waterlogged=false]')
   }
   assert.equal(await read(x,64,z+5),'minecraft:smooth_stone')
  }
  assert.ok(crosses)
  for(let y=65;y<=67;y++){
   for(let x=5;x<=11;x++)assert.equal(await read(x,y,35),'minecraft:air')
   for(let x=-3;x<=3;x++)assert.match(await read(x,y,35),/^minecraft:(stone_)?bricks$/)
  }
  for(let x=7;x<=9;x++){
   assert.equal(await read(x,64,39),'minecraft:smooth_stone')
   assert.equal(await read(x,64,40),road.sidewalkMaterial)
  }
 }finally{await world.close()}
})
