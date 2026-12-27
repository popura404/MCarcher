import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import * as fs from 'node:fs/promises'
import {deflateSync,crc32} from 'node:zlib'
import {bundle} from './bundle.mjs'
import {archive,temporary} from '../world/test/fixtures.cjs'
import {openWorld,blockAt} from '../world/index.cjs'
import {createFlatWorld} from '../world/new-world.cjs'

const {exportDesign,importAsset,fresh,terrainHeight,initialView,serialize,parseProject}=bundle(
 "export * from './mcp/assets.ts'; export * from './src/model.ts'")
async function session(t){
 const tmp=await temporary()
 t.after(()=>tmp.cleanup())
 const resolve=async rel=>path.join(tmp.dir,rel)
 return {dir:tmp.dir,project:fresh('地形'),input:resolve,output:resolve,signal:new AbortController().signal}
}
function png(){
 const size=n=>{const b=Buffer.alloc(4);b.writeUInt32BE(n);return b}
 const chunk=(s,data=Buffer.alloc(0))=>{
  const payload=Buffer.concat([Buffer.from(s),data])
  return Buffer.concat([size(data.length),payload,size(crc32(payload))])
 }
 return Buffer.concat([
  Buffer.from([137,80,78,71,13,10,26,10]),
  chunk('IHDR',Buffer.concat([size(2),size(1),Buffer.from([16,0,0,0,0])])),
  chunk('IDAT',deflateSync(Buffer.from([0,0,0,255,255]))),chunk('IEND')
 ])
}
async function terrain(ctx,opts={}){
 await fs.writeFile(await ctx.input('terrain.png'),png())
 const data=await importAsset(ctx,{kind:'heightmap',path:'terrain.png',x:-1,z:-1,min:64,max:65,material:'minecraft:stone',...opts})
 assert.equal(ctx.project.objects.length,0)
 ctx.project=data.project
 return ctx.project.objects[0]
}

test('asset pipeline imports 16-bit heights and reuses a bounded schematic with no viewer',async t=>{
 const ctx=await session(t)
 const obj=await terrain(ctx,{flipX:true,sampling:'nearest',width:4})
 assert.equal(terrainHeight(obj,-1,-1),65)
 assert.equal(terrainHeight(obj,2,-1),64)
 const args={format:'schem',id:obj.id,path:'hill.schem'}
 const trial=await exportDesign(ctx,{...args,dryRun:true})
 assert.deepEqual((await fs.readdir(ctx.dir)),['terrain.png'])
 assert.ok(trial.result.bytes>0)
 const out=await exportDesign(ctx,args)
 assert.deepEqual(out.result.bounds,{minX:-1,minY:64,minZ:-1,maxX:2,maxY:65,maxZ:-1})
 await assert.rejects(exportDesign(ctx,args),{code:'EEXIST'})
 const {project,result}=await importAsset(ctx,{kind:'template',path:'hill.schem'})
 assert.equal(ctx.project.library.length,0)
 assert.equal(result.index,0)
 assert.equal(project.library[0].width,4)
 assert.equal(project.library[0].height,2)
 assert.equal(project.library[0].blocks.length,16)
 assert.equal(parseProject(serialize(project,initialView())).library[0].name,'terrain')
 await assert.rejects(exportDesign(ctx,{format:'schem',area:{minX:1,maxX:0,minZ:0,maxZ:1,minY:64,maxY:64},dryRun:true}))
 await assert.rejects(importAsset(ctx,{kind:'heightmap',path:'terrain.png',x:29_999_983,width:2}))
})

test('an explicit flat area exports its ground, but an isolated object leaves untouched cells empty',async t=>{
 const ctx=await session(t)
 const obj=await terrain(ctx)
 const area={minX:-2,maxX:-1,minZ:-1,maxZ:-1,minY:63,maxY:64}
 for(const selected of [false,true]){
  const file=selected?'object.schem':'area.schem'
  await exportDesign(ctx,{format:'schem',path:file,area,...(selected?{id:obj.id}:{})})
  const {project}=await importAsset(ctx,{kind:'template',path:file})
  const t=project.library[0]
  const at=i=>t.palette[t.blocks[2*i+1]]
  assert.equal(at(0),selected?'minecraft:air':'minecraft:dirt')
  assert.equal(at(2),selected?'minecraft:air':'minecraft:grass_block[snowy=false]')
  assert.equal(at(3),'minecraft:stone')
 }
})

test('MCP area schematics expand defaults from the imported Forge catalog and respect flat height bounds',async t=>{
 const ctx=await session(t)
 const id='custom:asphalt',state=id+'[wet=false]'
 const blocks=[{id,properties:{wet:['true','false']},defaultState:state,blockEntity:false}]
 await fs.writeFile(await ctx.input('catalog.json'),JSON.stringify({format:'mc-map-catalog-1',dataVersion:3465,blocks}))
 ctx.project=(await importAsset(ctx,{kind:'catalog',path:'catalog.json'})).project
 const obj=await terrain(ctx,{material:id})
 const area={minX:-1,maxX:-1,minZ:-1,maxZ:-1,minY:64,maxY:64}
 for(const selected of [false,true]){
  const file=selected?'single.schem':'region.schem'
  await exportDesign(ctx,{format:'schem',path:file,area,...(selected?{id:obj.id}:{})})
  const {project}=await importAsset(ctx,{kind:'template',path:file})
  assert.deepEqual(project.library[0].palette,[selected?id:state])
 }
 await assert.rejects(exportDesign(ctx,{format:'schem',area:{...area,minY:-65},dryRun:true}),/维度高度/)
})

