import test from 'node:test'
import assert from 'node:assert/strict'
import {bundle} from './bundle.mjs'
import {flatSite,riverSite,complexSite,planningContext} from './fixtures/planning.mjs'

const {initialView,serialize,parseProject,design,bounds,span,terrainHeight,readBlock,
 auditDistrict,readAgentBlocks,readAgentSurface}=bundle(`
 export {initialView,serialize,parseProject,design,bounds,span,terrainHeight,readBlock} from './src/model'
 export {auditDistrict} from './src/district-audit'
 export {readAgentBlocks,readAgentSurface} from './src/agent-sample'
`)

function roadTops(objects,clip){
 const tops=[],emit=()=>{}
 emit.roadSurface=t=>tops.push(t)
 design(objects,emit,clip)
 return tops
}

for(const [make,width,depth,targets] of [
 [flatSite,224,192,[6,4,2]],[riverSite,448,288,[18,10,4]],[complexSite,192,160,[2,2,1]]
])test(make.name+' 固定尺寸、目标和接路点，工程可独立重开',async()=>{
 const s=make(),{area,project,connections,counts}=s
 assert.deepEqual([area.maxX-area.minX+1,area.maxZ-area.minZ+1],[width,depth])
 assert.deepEqual([counts.warehouse,counts.residential,counts.shop],targets)
 assert.equal(s.seed,1997)
 const saved=serialize(project,initialView()),reopened=parseProject(saved)
 assert.equal(serialize(reopened,reopened.view),saved)
 assert.equal(serialize(make().project,initialView()),saved)
 assert.equal(connections.length,2)
 for(const [i,p] of connections.entries()){
  assert.ok(Math.min(p.x-area.minX,area.maxX-p.x,p.z-area.minZ,area.maxZ-p.z)>=12)
  const id=i?'east':'west'
  const road=reopened.objects.find(o=>o.id===id)
  assert.deepEqual(road.points[i?0:1],p)
  assert.ok(roadTops(reopened.objects,span(p,p)).some(t=>t.kind==='lane'))
 }
 if(s.oldId){
  const old=reopened.objects.find(o=>o.id===s.oldId)
  assert.equal(old.locked,true)
  assert.deepEqual(reopened.zones,[s.protectedZone])
  const b=bounds(old)
  assert.ok(b.minX>=area.minX&&b.maxX<=area.maxX&&b.minZ>=area.minZ&&b.maxZ<=area.maxZ)
  design(reopened.objects,()=>assert.fail('基准设计不得写入保护区'),s.protectedZone)
  const audit=await auditDistrict(planningContext(s,reopened),{ids:[s.oldId],includePath:true})
  assert.equal(audit.complete,true)
  assert.equal(audit.summary.pass,1)
  assert.deepEqual(audit.issues,[])
  const [entry]=audit.buildings
  assert.equal(entry.openWidth,entry.entryWidth)
  assert.equal(entry.roadId,'old-street')
  assert.equal(entry.distance,5)
 }
 project.objects[0].name='已改动'
 assert.equal(serialize(make().project,initialView()),saved)
})

test('平地两端接点间的直线必经保护地',()=>{
 const {connections:[a,b],protectedZone:p}=flatSite()
 assert.equal(a.z,b.z)
 assert.ok(a.x<p.minX&&b.x>p.maxX&&p.minZ<=a.z&&a.z<=p.maxZ)
 assert.ok(p.minY<=a.y&&p.maxY>=a.y)
})

test('沿河样例保留完整水道、岸坡和受保护草地，水体重开后仍可采样',async()=>{
 const s=riverSite(),project=parseProject(serialize(s.project,initialView()))
 const river=project.objects.find(o=>o.kind==='terrain'),box=bounds(river)
 assert.equal(box.maxZ+1,s.greenbelt.minZ)
 assert.notEqual(river.heights,s.project.objects[0].heights)
 assert.deepEqual(river.heights,s.project.objects[0].heights)
 const edges=new Set()
 for(let x=s.area.minX;x<=s.area.maxX;x++){
  const bank=[]
  for(let z=box.minZ;z<=box.maxZ;z++)bank.push(terrainHeight(river,x,z))
  assert.equal(bank[0],64)
  assert.equal(bank.at(-1),64)
  assert.equal(Math.min(...bank),59)
  assert.ok(bank.every((y,j)=>!j||Math.abs(y-bank[j-1])<=1))
  assert.equal(bank.filter(y=>y<river.sea).length,21)
  edges.add(bank.findIndex(y=>y<river.sea))
 }
 assert.ok(edges.size>5)
 const {blocks}=await readAgentBlocks(planningContext(s,project),{points:[
  [0,59,-121],[0,60,-121],[0,63,-121],[0,64,-121],[0,64,-97],[0,64,-96]
 ]})
 assert.deepEqual(blocks.map(b=>b.state),[
  'minecraft:moss_block','minecraft:water[level=0]','minecraft:water[level=0]',
  'minecraft:air','minecraft:moss_block','minecraft:grass_block[snowy=false]'
 ])
 assert.equal(blocks.at(-1).protected,true)
})

test('坡地高架和地面路有独立标高，水塘、陡坎和坏区块可区分',async()=>{
 const s=complexSite(),ctx=planningContext(s)
 const tops=roadTops(s.project.objects,{...s.area,minX:0,maxX:0,minZ:0,maxZ:0})
 assert.deepEqual(tops.map(t=>[t.roadId,t.kind,t.y]).sort(),[['bridge','lane',77],['ramp','lane',67]])
 const {heights}=await readAgentSurface(ctx,{x:-48,z:0,width:13,depth:1,step:8,layer:'world'})
 assert.deepEqual(heights[0],[64,65,65,66,66,67,67,67,68,68,69,69,70])
 const {blocks}=await readAgentBlocks(ctx,{points:[
  [0,67,0],[0,68,0],[0,77,0],[30,64,-30],[37,69,30],[38,77,30],[16,64,16],[-32,64,32]
 ]})
 assert.equal(blocks[0].objectId,'ramp')
 assert.equal(blocks[1].state,'minecraft:air')
 assert.equal(blocks[2].objectId,'bridge')
 assert.equal(blocks[3].state,'minecraft:water[level=0]')
 for(const b of blocks.slice(4,6))assert.equal(b.state,'minecraft:grass_block[snowy=false]')
 for(const b of blocks.slice(6))assert.deepEqual([b.source,b.state],['unknown',null])
 const [missing,partial,overview]=await ctx.readChunks([s.missing,s.partial,[0,0]],false)
 assert.equal(missing,null)
 assert.equal(partial.partial,true)
 assert.equal(overview.sections,undefined)
 const [detail]=await ctx.readChunks([[0,0]],true)
 assert.deepEqual(overview.heights,detail.heights)
 assert.equal(readBlock(detail,0,-64,0),'minecraft:bedrock')
 assert.equal(readBlock(detail,0,67,0),overview.palette[overview.top[0]])
})

test('合成区块还原施工历史不污染后续读取',async()=>{
 const s=complexSite(),project=structuredClone(s.project)
 project.patches.push({status:'applied',ids:['ramp'],palette:['minecraft:grass_block[snowy=false]','minecraft:dirt'],changes:[[0,67,0,0,1]]})
 const ctx=planningContext(s,project)
 const [detail]=await ctx.readChunks([[0,0]],true)
 ctx.restore(detail)
 assert.equal(readBlock(detail,0,67,0),'minecraft:dirt')
 const [again]=await ctx.readChunks([[0,0]],true)
 assert.equal(readBlock(again,0,67,0),'minecraft:grass_block[snowy=false]')
})
