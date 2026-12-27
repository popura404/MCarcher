import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile,readdir} from 'node:fs/promises'
import {join} from 'node:path'
import {gzipSync,gunzipSync} from 'node:zlib'
import {createHash} from 'node:crypto'
import {temporary,world,region,chunk,section} from '../world/test/fixtures.cjs'
import {openWorld,blockAt,biomeAt} from '../world/index.cjs'
import {readHeight} from '../world/height.cjs'
import {createFlatWorld} from '../world/new-world.cjs'
import {bundle} from './bundle.mjs'
import {planningContext} from './fixtures/planning.mjs'
import {makeValley,terrainPNG,valleyField,valleyArea,surfaceY,valleyState} from './fixtures/terrain-sources.mjs'

const {
 fresh,serialize,parseProject,initialView,design,readGrid,createGrid,inspectColumn,sectionAlong,compareTerrain,
 validateSource,previewNature,acceptNature,natureProject,compileWorld,compile,defaultRecipe,extractRecipe,copyRecipe,
 exportRecipe,parseRecipe,reviseRecipe,archiveDelta,archiveSnapshot
}=bundle(`
 export * from './src/model'
 export {readGrid} from './src/terrain/inspect'
 export {createGrid} from './src/terrain/grid'
 export * from './src/terrain/sources'
 export * from './src/terrain/plan'
 export * from './src/terrain/recipes'
 export * from './src/archive'
 export {compileWorld,compile} from './src/compile-worker'
`)

const ctx=project=>planningContext({project})
const reopen=project=>parseProject(gunzipSync(gzipSync(serialize(project,initialView()))).toString('utf8'))
const issue=candidate=>JSON.stringify(candidate.stats.problems)
const count=(area)=> (area.maxX-area.minX+1)*(area.maxZ-area.minZ+1)*(area.maxY-area.minY+1)
async function connect(path){
 const w=await openWorld(path),project=fresh()
 const {dimension,dataVersion,name}=w.info
 project.world={path,dimension,dataVersion,name}
 const source=planningContext({project,world:w.info,readChunks:(keys,detail)=>w.getChunks(keys,detail)})
 return {source,w}
}
async function digest(path){
 const files=(await readdir(path,{recursive:true,withFileTypes:true})).filter(f=>f.isFile())
 const result={}
 for(const f of files)result[join(f.parentPath,f.name)]=createHash('sha256').update(await readFile(join(f.parentPath,f.name))).digest('hex')
 return result
}
async function temp(t){
 const d=await temporary()
 t.after(()=>d.cleanup())
 return d.dir
}

test('T1 分层河谷的 3,072 列与 86,016 个状态和空气，脱离原存档、独立重开逐格一致',async t=>{
 const parent=await temp(t),result=await makeValley(parent),before=await digest(result.path)
 const {source,w}=await connect(result.path)
 let candidate,reference,project
 const area=valleyArea
 try{
  reference=await readGrid(source,area)
  for(let z=-24;z<24;z++)for(let x=-32;x<32;x++){
   const c=reference.column(x,z),expected=surfaceY(x,z)
   assert.equal(c.ground,expected,[x,z].join())
   assert.equal(c.water,expected<63?63:null,[x,z].join())
   assert.equal(c.depth,Math.max(0,63-expected))
   for(let y=52;y<=79;y++)assert.equal(reference.block(x,y,z),valleyState(x,y,z),[x,y,z].join())
  }
  assert.equal(reference.column(10,15).top,74)
  assert.equal(reference.column(10,15).vegetation,true)
  assert.match(reference.column(10,15).cover,/leaves/)
  assert.equal(reference.column(-10,15).artificial,true)
  assert.equal(reference.column(-10,15).top,72)
  assert.match(reference.column(-21,-17).cover,/snow/)
  assert.equal(reference.block(-22,57,16),'minecraft:cave_air')
  assert.equal(reference.block(21,72,-17),'minecraft:air')
  assert.equal(reference.block(21,73,-17),'minecraft:granite')
  assert.deepEqual([0,2,4].map(z=>reference.column(0,z).depth),[4,2,1])
  assert.equal(inspectColumn(reference,0,0).runs.find(s=>s.lo<=60&&s.hi>=60).biome,'minecraft:river')
  assert.equal(sectionAlong(reference,{x:-32,z:-24},{x:31,z:23}).length,64)
  const input={area,independent:true,spec:{kind:'snapshot',bounds:area,copyBiomes:true,lossless:true}}
  candidate=await previewNature(source,input)
  assert.ok(candidate.ready,issue(candidate))
  assert.equal(candidate.report.copied,count(area))
  assert.equal(candidate.report.columns,64*48)
  assert.equal(candidate.report.biomes,count(area)/64)
  assert.equal(source.project.objects.length,0)
  assert.equal(source.project.patches.length,0)
  project=await acceptNature(source,candidate)
  assert.equal(project.world,undefined)
  assert.equal(source.project.objects.length,0)
 }finally{await w.close()}
 assert.deepEqual(await digest(result.path),before)
 const saved=reopen(project)
 assert.equal(saved.format,'mc-map-studio-3')
 assert.equal(saved.objects.length,1)
 const copy=createGrid(saved,area)
 const check=compareTerrain(reference,copy,area,undefined,true)
 assert.equal(check.changed,0,JSON.stringify(check.first))
 assert.equal(check.unknown,0)
 assert.equal(check.cells,count(area))
 assert.equal(check.elevation+check.material,0)
 let n=0
 design(saved.objects,(x,y,z,s)=>{n++;assert.equal(s,valleyState(x,y,z),[x,y,z].join())})
 assert.equal(n,count(area))
 for(let x=-32;x<=31;x+=4)for(let z=-24;z<=23;z+=4)for(let y=52;y<=79;y+=4)
  assert.equal(copy.biome(x,y,z),reference.biome(x,y,z))
})

