import test from 'node:test'
import assert from 'node:assert/strict'
import {bundle} from './bundle.mjs'
import {parkSite} from './fixtures/park.mjs'
import {context} from './fixtures/estate.mjs'

const {plantPark,auditPark,makeRoad,generate,reviewMaterials,compileBoxes,slotKey,objectDigest,auditWalkWidth,
 planDistrict,districtProject}=bundle(`
 export {plantPark,auditPark} from './src/streets/park'
 export {generate,makeRoad} from './engine/index.ts'
 export {reviewMaterials} from './src/agent-plan'
 export {compileBoxes} from './src/structure'
 export {slotKey} from './src/streets/spec'
 export {objectDigest} from './src/city/revisit'
 export {auditWalkWidth} from './src/streets/width'
 export {planDistrict} from './src/urban/plan'
 export {districtProject} from './src/urban/stage'
`)
const point=(x,z)=>({x,z,y:64})
function add(p,more){return {...p,objects:[...p.objects,...more]}}
function plan(p,s,a,keep=new Map()){
 const r=plantPark(p,s,a,keep)
 const added=r.items.map((o,i)=>({...o,id:'new-'+keep.size+'-'+i}))
 const linked=[...keep,...added.map((o,i)=>[r.items[i].id,o])]
 const links=linked.map(([key,o])=>({key,id:o.id,digest:objectDigest(o)}))
 const result={...add(p,added),landscapes:[{version:1,area:a,spec:s,links}]}
 auditPark(result,s,a)
 const cells=new Set()
 generate(p.objects,(x,y,z)=>cells.add([x,y,z].join()))
 const paving=new Set()
 for(const o of r.items){
  assert.match(o.id,/^(tree|bush|seat|box|bin|lamp|path)-[a-z0-9-]+$/)
  assert.ok(o.id.length<=64)
  generate([o],(x,y,z,state)=>{
   const k=[x,y,z].join()
   assert.equal(cells.has(k),false,'重叠方块 '+k)
   cells.add(k)
   assert.ok(x>=a.minX&&x<=a.maxX&&z>=a.minZ&&z<=a.maxZ&&y>=a.minY&&y<=a.maxY)
   if(state.includes('_leaves'))assert.match(state,/persistent=true/)
   if(o.id.startsWith('path-park-'))paving.add(x+','+z)
  })
 }
 assert.equal(new Set(links.map(l=>slotKey(l.key))).size,links.length)
 assert.deepEqual([...reviewMaterials(r.items,p).problems],[])
 return {r,result,paving,links}
}

test('独立公园有环路、活动面、曲线草坪和四类设施，入口保留既有人行道归属',()=>{
 const {project:p,area:a,landscape:s}=parkSite(),before=structuredClone(p)
 const {r,paving,result}=plan(p,s,a)
 assert.deepEqual(p,before)
 assert.deepEqual(plantPark(p,s,a,new Map()),r)
 assert.ok(r.trees>10&&r.shrubs>0&&r.furniture>8)
 for(const type of ['seat','box','lamp','bin','path-lawn'])assert.ok(r.items.some(o=>o.id.startsWith(type+'-')),type)
 assert.ok(paving.size>300&&paving.has('0,0'))
 assert.ok([...paving].some(q=>q.endsWith(',27')))
 assert.equal(auditWalkWidth(result,p.objects[0],2).minimum,auditWalkWidth(p,p.objects[0],2).minimum)
 const bare=plan(p,{...s,density:0,furniture:false,minimumTrees:0},a)
 assert.equal(bare.r.items.length,2)
 assert.deepEqual(bare.paving,paving)
})

test('四向口袋公园适配 2–4 格净宽，支持边界外人行道与斜向路缘',()=>{
 const {project:p,landscape:s}=parkSite()
 const a={minX:-8,minZ:-8,maxX:7,maxZ:7,minY:64,maxY:80}
 for(const [dx,dz] of [[0,1],[0,-1],[1,0],[-1,0]])for(const k of [2,3,4]){
  const edge=dx+dz>0?15:16,line=[-20,20].map(t=>point(dx*edge+dz*t,dz*edge+dx*t))
  const road=makeRoad(s.targetId,line,{width:7,sidewalk:4,lamps:false})
  const {r}=plan({...p,objects:[road]},{...s,clearWidth:k,density:100},a)
  assert.ok(r.trees>0&&r.furniture>0)
 }
 const road=makeRoad(s.targetId,[point(-40,-27),point(40,53)],{width:7,sidewalk:5,lamps:false})
 plan({...p,objects:[road]},{...s,density:90},{...a,minX:-20,minZ:-20,maxX:19,maxZ:19})
})

