import test from 'node:test'
import assert from 'node:assert/strict'
import {writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {gzipSync} from 'node:zlib'
import {openWorld,blockAt} from '../world/index.cjs'
import {temporary} from '../world/test/fixtures.cjs'
import {verifyUrbanWorld} from '../tools/urban-example.mjs'
import {bundle} from './bundle.mjs'
import {context,estateSite} from './fixtures/estate.mjs'

const {planDistrict,districtProject,createSession,initialView,serialize}=bundle(`
 export {planDistrict} from './src/urban/plan'
 export {districtProject} from './src/urban/stage'
 export {createSession} from './mcp/session'
 export {initialView,serialize} from './src/model'
`)

test('街道绿化与换铺后重开共院工程，导出并回读整段人行道、院门与树池',async t=>{
 const {project,spec,road,ctx}=estateSite()
 road.sidewalkProfile='estate'
 const first=await planDistrict(ctx,spec)
 assert.ok(first.ready,JSON.stringify(first.issues))
 const homes=districtProject(project,first)
 const area={...spec.area,minX:-80,maxX:80,minZ:-60,maxZ:85}
 const preview=await planDistrict(context(homes),{area,street:{roadId:'public-south',density:80,paving:'bricks'}})
 assert.ok(preview.ready,JSON.stringify(preview.issues))
 assert.equal(preview.access.passed,6)
 const {trees,shrubs,furniture}=preview.street
 assert.ok(trees>0&&furniture>0)
 const accepted=districtProject(homes,preview)
 assert.deepEqual(accepted.estates,homes.estates)
 assert.equal(accepted.streets[0].spec.roadId,road.id)
 assert.equal(accepted.streets[0].links.length,trees+shrubs+furniture)
 assert.deepEqual(accepted.objects.filter(o=>o.kind==='road'),[{...road,sidewalkMaterial:'minecraft:bricks'}])
 assert.equal(road.sidewalkMaterial,'minecraft:smooth_stone')

 const tmp=await temporary()
 t.after(()=>tmp.cleanup())
 await writeFile(join(tmp.dir,'street.mcs'),gzipSync(serialize(accepted,initialView())),{flag:'wx'})
 const session=await createSession({root:tmp.dir,project:'street.mcs',enabled:[]})
 let count
 try{
  const signal=new AbortController().signal
  const {revision}=await session.call('studio_status',{},signal)
  const inspect=args=>session.call('inspect_district',{revision,...args},signal)
  const width=await inspect({mode:'sidewalkWidth',roadId:road.id})
  assert.ok(width.complete&&width.passed)
  assert.equal(width.minimum,3)
  const exit=await inspect({mode:'estateExit',estateKey:spec.estate.key})
  assert.ok(exit.complete)
  assert.equal(exit.access.passed,6)
  assert.deepEqual(exit.targetFoot,{x:0,y:65,z:40})
  for(const b of exit.access.buildings){
   assert.equal(b.roadId,road.id)
   assert.equal(b.gateKey,'south-main')
   assert.deepEqual(b.target,exit.targetFoot)
  }
  const result=await session.call('export_design',{revision,format:'world',path:'street',spawn:{x:0,z:38}},signal)
  assert.ok(result.valid,JSON.stringify(result.issues))
  count=result.count
 }finally{await session.close()}

 const folder=join(tmp.dir,'street')
 const checked=await verifyUrbanWorld(accepted,folder)
 assert.equal(checked.cells,count)
 const world=await openWorld(folder)
 try{
  const chunks=new Map()
  for(let cz=-3;cz<=3;cz++)for(let cx=-3;cx<=2;cx++)
   chunks.set(cx+','+cz,await world.getChunk(cx,cz,true))
  const read=(x,y,z)=>blockAt(chunks.get((x>>4)+','+(z>>4)),x,y,z)
  // Check the full walking envelope, including air never written by
  // the renderer. Only the inner accent band varies with the station.
  for(let x=-45;x<=45;x++)for(const z of [40,41,42,50,51,52]){
   const curb=(x+45)%5===0?'minecraft:polished_diorite':'minecraft:polished_andesite'
   assert.equal(read(x,64,z),z===42||z===50?curb:'minecraft:bricks')
   for(let y=65;y<=66;y++)assert.equal(read(x,y,z),'minecraft:air')
  }
  for(let x=-3;x<=3;x++)for(let y=65;y<=67;y++)assert.equal(read(x,y,35),'minecraft:air')
  for(let x=-1;x<=1;x++)for(let z=34;z<=39;z++){
   assert.equal(read(x,64,z),'minecraft:smooth_stone')
   for(let y=65;y<=66;y++)assert.equal(read(x,y,z),'minecraft:air')
  }
  let yard=0,left=0,right=0
  for(let z=-36;z<=53;z++)for(let x=-48;x<=47;x++){
   if(read(x,64,z)!=='minecraft:rooted_dirt')continue
   // Full-size trees may use white calcite on their lowest two blocks.
   assert.match(read(x,67,z),/^minecraft:(oak|dark_oak|jungle)_wood/)
   if(z<35)yard++
   else if(z===39)left++
   else if(z===53)right++
   else assert.fail('树池侵入公共路面或院门')
  }
  assert.ok(yard&&left&&right)
  assert.equal(yard+left+right,trees)
  t.diagnostic('逐格核对 '+checked.cells+' 格，院内 '+yard+' 棵，沿街 '+(left+right)+' 棵')
 }finally{await world.close()}
})
