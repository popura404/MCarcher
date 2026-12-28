import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFile} from 'node:fs/promises'
import {join} from 'node:path'
import {gunzipSync,gzipSync} from 'node:zlib'
import {bundle} from './bundle.mjs'
import {planningContext} from './fixtures/planning.mjs'
import {temporary} from '../world/test/fixtures.cjs'
import {readHeight} from '../world/height.cjs'
import {openWorld,blockAt} from '../world/index.cjs'
import {unpackTerrainWorld} from '../tools/nature-example.mjs'
import {exportExampleWorld} from '../tools/example-world.mjs'
import {
 band,axes,stoneID,northHeight,scaleSite,reviseScaleSite,verifyScaleSite,scaleCatalog,scaleBounds
} from '../tools/city-scale-site.mjs'

const {materialResolver,parseProject,serialize,initialView,fresh,design,previewNature,surveySite,citySpec}=bundle(`
 export {materialResolver} from './src/terrain/properties'
 export {previewNature} from './src/terrain/plan'
 export {surveySite} from './src/urban/survey'
 export {citySpec} from './src/city/spec'
 export {parseProject,serialize,initialView,fresh,design} from './src/model'
`)
const asset=async suffix=>readFile(new URL('../forge/src/strata/resources/'+suffix,import.meta.url))
const json=async suffix=>JSON.parse(await asset(suffix))
const prefix='assets/mcarcher_strata/'

test('C7 · 独立纹层岩模组含可放置的三轴完整状态及真实材质资源',async()=>{
 const {blocks,names}=await scaleCatalog()
 assert.deepEqual(blocks.filter(b=>!b.id.startsWith('minecraft:')).map(b=>b.id),[stoneID])
 const lookup=materialResolver(blocks)
 assert.equal(lookup(stoneID).state,band('y'))
 assert.throws(()=>lookup(band('north')),/属性/)
 const definition=await json(prefix+'blockstates/banded_stone.json')
 assert.equal(Object.keys(definition.variants).length,3)
 const models=new Set()
 for(const a of axes){
  const m=lookup(band(a))
  assert.ok(m.registered&&m.verified&&m.support&&m.paintable&&!m.walkThrough&&!m.fluid&&!m.gravity&&!m.attached)
  assert.equal(materialResolver()(band(a)).support,undefined)
  const {model}=definition.variants['axis='+a]
  assert.ok(model.startsWith('mcarcher_strata:block/'))
  models.add(model)
 }
 const item=await json(prefix+'models/item/banded_stone.json')
 assert.ok(models.has(item.parent))
 const textures=new Set()
 for(const model of models){
  const data=await json(prefix+'models/'+model.split(':')[1]+'.json')
  for(const s of Object.values(data.textures))textures.add(s)
 }
 assert.equal(textures.size,2)
 for(const texture of textures){
  const png=await asset(prefix+'textures/'+texture.split(':')[1]+'.png')
  assert.equal(png.subarray(0,8).toString('hex'),'89504e470d0a1a0a')
  assert.equal(png.readUInt32BE(16),16)
  assert.equal(png.readUInt32BE(20),16)
 }
 const zh=await json(prefix+'lang/zh_cn.json')
 assert.equal(zh['block.mcarcher_strata.banded_stone'],names[stoneID])
 const drops=await json('data/mcarcher_strata/loot_tables/blocks/banded_stone.json')
 assert.equal(drops.pools[0].entries[0].name,stoneID)
})

test('C7 · 北部丘陵与外接路平缓过渡，桥头邻域不挤占道路',()=>{
 let maxGrade=0,peak=0
 for(let z=-256;z<256;z++)for(let x=-320;x<320;x++){
  const h=northHeight(x,z)
  if(z>=-154||Math.abs(x-19)<=20||x===-320||x===319||z===-256)assert.equal(h,64)
  maxGrade=Math.max(maxGrade,Math.abs(h-northHeight(x+1,z)),Math.abs(h-northHeight(x,z+1)))
  peak=Math.max(peak,h)
 }
 assert.ok(peak>=80)
 assert.ok(maxGrade<=2,'最大相邻高差 '+maxGrade)
})

