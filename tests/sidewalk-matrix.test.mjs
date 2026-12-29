import test from 'node:test'
import assert from 'node:assert/strict'
import {bundle} from './bundle.mjs'
import {context,estateSite} from './fixtures/estate.mjs'

const {fresh,bounds,makeRoad,gradedRoad,sidewalkProfiles,auditWalkWidth,planDistrict,districtProject,compileBoxes}=bundle(`
 export {fresh,bounds} from './src/model'
 export {makeRoad,gradedRoad,sidewalkProfiles} from './engine/index.ts'
 export {auditWalkWidth} from './src/streets/width'
 export {planDistrict} from './src/urban/plan'
 export {districtProject} from './src/urban/stage'
 export {compileBoxes} from './src/structure'
`)
const pt=(x,z=0,y=64)=>({x,z,y})
const scene=(...objects)=>({...fresh(),objects})
const line=[pt(-52),pt(52)]
const obstacle=(x,y,z,end,state='minecraft:bricks')=>compileBoxes('barrier',pt(0,0,0),'障碍',
 [[x,y,z,x,y,end,state]],{cells:0,writes:0,volume:0})
const road=(profile,sidewalk,points=line)=>makeRoad('main',points,{sidewalkProfile:profile,width:7,sidewalk,lamps:false})
const audit=(r,k,...rest)=>auditWalkWidth(scene(r,...rest),r,k)
function widths(a,l,r){
 assert.ok(a.complete,JSON.stringify(a))
 assert.deepEqual(a.sides.map(s=>s.minimum),[l,r])
 assert.equal(a.minimum,Math.min(l,r))
 assert.equal(a.passed,Math.min(l,r)>=a.required)
}

test('C01 · 十种最小断面的斜线、正反直角弯与连续双弯实测净宽',()=>{
 // A 2-wide axis-aligned square cannot turn a 2-cell outside corner.
 // Record the actual raster widths, including the intentionally failing cases.
 const expected={1:[1,1],2:[1,1],3:[2,2],4:[3,3],5:[4,3],6:[4,4],8:[6,6]}
 const corner=[pt(-48),pt(0),pt(0,48)]
 assert.equal(Object.keys(sidewalkProfiles).length,10)
 for(const {id,min,clear} of Object.values(sidewalkProfiles)){
  const [diagonal,bend]=expected[min]
  widths(audit(road(id,min),clear),min,min)
  widths(audit(road(id,min,[pt(-48,-48),pt(48,48)]),clear),diagonal,diagonal)
  widths(audit(road(id,min,corner),clear),bend,min)
  widths(audit(road(id,min,corner.toReversed()),clear),min,bend)
  widths(audit(road(id,min,[pt(-48),pt(-12),pt(12,24),pt(48,24)]),clear),bend,bend)
 }
})

test('C01 · 十种桥下净宽，扣除桥头支撑和同材质覆盖，拒绝借用另一条路',()=>{
 const over=gradedRoad('bridge',[pt(0,-60,70),pt(0,60,70)],'L1',
  {layer:1,lamps:false,spans:[{kind:'bridge',from:0,to:120,pierSpacing:15,keepWater:true}]})
 const crossing=gradedRoad('express',[pt(0,-60),pt(0,60)],'L1',{lamps:false})
 const far=gradedRoad('remote',[pt(-12,-160),pt(12,-160)],'L1',{lamps:false})
 for(const {id,width:w,clear:k} of Object.values(sidewalkProfiles)){
  const r=road(id,w)
  widths(audit(r,k,over,far),w,w)
  widths(audit(r,k,crossing),0,0)
  const works=Array.from({length:w-k+1},(_,i)=>({x:0,z:-4-i,lo:65,hi:69,state:'minecraft:stone',role:'pier'}))
  const low=audit(r,k,{...over,network:{...over.network,works}})
  widths(low,k-1,w)
  assert.equal(low.sides[0].point.y,65)
  widths(audit(r,k,obstacle(-52,64,4,4+w-k,r.sidewalkMaterial)),w,k-1)
 }
})

test('C01 · 局部绿化核对整个街段，分割点只能是同高贯通道路，不能靠缩选区避开同段障碍',async()=>{
 const r=road('park',4,[pt(-82),pt(0),pt(82)])
 const cross=(x,z=38,y=64)=>makeRoad('junction-'+x,[pt(x,-38,y),pt(x,0,y),pt(x,z,y)],{sidewalk:3,width:7,lamps:false})
 const left=cross(-38),right=cross(38)
 const area={minX:-24,maxX:24,minY:64,maxY:90,minZ:-18,maxZ:18}
 const run=(p,b=area)=>planDistrict(context(p),{area:b,street:{roadId:r.id,clearWidth:3,density:100}})
 const p=scene(r,left,right,obstacle(-56,65,-7,-4)),candidate=await run(p)
 assert.ok(candidate.ready,JSON.stringify(candidate.issues))
 assert.ok(candidate.issues.some(i=>i.code==='STREET_FRONTAGE'))
 assert.deepEqual(candidate.street.width.frontage,{axis:'x',min:-31,max:31})
 widths(candidate.street.width,4,4)
 const saved=districtProject(p,candidate)
 assert.equal((await run(saved)).batches.length,0)
 assert.equal(auditWalkWidth(saved,r,3).passed,false)
 for(const [source,b] of [[scene(r,left,right,obstacle(29,65,-7,-4)),area],
  [p,{...area,minX:-44}],[scene(r,left,cross(38,1)),area],[scene(r,left,cross(38,38,70),obstacle(55,65,4,7)),area]]){
  const blocked=await run(source,b)
  assert.equal(blocked.ready,false)
  assert.ok(blocked.issues.some(i=>i.code==='SIDEWALK_WIDTH'))
 }
})

test('C01 · 长椅前的五格落脚带避开保护区，即使其余两格仍能通过',async()=>{
 const {road,project:p}=estateSite()
 const area={minX:-72,maxX:72,minY:64,maxY:95,minZ:19,maxZ:79}
 const run=()=>planDistrict(context(p),{area,street:{roadId:road.id,density:0,furniture:true,clearWidth:2}})
 const free=await run()
 const bench=c=>c.items.filter(o=>o.name==='沿路长椅').map(bounds).filter(b=>b.maxZ===39&&b.minX<=0&&b.maxX>=0)
 assert.equal(bench(free).length,1)
 p.zones.push({id:'reserved',name:'保留',minY:65,maxY:66,minX:0,maxX:0,minZ:40,maxZ:40})
 const next=await run()
 assert.ok(next.ready,JSON.stringify(next.issues))
 widths(next.street.width,2,3)
 assert.equal(bench(next).length,0)
 assert.ok(next.street.skipped.some(q=>q.reason.includes('落脚')))
})