test('local mod archives add labels only; registered state definitions come from a Forge catalog',async t=>{
 const ctx=await session(t)
 await fs.writeFile(await ctx.input('road.jar'),archive([
  ['assets/road/blockstates/asphalt.json',{variants:{'':{}}}],
  ['assets/road/lang/zh_cn.json',{'block.road.asphalt':'沥青'}]
 ]))
 await fs.writeFile(await ctx.input('detail.jar'),archive([['assets/detail/blockstates/wall.json',{}]]))
 const scan=await importAsset(ctx,{kind:'mods',path:'road.jar',paths:['detail.jar']})
 assert.equal(scan.result.scanned,2)
 assert.equal(scan.project.catalog.names['road:asphalt'],'沥青')
 assert.equal(scan.project.catalog.blocks.length,0)
 assert.equal(scan.project.catalog.sources,undefined)
 ctx.project=scan.project
 await assert.rejects(terrain(ctx,{material:'road:asphalt'}),/目录注册/)
 const blocks=['minecraft:dirt','road:asphalt','detail:wall'].map(id=>({id,properties:{},defaultState:id,blockEntity:id==='detail:wall'}))
 await fs.writeFile(await ctx.input('registry.json'),JSON.stringify({format:'mc-map-catalog-1',dataVersion:3465,blocks}))
 const catalog=await importAsset(ctx,{kind:'catalog',path:'registry.json'})
 assert.equal(scan.project.catalog.blocks.length,0)
 assert.equal(catalog.project.catalog.names['road:asphalt'],'沥青')
 ctx.project=catalog.project
 await assert.rejects(terrain(ctx,{material:'detail:wall'}),/方块实体/)
 await terrain(ctx,{material:'road:asphalt'})
 const report=await exportDesign(ctx,{format:'world',dryRun:true})
 assert.deepEqual(report.result.mods,['road'])
})

test('world dry-run and exclusive write use identical generation, with linked incremental history and readback',async t=>{
 const ctx=await session(t)
 const source=await terrain(ctx)
 const args={format:'world',path:'Town'}
 const trial=await exportDesign(ctx,{...args,dryRun:true})
 assert.equal(trial.result.count,3)
 assert.deepEqual(await fs.readdir(ctx.dir),['terrain.png'])
 const out=await exportDesign(ctx,args)
 assert.equal(out.result.path,'Town')
 assert.equal(out.result.chunks,trial.result.chunks)
 assert.deepEqual(out.result.spawn,trial.result.spawn)
 const folder=await ctx.input('Town')
 const saved=await fs.readFile(path.join(folder,'level.dat'))
 await assert.rejects(exportDesign(ctx,args),{code:'EEXIST'})
 const world=await openWorld(folder)
 try{
  const c=await world.getChunk(0,-1,true)
  assert.equal(blockAt(c,0,65,-1),'minecraft:stone')
  const design={...source,material:'minecraft:gold_block'}
  ctx.world=world
  ctx.project={...ctx.project,objects:[design],world:{name:world.info.name,dimension:'minecraft:overworld',path:'Town',dataVersion:3465}}
  const wrong={...ctx,project:{...ctx.project,world:{...ctx.project.world,name:'A different save'}}}
  await assert.rejects(exportDesign(wrong,{format:'patch',dryRun:true}),/存档名称/)
  await assert.rejects(exportDesign(ctx,args),/仅平地/)
  const area={minX:0,minY:64,minZ:-1,maxX:0,maxY:65,maxZ:-1}
  const patch={format:'patch',path:'street.json',area}
  const preview=await exportDesign(ctx,{...patch,dryRun:true})
  assert.equal(preview.result.count,1)
  assert.equal(preview.project,undefined)
  const exported=await exportDesign(ctx,patch)
  assert.equal(ctx.project.patches.length,0)
  assert.equal(exported.project.patches[0].status,'pending')
  const data=JSON.parse(await fs.readFile(await ctx.input('street.json'),'utf8'))
  assert.equal(data.palette[data.changes[0][3]],'minecraft:gold_block')
  assert.equal(data.palette[data.changes[0][4]],'minecraft:stone')
  ctx.project=parseProject(serialize(exported.project,initialView()))
  const check=await exportDesign(ctx,{format:'verify'})
  assert.equal(check.result.waiting,1)
  assert.equal(check.project.patches[0].status,'pending')
  assert.deepEqual(await fs.readFile(path.join(folder,'level.dat')),saved)
  assert.equal(blockAt(await world.getChunk(0,-1,true),0,65,-1),'minecraft:stone')
  await assert.rejects(exportDesign(ctx,patch),{code:'EEXIST'})
 }finally{await world.close()}
})

test('exclusive world output denies parent traversal, existing saves and cancellation',async t=>{
 const ctx=await session(t)
 const options={parent:ctx.dir,name:'A',ground:64,patch:{format:'mc-map-patch-1',dataVersion:3465,
  dimension:'minecraft:overworld',palette:['minecraft:stone'],changes:[[1,64,1,0,-1]]}}
 for(const folder of ['','..','.','../world','..\\world','C:other','trailing.','trailing ']){
  await assert.rejects(createFlatWorld({...options,folder}),/目录名无效/)
 }
 await assert.rejects(createFlatWorld({...options,folder:'test',signal:AbortSignal.abort()}),{name:'AbortError'})
 assert.deepEqual(await fs.readdir(ctx.dir),[])
 await fs.writeFile(path.join(ctx.dir,'level.dat'),'no touching')
 await assert.rejects(createFlatWorld({...options,folder:'test'}),/已有世界/)
 assert.deepEqual(await fs.readdir(ctx.dir),['level.dat'])
})
