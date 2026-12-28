import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdir,open,writeFile,readFile} from 'node:fs/promises'
import {join} from 'node:path'
import {openWorld,blockAt,biomeAt} from '../world/index.cjs'
import {centralDir,readRaw} from '../world/jar.cjs'
import {temporary} from '../world/test/fixtures.cjs'
import {exportExampleWorld} from '../tools/example-world.mjs'
import {bundle} from './bundle.mjs'
import {oldRiver,rollingSite,meanderSite,waterColumns,connectedColumns} from './fixtures/nature.mjs'

const {design,bounds,initialView,parseProject,serialize,terrainHeight}=bundle(`
 export {design,bounds,initialView,parseProject,serialize,terrainHeight} from './src/model'
`)

test('T7 · v0.6 原河岸逐列核对 9,408 列和 32,256 个水源，逆序分块与整图相同',async()=>{
 const {project}=await oldRiver(),river=project.objects.find(o=>o.kind==='terrain')
 const b=bounds(river),expected=waterColumns(emit=>design([river],emit))
 assert.equal(expected.water.size,9408)
 assert.equal(expected.sources,32256)
 assert.deepEqual(connectedColumns(expected.water,63),[9408])
 const clipped=waterColumns(emit=>{
  for(let cx=b.maxX>>4;cx>=b.minX>>4;cx--)for(let cz=b.maxZ>>4;cz>=b.minZ>>4;cz--){
   design([river],emit,{...b,minX:cx*16,maxX:cx*16+15,minZ:cz*16,maxZ:cz*16+15})
  }
 })
 assert.deepEqual(clipped,expected)
 for(let x=b.minX;x<=b.maxX;x++)for(let z=b.minZ;z<=b.maxZ;z++){
  const top=terrainHeight(river,x,z)
  const levels=expected.water.get(x+','+z)??new Set()
  assert.equal(levels.size,Math.max(63-top,0))
  for(let y=top+1;y<=63;y++)assert.ok(levels.has(y))
 }
})

test('T6 · 跨零点 256 × 256 起伏地形含四区块交界尖峰、保护区和锁定建筑',()=>{
 const {project,area,yAt,spike,keep,building}=rollingSite()
 const p=parseProject(serialize(project,initialView()))
 const t=p.objects.find(o=>o.kind==='terrain')
 assert.equal(t.heights.length,65536)
 assert.deepEqual(p.zones,[keep])
 assert.equal(p.objects.find(o=>o.id===building.id).locked,true)
 assert.equal(terrainHeight(t,spike.x,spike.z),80)
 for(let z=area.minZ;z<=area.maxZ;z++)for(let x=area.minX;x<=area.maxX;x++)
  assert.equal(terrainHeight(t,x,z),yAt(x,z))
})

test('T7 · 旧高度图中的封闭洼地低于新河水面，初始没有任何水源',()=>{
 const {project,hollow,level}=meanderSite()
 const dry=waterColumns(emit=>design(project.objects,emit))
 assert.equal(dry.sources,0)
 for(let z=hollow.minZ;z<=hollow.maxZ;z++)for(let x=hollow.minX;x<=hollow.maxX;x++)
  assert.ok(terrainHeight(project.objects[0],x,z)<level)
})

test('T1 / T7 · 在独立副本中逐格比对旧河岸 84 区块，含底图、空气与原有平原群系',async t=>{
 const tmp=await temporary()
 t.after(()=>tmp.cleanup())
 await mkdir(join(tmp.dir,'region'))
 const file=join(tmp.dir,'river.zip')
 await exportExampleWorld('v0.6-river',file)
 const zip=await open(file)
 const files=new Map()
 try{
  const {selected,at}=await centralDir(zip,(await zip.stat()).size,name=>
   /^MCarcher-River\/(?:level\.dat|region\/r\.(?:-1|0)\.-1\.mca)$/.test(name))
  assert.equal(selected.length,3)
  for(const entry of selected){
   assert.ok(entry.len<16*1024*1024)
   const path=join(tmp.dir,entry.name.slice('MCarcher-River/'.length))
   const data=await readRaw(zip,entry,at)
   await writeFile(path,data,{flag:'wx'})
   files.set(path,data)
  }
 }finally{await zip.close()}
 const world=await openWorld(tmp.dir)
 let wet=0,sources=0,cells=0
 try{
  for(let cx=-14;cx<14;cx++)for(let cz=-9;cz<-6;cz++){
   const chunk=await world.getChunk(cx,cz,true)
   assert.ok(chunk&&!chunk.partial)
   for(let x=cx*16;x<(cx+1)*16;x++)for(let z=cz*16;z<(cz+1)*16;z++){
    const center=-121+Math.round(5*Math.sin(x/31)+Math.sin(x/11))
    const floor=59+Math.max(0,Math.min(5,Math.abs(z-center)-7))
    for(let y=59;y<=64;y++){
     const state=blockAt(chunk,x,y,z)
     const expected=y===floor?'minecraft:moss_block':y<floor?(y<61?'minecraft:stone':'minecraft:dirt'):
      y===64?'minecraft:air':'minecraft:water[level=0]'
     assert.equal(state,expected,'原河岸方块 '+[x,y,z])
     assert.equal(biomeAt(chunk,x,y,z),'minecraft:plains','原河岸群系 '+[x,y,z])
     if(state==='minecraft:water[level=0]'){
      sources++
      if(y===63)wet++
     }
     cells++
    }
   }
  }
 }finally{await world.close()}
 assert.deepEqual({cells,wet,sources},{cells:129024,wet:9408,sources:32256})
 for(const [path,data] of files)assert.ok((await readFile(path)).equals(data),path+' 读取前后字节不同')
})