test('T1 提取地表及指定深度、按整数偏移、过滤植被与人工物，列出损失；缺块或方块实体禁止无损复制',async t=>{
 const parent=await temp(t),{path}=await makeValley(parent)
 const {source,w}=await connect(path)
 const offset={x:80,y:8,z:-32},bounds=valleyArea,area={minX:48,maxX:111,minY:60,maxY:87,minZ:-56,maxZ:-9}
 try{
  const spec={kind:'surface',bounds,offset,depth:4,keepWater:false,keepVegetation:false,excludeArtificial:true}
  const candidate=await previewNature(source,{area,spec,independent:true})
  assert.ok(candidate.ready,issue(candidate))
  for(const k of ['截去地下地层','排除水体','移除植被','移除人工结构或无法判定的上覆物'])assert.ok(candidate.report.losses[k]>0,k)
  const copied=new Map()
  design([candidate.item],(x,y,z,s)=>copied.set([x-80,y-8,z+32].join(),s))
  assert.equal(copied.has('10,73,15'),false)
  assert.equal(copied.has('-12,72,15'),false)
  assert.equal(copied.has('0,60,0'),false)
  assert.equal(copied.get('0,59,0'),'minecraft:clay')
  assert.equal(copied.has('0,55,0'),false)
  assert.equal(copied.get('0,56,0'),'minecraft:andesite')
  for(const keepWater of [false,true]){
   const c=await previewNature(source,{area:bounds,spec:{...spec,offset:undefined,keepWater},independent:true})
   assert.ok(c.ready,issue(c))
   const grid=createGrid(reopen(natureProject(source.project,c)),bounds)
   for(let z=-24;z<24;z++)for(let x=-32;x<32;x++){
    const ground=surfaceY(x,z),column=grid.column(x,z)
    assert.equal(column.ground,ground,[x,z].join())
    assert.equal(column.water,keepWater&&ground<63?63:null)
    assert.equal(column.vegetation,undefined)
    assert.equal(column.artificial,undefined)
   }
   for(let y=60;y<=64;y++)assert.equal(grid.block(0,y,0),keepWater&&y<=63?'minecraft:water[level=0]':'minecraft:air')
  }
  const lossless=await previewNature(source,{area,spec:{...spec,lossless:true},independent:true})
  assert.equal(lossless.ready,false)
  assert.throws(()=>natureProject(source.project,lossless),/未通过/)
  const incomplete={...bounds,minX:-64}
  const missing=await previewNature(source,{area:incomplete,spec:{kind:'snapshot',bounds:incomplete},independent:true})
  assert.equal(missing.ready,false)
  assert.equal(missing.report.unknown,32*48)
  assert.ok(missing.stats.problems.some(p=>p.fatal&&p.point.x< -32))
  assert.throws(()=>validateSource({kind:'snapshot',bounds,offset:{...offset,x:.5}}),/偏移/)
  assert.throws(()=>validateSource({kind:'snapshot',bounds,copyBiomes:true,offset:{...offset,x:1}}),/4 格/)
  assert.throws(()=>validateSource({kind:'snapshot',bounds,keepWater:false}),/原貌/)
 }finally{await w.close()}
 const dir=await world(t)
 await region(join(dir,'region'),0,0,[{cx:0,cz:0,raw:chunk(0,0,[
  section(3,['minecraft:stone']),
  section(4,['minecraft:air','minecraft:chest'],i=>i===0?1:0)
 ],{entities:[[0,64,0,'minecraft:chest']]})}])
 const before=await digest(dir)
 const test=await connect(dir)
 try{
  const area={minX:0,maxX:15,minY:60,maxY:67,minZ:0,maxZ:15}
  const spec={kind:'snapshot',bounds:area}
  const blocked=await previewNature(test.source,{area,spec:{...spec,lossless:true},independent:true})
  assert.equal(blocked.ready,false)
  assert.equal(blocked.report.protected,1)
  assert.ok(blocked.stats.problems.some(p=>p.fatal&&/方块实体/.test(p.reason)&&p.point.y===64))
  const allowed=await previewNature(test.source,{area,spec,independent:true})
  assert.equal(allowed.ready,true,issue(allowed))
  assert.equal(allowed.report.copied,count(area)-1)
  assert.doesNotMatch(JSON.stringify(allowed.item),/private|chest/)
 }finally{await test.w.close()}
 assert.deepEqual(await digest(dir),before)
})