test('现有保护格、院界和手动构件保留原状，受阻园路可以改线',()=>{
 const {project:p,area:a,landscape:s}=parkSite()
 const zone={...a,id:'forbid',name:'保留',minX:-4,maxX:4,minZ:-1,maxZ:5}
 const manual={...compileBoxes('old',point(0,0),'围栏',[[-8,1,20,12,2,20,'minecraft:bricks']],
  {cells:0,volume:0,writes:0}),manual:true}
 const boundary={minX:8,maxX:28,minZ:-21,maxZ:1}
 const estate={spec:{estate:{boundary},noBuild:[]}}
 const existing={...add(p,[manual]),zones:[zone],estates:[estate]}
 const {r,paving}=plan(existing,s,a)
 assert.ok(!paving.has('0,0'))
 generate(r.items,(x,y,z)=>{
  for(const q of [zone,boundary])assert.ok(x<q.minX||x>q.maxX||z<q.minZ||z>q.maxZ)
 })
 const sealed={...p,zones:[{...a,id:'screen',name:'封闭',minZ:27}]}
 assert.throws(()=>plantPark(sealed,s,a,new Map()),/入口|人行道/)
 assert.throws(()=>plantPark(p,s,{...a,maxZ:26},new Map()),/入口|人行道/)
})

test('保留园路、草地和带真实对象编号的锁定树仍可重种，保留键不会被复制',()=>{
 const {project:p,area:a,landscape:s}=parkSite()
 const {result,links}=plan(p,s,a)
 const tree=links.find(q=>q.key.startsWith('tree-'))
 const keep=new Map(links.filter(l=>l.key.startsWith('path-')||l===tree).map(l=>
  [l.key,{...result.objects.find(o=>o.id===l.id),locked:true}]))
 const snapshot=structuredClone(keep)
 const next=plan(add(p,[...keep.values()]),{...s,palette:'banyan',density:100},a,keep)
 assert.ok(next.r.trees>10)
 assert.ok(next.r.items.every(o=>!o.id.startsWith('path-')))
 assert.deepEqual(keep,snapshot)
})

test('最终场景须验证入口、人行道归属、活动面承重、路径高度与连续净宽',()=>{
 const {project:p,area:a,landscape:s}=parkSite()
 const {result,paving,links}=plan(p,s,a)
 const pathId=links.find(l=>l.key.startsWith('path-park-')).id
 const x=Number([...paving].find(q=>q.endsWith(',27')).split(',')[0])
 const block=(y,z,state='minecraft:bricks')=>({...compileBoxes('manual',point(x,z),'遮挡',
  [[0,y,0,0,y,0,state]],{cells:0,volume:0,writes:0}),manual:true})
 for(const o of [block(1,27),block(2,27),block(0,28,'minecraft:smooth_stone'),block(1,28)]){
  assert.throws(()=>auditPark(add(result,[o]),s,a),/园路|活动面|公共入口/)
 }
 for(const edit of [o=>({...o,hidden:true}),o=>({...o,y:65}),
  o=>({...o,template:{...o.template,palette:o.template.palette.map(()=>'minecraft:water')}})]){
  assert.throws(()=>auditPark({...result,objects:result.objects.map(o=>o.id===pathId?edit(o):o)},s,a),/园路|活动面/)
 }
 assert.throws(()=>auditPark({...result,objects:result.objects.filter(o=>o.id!==s.targetId)},s,a),/普通道路/)
 assert.throws(()=>auditPark(result,s,a,AbortSignal.abort()),{name:'AbortError'})
 assert.throws(()=>plantPark(p,s,a,new Map(),AbortSignal.abort()),{name:'AbortError'})
 assert.throws(()=>plantPark(p,s,{...a,minX:-600,maxX:600},new Map()),/选区/)
})

test('公园分批确认与半场重种沿用原园路和草坪，超大地块保留预算缺口',async()=>{
 const {project,area,landscape}=parkSite()
 const candidate=await planDistrict(context(project),{area,landscape})
 assert.ok(candidate.ready,JSON.stringify(candidate.issues))
 const accepted=districtProject(project,candidate)
 const revision=await planDistrict(context(accepted),{area:{...area,maxX:-1},landscape:{...landscape,palette:'flame'}})
 assert.ok(revision.ready,JSON.stringify(revision.issues))
 for(const l of accepted.landscapes[0].links.filter(l=>l.key.startsWith('path-')))
  assert.ok(revision.landscape.retained.includes(l.id))
 const result=districtProject(accepted,revision)
 auditPark(result,result.landscapes[0].spec,area)
 const large={...area,minX:-96,maxX:95,minZ:-164}
 const r=plantPark(project,landscape,large,new Map())
 assert.equal(r.items.length,256)
 assert.ok(r.skipped.some(q=>q.reason.includes('上限')))
})