test('C7 · Anvil 实际采样、16 位高度图、配方替换、存档重开及承重逐列核验',async t=>{
 const tmp=await temporary()
 t.after(()=>tmp.cleanup())
 const {project,sample,recipe,profile}=await scaleSite(tmp.dir)
 const file=s=>join(tmp.dir,'v0.9-'+s)
 assert.equal(sample.sha256,createHash('sha256').update(await readFile(file('strata-source.zip'))).digest('hex'))
 const source=join(tmp.dir,'source')
 await unpackTerrainWorld(file('strata-source.zip'),'MCarcher-Strata',source)
 const w=await openWorld(source)
 try{
  for(let cx=-1;cx<=0;cx++)for(let cz=-1;cz<=0;cz++){
   const c=await w.getChunk(cx,cz,true)
   assert.ok(c&&!c.partial)
   for(let x=cx*16;x<cx*16+16;x++)for(let z=cz*16;z<cz*16+16;z++)
    for(let i=0;i<3;i++)assert.equal(blockAt(c,x,61-i,z),band(axes[i]))
  }
 }finally{await w.close()}
 const image=await readHeight(await readFile(file('scale-heightmap.png')))
 assert.equal(image.width,640)
 assert.equal(image.depth,512)
 assert.equal(profile.columns,640*512)
 assert.equal(profile.modded,3*640*512)
 assert.equal(project.world,undefined)
 assert.equal(recipe.revision,1)
 const missing=await previewNature(planningContext({project:fresh()}),{
  area:{minX:-2,maxX:1,minY:58,maxY:70,minZ:-2,maxZ:1},spec:project.objects[0].nature.parameters
 })
 assert.equal(missing.ready,false)
 for(const a of axes)assert.equal(missing.stats.problems.find(p=>p.reason.includes(band(a)))?.count,16)
 const original=serialize(project,initialView())
 const revised=await reviseScaleSite(project,tmp.dir)
 assert.equal(serialize(project,initialView()),original)
 assert.equal(revised.recipe.revision,2)
 assert.deepEqual(revised.profile,{...profile,order:['y','z','x']})
 const params=citySpec(project,scaleBounds,{water:'new'})
 assert.equal(params.source.recipeRevision,1)
 assert.throws(()=>citySpec(revised.project,scaleBounds,params),/地层配方修订已变化/)
 assert.equal(citySpec(revised.project,scaleBounds,{water:'new'}).source.recipeRevision,2)
 const encoded=gzipSync(serialize(revised.project,initialView()))
 const reopened=parseProject(gunzipSync(encoded).toString('utf8'))
 assert.deepEqual(reopened.objects[0].nature.parameters.recipe,revised.recipe)
 assert.deepEqual(verifyScaleSite(reopened,['y','z','x']),revised.profile)
 const {stats,issues}=await surveySite(planningContext({project:reopened}),{
  area:scaleBounds,waterBuffer:0,keepIds:[],noBuild:[]
 })
 assert.deepEqual(issues,[])
 assert.equal(stats.available,640*512)
 assert.equal(stats.water+stats.unknown,0)
 assert.deepEqual(JSON.parse(await readFile(file('scale-recipe-r2.json'),'utf8')),revised.recipe)
})

test('C7 · 从交付的 PNG 与修订 2 配方独立核验城区 ZIP 的三层纹层岩，区分后续开挖',async t=>{
 const file=key=>new URL('../docs/examples/v0.9-'+key,import.meta.url)
 const read=key=>readFile(file(key))
 const p=parseProject(gunzipSync(await read('scale.mcs')).toString('utf8'))
 const layer=p.objects.find(o=>o.id==='city-banded-ground')
 const recipe=JSON.parse(await read('scale-recipe-r2.json'))
 const {heights}=await readHeight(await read('scale-heightmap.png'))
 assert.deepEqual(heights,layer.nature.parameters.field.heights)
 assert.deepEqual(recipe,layer.nature.parameters.recipe)
 assert.equal(recipe.revision,2)
 assert.equal(p.cityPlans[0].spec.city.source.recipeRevision,2)
 const addon=b=>!b.id.startsWith('minecraft:')
 assert.deepEqual(p.catalog.blocks.filter(addon),(await scaleCatalog()).blocks.filter(addon))
 const states=recipe.layers.slice(2,5).map(l=>l.material[0].state)
 assert.deepEqual(states,['y','z','x'].map(band))
 const overrides=new Map(),resolve=materialResolver(p.catalog.blocks)
 const index=(x,z)=>(z+256)*640+x+320
 design(p.objects.filter(o=>o!==layer&&!o.hidden),(x,y,z,s)=>{
  const column=index(x,z),depth=heights[column]/257-y-3
  if(depth>=0&&depth<3)overrides.set(column*3+depth,resolve(s).state)
 },scaleBounds)
 assert.ok(overrides.size>0)
 const tmp=await temporary()
 t.after(()=>tmp.cleanup())
 const dir=join(tmp.dir,'readback')
 const zip=join(tmp.dir,'scale.zip')
 await exportExampleWorld('v0.9-scale',zip)
 await unpackTerrainWorld(zip,'MCarcher-Songsha',dir)
 const w=await openWorld(dir)
 const counts=[0,0,0]
 let changed=0
 try{
  for(let cx=-20;cx<20;cx++)for(let cz=-16;cz<16;cz++){
   const c=await w.getChunk(cx,cz,true)
   assert.ok(c&&!c.partial)
   for(let x=cx*16;x<cx*16+16;x++)for(let z=cz*16;z<cz*16+16;z++){
    const column=index(x,z)
    for(let b=0;b<3;b++){
     const y=heights[column]/257-b-3,expected=overrides.get(column*3+b)??states[b]
     const actual=blockAt(c,x,y,z)
     if(actual!==expected)assert.equal(actual,expected,'城区地层不符 '+[x,y,z])
     if(actual===states[b])counts[b]++
     else{
      assert.ok(!actual.startsWith(stoneID+'['),'后续设计改动了岩层轴向')
      changed++
     }
    }
   }
  }
 }finally{await w.close()}
 assert.ok(counts.every(n=>n>0)&&changed>0)
 assert.equal(counts.reduce((n,m)=>n+m,0)+changed,640*512*3)
 t.diagnostic('纹层岩 Y、Z、X 三个轴向各 '+counts.join('、')+' 格，后续挖填覆盖 '+changed+' 格')
})