function level(pixels,w,d,u,v,W,D,sampling,invert,lo,hi){
 let sample
 if(sampling==='nearest')sample=pixels[Math.floor((v+.5)*d/D)*w+Math.floor((u+.5)*w/W)]
 else{
  const a=Math.max(0,Math.min(w-1,(u+.5)*w/W-.5)),b=Math.max(0,Math.min(d-1,(v+.5)*d/D-.5))
  const i=Math.floor(a),j=Math.floor(b),right=Math.min(i+1,w-1),far=Math.min(j+1,d-1)
  const lerp=(s,t,k)=>s+(t-s)*k
  sample=lerp(lerp(pixels[j*w+i],pixels[j*w+right],a-i),lerp(pixels[far*w+i],pixels[far*w+right],a-i),b-j)
 }
 return lo+Math.round((invert?65535-sample:sample)*(hi-lo)/65535)
}
test('T2 真实 8/16 位灰度 PNG、低位差、缩放镜像、负坐标和相对高程按独立期望矩阵复核',async()=>{
 const source=ctx(fresh()),w=4,d=3
 for(const bits of [8,16]){
  const pixels=[0,6,56,255,20,80,128,202,1,3,40,71].map(x=>x*257)
  if(bits===16){pixels[8]=128;pixels[9]=129}
  const image=readHeight(terrainPNG(w,d,bits,bits===8?pixels.map(s=>s/257):pixels))
  const heights=image.heights
  assert.deepEqual([...heights],pixels)
  for(const [width,depth] of [[4,3],[8,6],[3,2]])for(const sampling of ['nearest','linear'])
   for(const [flipX,flipZ,invert] of [[false,false,false],[true,false,true],[true,true,false]])
    for(const relative of [false,true]){
     const x=-18,z=-3,min=relative?-8:0,max=relative?12:255
     const area={minX:x,maxX:x+width-1,minZ:z,maxZ:z+depth-1,minY:0,maxY:300}
     const field={x,z,width,depth,sourceWidth:w,sourceDepth:d,min,max,heights,sampling,flipX,flipZ,invert}
     const spec={kind:'heightmap',baseY:0,relative,field}
     const c=await previewNature(source,{area,spec})
     assert.ok(c.ready,issue(c))
     const design=createGrid(reopen(natureProject(source.project,c)),area)
     for(let j=0;j<depth;j++)for(let i=0;i<width;i++){
      const expected=(relative?64:0)+level(pixels,w,d,flipX?width-i-1:i,flipZ?depth-j-1:j,width,depth,sampling,invert,min,max)
      const column=design.column(x+i,z+j)
      assert.equal(column.ground,expected,JSON.stringify({i,j,width,depth,flipX,flipZ,invert,sampling,bits}))
      assert.equal(column.water,null)
     }
     if(bits===16&&!relative&&width===4&&depth===3&&!flipX&&!flipZ){
      assert.equal(design.column(-18,-1).ground,0)
      assert.equal(design.column(-17,-1).ground,1)
     }
     assert.equal(design.column(x-1,z).ground,64)
    }
 }
 assert.equal(source.project.objects.length,0)
})

