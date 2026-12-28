import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFile} from 'node:fs/promises'
import {join} from 'node:path'
import {gunzipSync} from 'node:zlib'
import {bundle} from './bundle.mjs'
import {planningContext} from './fixtures/planning.mjs'
import {temporary} from '../world/test/fixtures.cjs'
import {exportExampleWorld} from '../tools/example-world.mjs'
import {atlasLayout,planAtlas,verifyAtlas} from '../tools/atlas-example.mjs'

const file=suffix=>new URL('../docs/examples/v0.8-atlas'+suffix,import.meta.url)
const text=async suffix=>gunzipSync(await readFile(file(suffix))).toString('utf8')
const hash=async path=>createHash('sha256').update(await readFile(path)).digest('hex')
const report=async()=>JSON.parse(await readFile(new URL('../docs/verification/v0.8-atlas.json',import.meta.url),'utf8'))
const {parseProject,serialize,design,gradedCells,buildGraph,previewStyle,styleProject,listStyles,
 archiveDelta,archiveSnapshot}=bundle([
 "export {parseProject,serialize,design} from './src/model'",
 "export {archiveDelta,archiveSnapshot} from './src/archive'",
 "export {gradedCells} from './engine/index.ts'",
 "export {buildGraph} from './src/transport/graph'",
 "export {previewStyle,styleProject} from './src/styles/preview'",
 "export {listStyles} from './src/styles/presets'"
].join('\n'))

test('R1、R3 图册从交付底图重做，七级断面、71 条转向与步行路线、工程和审核报告一致',async()=>{
 const source=await text('-site.mcs')
 const {project,spec,seed}=atlasLayout()
 assert.equal(seed,1997)
 assert.equal(project.objects.some(o=>o.kind==='road'),false)
 const site=parseProject(source)
 const result=await planAtlas({project:site,spec,seed})
 const expected=JSON.parse(await text('.mcs'))
 assert.deepEqual(JSON.parse(result.projectText),expected)
 const {world,site:base,project:published,...saved}=await report()
 assert.equal(await hash(file('-site.mcs')),base.sha256)
 assert.equal(await hash(file('.mcs')),published.sha256)
 assert.deepEqual(result.report,saved)
 assert.equal(result.report.passed,71)
 assert.equal(result.report.routes.filter(q=>q.mode==='walk').length,3)
 assert.deepEqual(result.report.routes.slice(-2).map(q=>q.roads),[['axis-L5'],['bias-L5']])
 assert.equal(result.report.crossings.length,4)
 assert.equal(result.report.misplacedLamps,0)
 assert.ok(result.report.insetLights>0&&result.report.lampPosts>0)
 assert.equal(result.report.insetLights+result.report.lampPosts,result.report.lamps)
 assert.equal(world.writes,world.verified.authored)
 assert.deepEqual(result.report.grades.map(g=>g.width),[29,21,15,9,7,3,2])
 assert.equal(site.objects.length,project.objects.length)
 assert.equal(JSON.stringify(JSON.parse(serialize(site,site.view))),JSON.stringify(JSON.parse(source)))
})

test('R1 图册重开后切换 S 弯风格，手工段、灯距、颜色、断面、路口和接点 ID 均保留',async()=>{
 const p=parseProject(await text('.mcs'))
 const edited=p.objects.find(r=>r.id==='curve')
 const {id,revision}=listStyles(p).find(s=>s.road&&s.road.material!==edited.material)
 const review=await previewStyle(planningContext({project:p}),{target:{id:edited.id},ref:{id,revision}})
 assert.ok(review.ready,JSON.stringify(review.issues))
 const updated=parseProject(serialize(styleProject(p,review),p.view))
 const reopened=archiveSnapshot(p,structuredClone(archiveDelta(p,updated)))
 assert.deepEqual(JSON.parse(serialize(reopened,p.view)),JSON.parse(serialize(updated,p.view)))
 const roads=project=>project.objects.filter(o=>o.kind==='road')
 const curve=roads(updated).find(r=>r.id==='curve')
 assert.notEqual(curve.material,edited.material)
 assert.deepEqual(curve.network,{...edited.network,style:{id,revision}})
 const [{from,to,lampSpacing,material,section}]=curve.network.spans
 assert.deepEqual([from,to,lampSpacing,material,section[1].width],[30,80,9,'minecraft:gray_concrete',7])
 assert.deepEqual(buildGraph(roads(updated)),buildGraph(roads(p)))
 const custom=r=>gradedCells([r]).filter(c=>c.along>=from&&c.along<to&&c.kind==='lane'&&c.state!==r.markingMaterial)
 assert.ok(custom(curve).length>150)
 assert.deepEqual(custom(curve),custom(edited))
})

test('R2 图册重开后按编辑器空间索引逐块裁剪，340 个区块逐写与整图相同',async()=>{
 const p=parseProject(await text('.mcs'))
 const {index}=planningContext({project:p})
 const whole=new Map()
 design(p.objects,(x,y,z,s)=>{
  const id=(x>>4)+','+(z>>4)
  if(!whole.has(id))whole.set(id,new Map())
  whole.get(id).set(y*256+(z&15)*16+(x&15),s)
 })
 assert.equal(whole.size,(await report()).world.chunks)
 for(const [id,expected] of whole){
  const [cx,cz]=id.split(',').map(Number)
  const clip={minX:cx*16,maxX:cx*16+15,minY:-64,maxY:319,minZ:cz*16,maxZ:cz*16+15}
  const partial=new Map()
  design(index.query(clip),(x,y,z,s)=>{
   assert.equal((x>>4)+','+(z>>4),id)
   partial.set(y*256+(z&15)*16+(x&15),s)
  },clip)
  assert.deepEqual(partial,expected,id)
 }
})

test('R1 从图册工程重建 ZIP，逐格回读路面、灯具、净空和群系',async t=>{
 const tmp=await temporary()
 t.after(()=>tmp.cleanup())
 const zip=join(tmp.dir,'atlas.zip')
 await exportExampleWorld('v0.8-atlas',zip)
 const p=parseProject(await text('.mcs'))
 assert.equal(p.world,undefined)
 const actual=await verifyAtlas(zip,p)
 const {world,lamps}=await report()
 assert.equal(await hash(zip),world.sha256)
 assert.deepEqual(actual,world.verified)
 assert.equal(actual.blockDifferences,0)
 assert.equal(actual.biomeDifferences,0)
 assert.equal(actual.lamps,lamps)
 assert.ok(actual.authored>170000&&actual.explicitAir>140000&&actual.chunks>300)
 assert.equal(actual.cells,actual.chunks*16*16*384)
 assert.equal(actual.quarts,actual.cells/64)
})
