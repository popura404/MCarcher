import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFile} from 'node:fs/promises'
import {join} from 'node:path'
import {gunzipSync} from 'node:zlib'
import {bundle} from './bundle.mjs'
import {temporary} from '../world/test/fixtures.cjs'
import {exportExampleWorld} from '../tools/example-world.mjs'
import {area,applyNetwork,networkReference,networkRequest,verifyNetworkArchive} from '../tools/network-example.mjs'

const file=suffix=>new URL('../docs/examples/v0.8-network'+suffix,import.meta.url)
const hash=async path=>createHash('sha256').update(await readFile(path)).digest('hex')
const read=async suffix=>gunzipSync(await readFile(file(suffix))).toString('utf8')
const report=async()=>JSON.parse(await readFile(new URL('../docs/verification/v0.8-network.json',import.meta.url),'utf8'))
const {parseProject,serialize,design,archiveDelta,archiveSnapshot,checkRoutes,createGrid,compileBoxes}=bundle([
 "export {parseProject,serialize,design} from './src/model'",
 "export {archiveDelta,archiveSnapshot} from './src/archive'",
 "export {checkRoutes} from './src/transport/graph'",
 "export {createGrid} from './src/terrain/grid'",
 "export {compileBoxes} from './src/structure'"
].join('\n'))

test('R1、R4、R7 青湾交付底图一次自动生成七级路网，锁定楼宇、手工设施与联动构件原样保留',async()=>{
 const base=await read('-site.mcs'),expected=JSON.parse(await read('.mcs'))
 const p=parseProject(base)
 const {site,project,automatic,authored,seed}=await report()
 assert.equal(seed,1997)
 assert.equal(await hash(file('-site.mcs')),site.sha256)
 assert.equal(await hash(file('.mcs')),project.sha256)
 assert.equal(site.format,'mc-map-studio-3')
 assert.equal(project.format,'mc-map-studio-4')
 assert.equal(authored.roads,0)
 assert.deepEqual(authored.buildings.filter(b=>b.locked).map(b=>b.id),['factory','home'])
 assert.equal(authored.linked.length,2)
 assert.equal(authored.manual.length,12)
 assert.equal(authored.terrain.length,14)
 assert.deepEqual(networkRequest(p),automatic.spec)
 const {final,summary}=await applyNetwork(p)
 assert.deepEqual(JSON.parse(JSON.stringify(summary)),automatic)
 assert.deepEqual(JSON.parse(serialize(p,p.view)),JSON.parse(base))
 assert.deepEqual(JSON.parse(serialize(final,p.view)),expected)
 const next=archiveSnapshot(p,structuredClone(archiveDelta(p,final)))
 assert.deepEqual(JSON.parse(serialize(next,p.view)),expected)
 const undo=archiveSnapshot(next,structuredClone(archiveDelta(next,p)))
 assert.deepEqual(JSON.parse(serialize(undo,p.view)),JSON.parse(base))
 assert.equal(automatic.roads.length,19)
 assert.deepEqual([...new Set(automatic.roads.map(r=>r.grade))].sort(),['L1','L2','L3','L4','L5','L6','L7'])
 assert.equal(automatic.access.length,7)
 assert.ok(automatic.access.every(v=>v.status==='pass'&&v.entryWidth>0&&v.entryWidth===v.openWidth))
 assert.equal(automatic.routes.length,11)
 assert.equal(automatic.routes.filter(v=>v.mode==='freight').length,2)
 assert.equal(automatic.routes.filter(v=>v.mode==='walk'&&v.crosswalkLaneCells>0).length,7)
 assert.equal(automatic.reverseFreight.issue.code,'ROAD_DIRECTION')
 assert.equal(automatic.crossings.length,6)
 assert.equal(automatic.junctions.length,18)
 assert.ok(automatic.alternatives.some(v=>v.feasible&&v.strategy==='detour'&&!v.chosen))
 assert.ok(automatic.alternatives.some(v=>v.feasible&&v.strategy==='bridge'&&v.chosen))
 assert.equal(automatic.bridge.waterLost,0)
 assert.ok(automatic.bridge.wetColumns>800&&automatic.bridge.retainedWaterBlocks>2000)
})