test('T2 裁剪后离散标签按最近邻，权重插值不跨未知值，保留遮罩和选区外不写入',async()=>{
 const source=ctx(fresh()),area={minX:-4,maxX:3,minZ:-1,maxZ:0,minY:54,maxY:79}
 const pixels=v=>({width:6,depth:2,heights:Uint16Array.from([...Array(6).fill(0),...v])})
 const field={x:-4,z:-1,width:8,depth:2,min:58,max:64,sourceWidth:6,sourceDepth:2,
  heights:pixels([0,0,0,0,0,65535]).heights,invert:false,sampling:'nearest'}
 const zone={...pixels([0,2,1,65535,5,0]),unknown:65535}
 const preserve=pixels([0,0,0,0,1,0]),wet=pixels([0,1,0,0,0,0])
 const recipe=defaultRecipe()
 recipe.layers.find(l=>l.id==='surface').rules.push({id:'light',priority:20,when:{zone:[1]},material:[{state:'minecraft:calcite',weight:1}]})
 recipe.layers.find(l=>l.id==='bank').enabled=false
 const spec={kind:'heightmap',field,baseY:54,zone,preserve,recipe,wet,waterY:63,crop:{x:1,z:1,width:4,depth:1}}
 const c=await previewNature(source,{area,spec})
 assert.ok(c.ready,issue(c))
 const grid=createGrid(natureProject(source.project,c),area)
 assert.equal(c.report.losses['裁剪移除的源像素'],8)
 assert.equal(c.report.losses['放大后重复采样的列'],12)
 assert.equal(c.report.protected,4)
 assert.equal(c.report.unknown,4)
 for(let z=-1;z<=0;z++){
  for(const x of [-4,-3])assert.equal(grid.column(x,z).water,63)
  for(const x of [-2,-1]){assert.equal(grid.column(x,z).water,null);assert.equal(grid.block(x,58,z),'minecraft:calcite')}
  for(let x=0;x<4;x++)assert.equal(grid.column(x,z).ground,64)
 }
 const narrow={...area,maxX:-2}
 const cropped=await previewNature(source,{area:narrow,spec})
 assert.equal(cropped.report.losses['未落入选区的列'],10)
 design([cropped.item],(x,y,z,s)=>{assert.ok(x<=-2);assert.equal(s,grid.block(x,y,z))})
 const weight={...pixels([0,65535,0,32768,0,0]),unknown:32768,sampling:'linear'}
 const weighted=await previewNature(source,{area,spec:{...spec,zone:undefined,preserve:undefined,weight}})
 assert.ok(weighted.ready,issue(weighted))
 assert.equal(weighted.report.unknown,8)
 assert.throws(()=>validateSource({...spec,zone:{...zone,sampling:'linear'}}),/最近邻/)
 assert.throws(()=>validateSource({...spec,wet:undefined}),/湿区/)
 assert.throws(()=>validateSource({...spec,field:{...field,heights:[-1]}}),/灰度/)
})

test('T3 从存档提取地层，区域比例分组、JSON 交换与跨区块切片，换岩层不动高度水位和手工覆盖',async t=>{
 const parent=await temp(t),{path}=await makeValley(parent),{source,w}=await connect(path)
 const area=valleyArea
 let sampled,reference,regional
 try{
  reference=await readGrid(source,area)
  const column={...reference,area:{...area,minX:0,maxX:0,minZ:14,maxZ:14}}
  sampled=extractRecipe(column,{id:'weathering',depth:12,extendLast:true})
  assert.deepEqual(sampled.layers.map(l=>l.thickness),[1,2,2,4,'base'])
  assert.deepEqual(sampled.layers.map(l=>l.material[0].state),[
   'minecraft:grass_block[snowy=false]','minecraft:dirt','minecraft:andesite','minecraft:granite','minecraft:stone'])
  regional=extractRecipe(reference,{depth:10,extendLast:true,byBiome:true,bins:{elevation:[63],slope:[35],distance:[6]}})
  assert.equal(regional.layers[0].role,'water')
  assert.equal(regional.layers[0].material[0].state,'minecraft:water[level=0]')
  assert.ok(regional.layers[1].rules.length>=4)
  assert.ok(regional.layers[1].rules.some(r=>r.when.biome.includes('minecraft:river')))
 }finally{await w.close()}
 const field=valleyField(),original=ctx(fresh())
 const first=await previewNature(original,{area,spec:{...field,recipe:regional}})
 assert.ok(first.ready,issue(first))
 const rebuilt=createGrid(natureProject(original.project,first),area)
 const diff=compareTerrain(reference,rebuilt)
 assert.equal(diff.elevation,0)
 assert.equal(diff.unknown,0)
 assert.equal(diff.missing,3072)
 assert.ok(diff.material>0,'重建不承诺恢复全部材质或地下结构')
 for(let x=-32;x<=31;x++)for(let z=-24;z<=23;z++){
  assert.equal(rebuilt.column(x,z).water,reference.column(x,z).water)
  assert.equal(rebuilt.column(x,z).depth,reference.column(x,z).depth)
 }
 const raw=copyRecipe(sampled,'weathering-copy')
 raw.layers.unshift(regional.layers[0])
 const recipe=parseRecipe(exportRecipe(raw))
 const spec={...field,recipe}
 const c=await previewNature(original,{area,spec})
 assert.ok(c.ready,issue(c))
 const p=natureProject(original.project,c),full=createGrid(p,area),cells=new Map()
 design(p.objects,(x,y,z,s)=>cells.set([x,y,z].join(),s))
 // Traverse clipped strips backwards. Edges cut exactly at X=0 and X=-16.
 let reads=0
 for(let x=16;x>=-32;x-=16){
  const clip={...area,minX:x,maxX:x+15}
  const part=await previewNature(ctx(fresh()),{area:clip,spec:{...field,recipe:parseRecipe(exportRecipe(recipe))}})
  assert.ok(part.ready,issue(part))
  design([part.item],(u,v,w,s)=>{reads++;assert.equal(s,cells.get([u,v,w].join()))})
 }
 assert.equal(reads,cells.size)

 const manual={...area,minX:0,maxX:0,minZ:14,maxZ:14}
 const details=copyRecipe(recipe,'user-painted')
 details.layers.find(l=>l.id==='sample-5').material=[{state:'minecraft:tuff',weight:1}]
 const touch=await previewNature(ctx(p),{area:manual,spec:{kind:'strata',baseY:52,recipe:details,roles:['rock']}})
 assert.ok(touch.ready,issue(touch))
 const edited=natureProject(p,touch)
 const layers=structuredClone(recipe.layers)
 layers.find(l=>l.id==='sample-5').material=[{state:'minecraft:diorite',weight:1}]
 const revision=reviseRecipe(recipe,{layers})
 assert.equal(revision.revision,2)
 const next=await previewNature(ctx(edited),{area,spec:{...field,recipe:revision},replaceId:c.item.id})
 assert.ok(next.ready,issue(next))
 assert.deepEqual(next.retained,[touch.item.id])
 const pending=natureProject(edited,next)
 const final=archiveSnapshot(edited,structuredClone(archiveDelta(edited,pending)))
 const off=createGrid(reopen(final),area)
 for(let z=-24;z<=23;z++)for(let x=-32;x<=31;x++){
  const old=full.column(x,z),now=off.column(x,z)
  assert.equal(old.ground,now.ground)
  assert.equal(old.water,now.water)
  for(let y=52;y<=79;y++){
   const s=full.block(x,y,z)
   const rock=y<=old.ground-5&&y>=old.ground-8
   assert.equal(off.block(x,y,z),rock?x===0&&z===14?'minecraft:tuff':'minecraft:diorite':s,[x,y,z].join())
  }
 }
 // At (0,1), the two east/west neighbours are level while north/south
 // climb two blocks in two steps. Move that 45° slope across a threshold.
 const slopeRevision=async(min,previous)=>{
  const strata=structuredClone(revision.layers)
  strata.find(l=>l.id==='sample-5').rules=[{id:'cliff',priority:1,when:{slope:[min,90]},material:[{state:'minecraft:calcite',weight:1}]}]
  const recipe=reviseRecipe(previous,{layers:strata})
  const changed=await previewNature(ctx(final),{area,spec:{...field,recipe},replaceId:next.item.id})
  assert.ok(changed.ready,issue(changed))
  assert.deepEqual(changed.retained,[touch.item.id])
  return {recipe,grid:createGrid(reopen(natureProject(final,changed)),area)}
 }
 const steep=await slopeRevision(46,revision),gentler=await slopeRevision(44,steep.recipe)
 assert.equal(steep.grid.block(0,55,1),'minecraft:diorite')
 assert.equal(gentler.grid.block(0,55,1),'minecraft:calcite')
 assert.equal(gentler.grid.block(0,surfaceY(0,14)-5,14),'minecraft:tuff')
 assert.equal(gentler.grid.block(0,surfaceY(0,12)-5,12),'minecraft:diorite')
 const adjusted=parseRecipe(exportRecipe(gentler.recipe))
 for(let x=-32;x<32;x+=16){
  const clip={...area,minX:x,maxX:x+15}
  const part=await previewNature(ctx(fresh()),{area:clip,spec:{...field,recipe:adjusted}})
  assert.ok(part.ready,issue(part))
  for(let u=x;u<x+16;u++)for(let z=-24;z<=23;z++){
   assert.equal(gentler.grid.column(u,z).ground,off.column(u,z).ground)
   assert.equal(gentler.grid.column(u,z).water,off.column(u,z).water)
  }
  design([part.item],(u,y,z,s)=>{
   if(u===0&&z===14)return
   assert.equal(gentler.grid.block(u,y,z),s,[u,y,z].join())
   if(s==='minecraft:calcite')assert.equal(off.block(u,y,z),'minecraft:diorite')
   else assert.equal(off.block(u,y,z),s,[u,y,z].join())
  })
 }
 // Neither a deleted external reference nor later edits may rewrite the saved snapshot.
 const string=serialize(final,initialView())
 revision.layers.length=0
 recipe.layers.length=0
 assert.equal(serialize(final,initialView()),string)
 const invalid=structuredClone(next)
 invalid.item.nature.parameters.recipe.revision++
 assert.throws(()=>natureProject(edited,invalid),/变化/)
})