test('R4、R7 青湾重开后按真实铺装复核，删匝道、撤过街与步道上方障碍分别阻断相应路线',async()=>{
 const p=parseProject(await read('.mcs'))
 const source=parseProject(await read('-site.mcs'))
 const grid=createGrid(source,area)
 const {connections,targets}=networkRequest(source).auto
 const point=({x,y,z})=>({x,y,z})
 const gate={id:'gate',mode:'freight',building:'factory',from:connections[0],to:point(targets[0])}
 const walk={id:'walk',mode:'walk',building:'home',from:point(targets[1]),to:point(targets[2])}
 const probe=objects=>checkRoutes({...p,objects},grid,[gate,walk])
 const before=probe(p.objects)
 assert.deepEqual(before.map(r=>r.length),[284,311])
 assert.ok(before.every(r=>r.reachable&&r.path.length===r.length+1))
 const [cut,through]=probe(p.objects.filter(o=>o.network?.connector!=='ramp'))
 assert.equal(cut.reachable,false)
 assert.equal(cut.issues[0].code,'ROAD_DISCONNECTED')
 assert.deepEqual(through,before[1])
 const [drive,noCross]=probe(p.objects.map(o=>o.network?.crossings.length?
  {...o,network:{...o.network,crossings:[]}}:o))
 assert.deepEqual(drive,before[0])
 assert.equal(noCross.reachable,false)
 assert.equal(noCross.issues[0].code,'NO_CROSSING')
 assert.equal(noCross.issues[0].point.z,36)
 const block=compileBoxes('block',{x:0,y:64,z:0},'步道障碍',
  [[-49,1,60,-48,1,60,'minecraft:red_concrete']],{cells:0,writes:0,volume:0})
 const [truck,closed]=probe([...p.objects,{...block,manual:true}])
 assert.deepEqual(truck,before[0])
 assert.equal(closed.reachable,false)
 const [{code,point:q}]=closed.issues
 assert.equal(code,'CLEARANCE')
 assert.ok([-48,-49].includes(q.x)&&q.y===65&&q.z===60)
 assert.deepEqual(probe(p.objects),before)
})

test('R5、R7 青湾复核全部手工设施、建筑和水源，未用图层覆盖掩盖道路冲突',async t=>{
 const site=parseProject(await read('-site.mcs')),final=parseProject(await read('.mcs'))
 const before=networkReference(site),after=networkReference(final)
 const w=area.maxX-area.minX+1,d=area.maxZ-area.minZ+1
 const key=(x,y,z)=>((y-area.minY)*d+z-area.minZ)*w+x-area.minX
 const occupied=new Set()
 design(site.objects.filter(o=>o.kind!=='terrain'),(x,y,z)=>occupied.add(key(x,y,z)))
 assert.equal(occupied.size,58217)
 // Check actual writes, not just the final composite. Manual scenery is
 // painted last and would otherwise hide a street cutting into an asset.
 design(final.objects.filter(o=>o.kind==='road'),(x,y,z)=>{
  if(occupied.has(key(x,y,z)))assert.fail('道路侵入已有建筑或设施 '+[x,y,z])
 })
 let water=0,changed=0,quarts=0
 for(let y=area.minY;y<=area.maxY;y++)for(let z=area.minZ;z<=area.maxZ;z++)for(let x=area.minX;x<=area.maxX;x++){
  const a=before.block(x,y,z),b=after.block(x,y,z)
  if(a!==b)changed++
  if(a==='minecraft:water[level=0]'||b==='minecraft:water[level=0]'){
   assert.equal(b,a,'水源位置改变 '+[x,y,z])
   water++
  }
  if(!(x%4||y%4||z%4)){
   const id=before.biome(x,y,z)
   if(after.biome(x,y,z)!==id)assert.fail('群系位置改变 '+[x,y,z])
   quarts++
  }
 }
 assert.equal(water,21130)
 assert.equal(changed,18871)
 assert.equal(quarts,w*d*(area.maxY-area.minY+1)/64)
 t.diagnostic('青湾全区净变更 '+changed+' 格，保留 '+water+' 水源、'+occupied.size+' 建筑与设施格、'+quarts+' 群系单元')
})

test('R5、R7 从青湾工程重建 ZIP，独立读取器逆序检查 320 个区块、完整高度方块与群系',async t=>{
 const tmp=await temporary()
 t.after(()=>tmp.cleanup())
 const zip=join(tmp.dir,'network.zip')
 await exportExampleWorld('v0.8-network',zip)
 const final=parseProject(await read('.mcs'))
 const {world}=await report()
 assert.equal(await hash(zip),world.sha256)
 const result=await verifyNetworkArchive(zip,final)
 assert.deepEqual(result,world.verified)
 assert.equal(result.chunks,320)
 assert.equal(result.cells,result.chunks*16*16*384)
 assert.equal(result.quarts,result.cells/64)
 assert.equal(result.blockDifferences,0)
 assert.equal(result.biomeDifferences,0)
 assert.ok(result.sources>21000&&result.river>600)
 assert.deepEqual(result.spawn,{x:-49,y:65,z:91})
})