test('T1–3 存档原貌与 PNG 重建经过真实新世界写入器和独立 Anvil 读回，工程内联图层也可导出',async t=>{
 const parent=await temp(t),{path}=await makeValley(parent),{source,w}=await connect(path)
 const area=valleyArea
 let copy
 try{
  const c=await previewNature(source,{area,spec:{kind:'snapshot',bounds:area,copyBiomes:true},independent:true})
  copy=reopen(await acceptNature(source,c))
 }finally{await w.close()}
 const blank=fresh(),spec=valleyField(),rebuilt=await previewNature(ctx(blank),{area,spec})
 assert.ok(rebuilt.ready,issue(rebuilt))
 for(const [kind,p] of [['copy',copy],['png',reopen(natureProject(blank,rebuilt))]]){
  const report=await compileWorld({items:p.objects,zones:[],name:kind,flat:64})
  assert.equal(report.problems.length,0)
  assert.equal(report.chunks,16)
  const created=await createFlatWorld({parent,name:kind,folder:kind,ground:64,spawn:{x:0,z:16},patch:report.patches})
  const world=await openWorld(created.path)
  try{
   let cells=0,quarts=0
   const expected=createGrid(p,area)
   for(let cx=-2;cx<=1;cx++)for(let cz=-2;cz<=1;cz++){
    const c=await world.getChunk(cx,cz,true)
    for(let x=cx*16;x<=cx*16+15;x++)for(let z=Math.max(-24,cz*16);z<=Math.min(cz*16+15,23);z++)for(let y=52;y<=79;y++){
     assert.equal(blockAt(c,x,y,z),kind==='copy'?valleyState(x,y,z):expected.block(x,y,z),[x,y,z].join())
     cells++
     if(!(x%4||z%4||y%4)){
      assert.equal(biomeAt(c,x,y,z),expected.biome(x,y,z),[x,y,z].join())
      quarts++
     }
    }
   }
   assert.equal(cells,count(area))
   assert.equal(quarts,count(area)/64)
  }finally{await world.close()}
 }
})
