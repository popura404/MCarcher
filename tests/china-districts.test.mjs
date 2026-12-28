import test from 'node:test'
import assert from 'node:assert/strict'
import {bundle} from './bundle.mjs'

const {fresh,design,parseProject,serialize,initialView,bounds,proposal,reviewPlan,parseSkill,exercise,
 createSkills,readSkill,SceneIndex,auditDistrict,auditBuilding,itemsBounds,districtCard,presets,districtProject,keys}=bundle(`
 export * from './src/model'
 export {proposal} from './src/planner'
 export {reviewPlan} from './src/agent-plan'
 export {parseSkill,exercise} from './src/skills'
 export {createSkills} from './mcp/skills'
 export {readSkill} from './src/skill-access'
 export {SceneIndex} from './src/spatial'
 export {auditDistrict} from './src/district-audit'
 export {auditBuilding} from './src/building-audit'
 export {itemsBounds} from './src/assembly'
 export {districtCard,presets} from './src/skill-presets'
 export {districtProject,keys} from './src/districts/projects'
`)
const name='china-districts',doc=presets.find(d=>d.name===name)
const origin={x:-149,y:71,z:247}
const joined={convention:12,electronics:16,workers:18,garden:16,mill:8,industrial:14,middle:8,university:13}
const reference={...joined,shaded:16}

// Prove a common ground-level route from the public pavement to every door.
// Allow no jumps or shortcuts through buildings. The first two air cells
// must be clear even at tree trunks, road medians and free-standing gates.
function walk(objects,targets){
 const w=280,d=240,start=w*220+140
 const cells=new Uint8Array(w*d)
 design(objects,(x,y,z,state)=>{
  const i=(z-origin.z+220)*w+x-origin.x+140
  const mask=1<<(y-origin.y-1)
  if(state==='minecraft:air')cells[i]&=~mask
  else cells[i]|=mask
 },{...itemsBounds(objects),minY:origin.y+1,maxY:origin.y+2})
 const queue=[start+7*w]
 assert.equal(cells[queue[0]],0)
 cells[queue[0]]=4
 for(let i=0;i<queue.length;i++)for(const step of [-1,1,-w,w]){
  const j=queue[i]+step,x=j%w-140,z=Math.floor(j/w)-220
  if(x< -112||x>111||z< -182||z>8||cells[j])continue
  cells[j]=4;queue.push(j)
 }
 for(const [x,z] of targets)assert.equal(cells[start+z*w+x],4,'unreachable from public street at '+[x,z])
}

test('the opt-in district shelf serves ordinary, paged operations with no implicit file or code loading',()=>{
 assert.equal(doc.category,'building')
 assert.throws(()=>createSkills(process.cwd()).get(name),/未启用/)
 const shelf=createSkills(process.cwd(),[name])
 const [info]=shelf.list().skills
 assert.deepEqual(info.variants,Object.keys(reference).slice(1))
 assert.doesNotMatch(shelf.read({name}).markdown,/operations|mapstudio/)
 assert.deepEqual(parseSkill(doc.text),doc)
 assert.equal(districtCard(parseSkill(doc.text)),undefined)
 for(const variant of [undefined,...info.variants]){
  assert.equal(districtCard(doc,variant).buildings,reference[variant||'convention'])
  if(variant)assert.ok(doc.guide.includes(variant))
  let offset=0,text=''
  do{
   const page=shelf.read({name,part:'template',variant,offset})
   assert.equal(page.markdown,readSkill(doc,{part:'exercise',variant,offset}).markdown)
   text+=page.markdown
   offset=page.nextOffset
  }while(offset!==undefined)
  assert.deepEqual(JSON.parse(text).operations,JSON.parse(exercise(doc,{x:0,y:0,z:0},variant)).operations)
 }
 const ref='{"anchor":"center","district":"convention"}'
 for(const invalid of ['../','constructor','',null,[],{}])
  assert.throws(()=>parseSkill(doc.text.replace(ref,JSON.stringify({anchor:'center',district:invalid}))),/district/)
 for(const more of [{operations:[]},{anchor:'north'},{url:'file:'}])
  assert.throws(()=>parseSkill(doc.text.replace(ref,JSON.stringify({...JSON.parse(ref),...more}))),/仅接受/)
 assert.throws(()=>parseSkill(doc.text.replace('"district":"electronics"','"district":"convention"')),/重复/)
})

test('each sample is a portable project, framed at its saved camera angle',()=>{
 assert.deepEqual(keys.slice(3),Object.keys(reference))
 for(const key of keys){
  const {project:p,view:v,sites}=districtProject(key)
  assert.equal(p.world,undefined)
  assert.equal(p.catalog,undefined)
  assert.equal(p.marks.length,key==='shaded'?8:sites.length)
  const saved=serialize(p,v),opened=parseProject(saved)
  assert.equal(serialize(opened,opened.view),saved)
  const c=Math.cos(v.angle),s=Math.sin(v.angle)
  for(const o of p.objects){
   const b=bounds(o)
   for(const dx of [b.minX-v.x,b.maxX+1-v.x])for(const dz of [b.minZ-v.z,b.maxZ+1-v.z]){
    assert.ok(Math.abs(dx*c-dz*s)*v.zoom<460,key+' clips '+o.name+' horizontally')
    for(const dy of [b.minY-v.y-1,b.maxY-v.y]){
     const y=Math.sin(v.pitch)*(dx*s+dz*c)-Math.cos(v.pitch)*dy
     assert.ok(Math.abs(y)*v.zoom<375,key+' clips '+o.name+' vertically')
    }
   }
  }
 }
})

test('shaded preserves both public walks, every storefront and a clear lane at a translated origin',async()=>{
 const base=fresh()
 base.ground=origin.y
 const plan=proposal(exercise(doc,origin,'shaded'),base)
 const report=reviewPlan(plan,base)
 assert.ok(report.valid,report.issues.join())
 assert.ok(report.generatedWrites<500000)
 const {objects}=plan,buildings=objects.filter(o=>o.kind==='building')
 assert.equal(buildings.length,16)
 assert.equal(objects.filter(o=>o.kind==='road').length,4)
 for(const b of buildings){
  const audit=auditBuilding(b)
  assert.equal(audit.reachableFloors,b.floors,b.name)
  assert.deepEqual(audit.issues,[],b.name)
 }
 const district=await auditDistrict({project:{...base,objects},index:new SceneIndex(objects)},
  {ids:buildings.map(b=>b.id),includePath:true})
 assert.deepEqual(district.issues,[])
 assert.equal(district.summary.pass,16)
 const cells=new Map()
 design(objects,(x,y,z,state)=>cells.set([x-origin.x,y-origin.y,z-origin.z].join(),state),{
  minX:origin.x-55,maxX:origin.x+55,minY:origin.y,maxY:origin.y+4,minZ:origin.z-14,maxZ:origin.z+14})
 const at=(x,y,z)=>cells.get([x,y,z].join())??'minecraft:air'
 function clear(x,z,h){
  assert.notEqual(at(x,0,z),'minecraft:air','missing pavement at '+[x,z])
  for(let y=1;y<=h;y++)assert.equal(at(x,y,z),'minecraft:air','obstruction at '+[x,y,z])
 }
 for(let x=-55;x<=55;x++)for(let z=-5;z<=5;z++)clear(x,z,4)
 for(const side of [-1,1]){
  let trees=0
  for(let x=-55;x<=55;x++){
   for(const z of [7,8,9,10,11,12])clear(x,z*side,3)
   if(at(x,0,6*side)==='minecraft:rooted_dirt')trees++
  }
  assert.equal(trees,10)
  for(const mid of [-43,-18,18,43])for(const offset of [-10,-5,0,5,10]){
   const x=mid-side*offset
   assert.match(at(x,1,13*side),/_door\[.*half=lower/)
   assert.match(at(x,2,13*side),/_door\[.*half=upper/)
   clear(x,12*side,3)
   clear(x,14*side,2)
  }
 }
})

test('all eight neighbourhoods share a continuous public road network and retain their entrances',async()=>{
 const {project,view,sites}=districtProject('all')
 const saved=serialize(project,view),p=parseProject(saved)
 assert.equal(serialize(p,p.view),saved)
 assert.equal(p.marks.length,8)
 assert.equal(p.objects.length,230)
 assert.equal(p.objects.filter(o=>o.kind==='road').length,53)
 assert.equal(p.objects.reduce((n,o)=>n+(o.floors??0),0),614)
 assert.equal(new Set(p.objects.map(o=>o.id)).size,p.objects.length)
 const scene={project:p,index:new SceneIndex(p.objects)}
 const b=itemsBounds(p.objects)
 const w=b.maxX-b.minX+3,h=b.maxZ-b.minZ+3
 const ix=(x,z)=>(z-b.minZ+1)*w+x-b.minX+1
 const road=new Uint8Array(w*h),blocked=new Uint8Array(w*h)
 const emit=(x,y,z,state)=>{
  if(y<=p.ground)return
  const i=ix(x,z),bit=1<<(y-p.ground-1)
  if(state==='minecraft:air')blocked[i]&=~bit
  else blocked[i]|=bit
 }
 emit.roadSurface=({x,z,kind})=>{road[ix(x,z)]=kind==='lane'?1:2}
 design(p.objects,emit,{...b,maxY:p.ground+2})
 // Follow lanes or pavements only, starting on the pavement outside the
 // convention centre. No shortcuts through unbuilt grass or private yards.
 const queue=[ix(215,-185)]
 const reached=new Uint8Array(w*h)
 assert.equal(road[queue[0]],2)
 assert.equal(blocked[queue[0]],0)
 reached[queue[0]]=1
 for(let i=0;i<queue.length;i++)for(const step of [-1,1,-w,w]){
  const j=queue[i]+step
  if(!road[j]||blocked[j]||reached[j])continue
  reached[j]=1;queue.push(j)
 }
 for(const {id,origin:{x,z}} of sites){
  assert.ok(reached[ix(x,z+7)],id)
  for(const dz of [-2,2])for(let dx=-112;dx<112;dx++){
   const j=ix(x+dx,z+dz)
   assert.equal(road[j],1,'lane gap at '+[x+dx,z+dz])
   assert.ok(reached[j],'blocked avenue at '+[x+dx,z+dz])
  }
  for(let dz=-192;dz<=0;dz++)assert.ok(reached[ix(x+101,z+dz)],'blocked cross street at '+[x+101,z+dz])
  const ids=p.objects.filter(o=>o.kind==='building'&&o.id.startsWith(id+'-')).map(o=>o.id)
  const check=await auditDistrict(scene,{ids})
  assert.deepEqual(check.issues,[])
  assert.equal(check.summary.pass,reference[id])
  assert.ok(check.complete)
 }
})

test('all eight frontages keep five wide footways, a full 11-block roadway and contained water',()=>{
 const {project:p,sites}=districtProject('all')
 const floor=new Map(),blocked=new Set(),lilies=[]
 const key=(x,z)=>x*1024+z
 design(p.objects,(x,y,z,s)=>{
  const column=key(x,z)
  if(y===p.ground)floor.set(column,s)
  if(y>p.ground&&y<=p.ground+3&&s!=='minecraft:air')blocked.add(column)
  if(s==='minecraft:lily_pad')lilies.push(column)
 },{...itemsBounds(p.objects),maxY:p.ground+3})
 const water='minecraft:water[level=0]'
 assert.ok(lilies.length>=16)
 for(const i of lilies)assert.equal(floor.get(i),water)
 for(const [i,state] of floor)if(state===water)for(const step of [1,-1,1024,-1024]){
  const shore=floor.get(i+step)
  assert.ok(shore&&shore!=='minecraft:air','gap at water edge '+i)
 }
 for(const {origin:{x,z},id} of sites){
  const pits=[0,0]
  for(let u=-112;u<=111;u++)for(let v=-12;v<=12;v++){
   const i=key(x+u,z+v)
   assert.ok(floor.has(i)&&floor.get(i)!=='minecraft:air',id+' missing paving at '+[u,v])
   if(Math.abs(v)===6){
    if(floor.get(i)==='minecraft:rooted_dirt')pits[Number(v>0)]++
   }else if(Math.abs(v)<=11)assert.ok(!blocked.has(i),id+' obstruction at '+[u,v])
  }
  assert.ok(pits.every(n=>n>=6),id+' missing avenue trees '+pits)
 }
})

// Ground contacts, setbacks and roof details can be hard to see from a
// thumbnail. Check the full occupied envelope of every block, not just doors.
for(const [key,n] of Object.entries(joined))test(key+' keeps all storeys, streets and main entrances usable',async()=>{
 const base=fresh()
 base.ground=origin.y
 const text=exercise(doc,origin,key==='convention'?undefined:key)
 const plan=proposal(text,base),report=reviewPlan(plan,base)
 assert.ok(report.valid,report.issues.join())
 assert.ok(report.generatedWrites<500000,'must also fit a single flat-world patch')
 const p={...base,objects:plan.objects}
 const buildings=p.objects.filter(o=>o.kind==='building')
 assert.equal(buildings.length,n)
 const b=itemsBounds(p.objects)
 assert.equal(b.minY,origin.y)
 assert.ok(b.maxY<=319)
 assert.ok(b.maxX-b.minX>=223&&b.maxZ-b.minZ>=191)
 const saved=serialize(p,initialView())
 assert.equal(serialize(parseProject(saved),initialView()),saved)
 for(const block of buildings){
  const audit=auditBuilding(block)
  assert.equal(audit.reachableFloors,block.floors,block.name)
  assert.deepEqual(audit.issues,[],block.name)
  const body={...bounds(block),maxY:block.y+5*block.floors-1}
  design(p.objects.filter(o=>o!==block),(x,y,z)=>assert.fail(block.name+' intersects '+[x,y,z]),body)
 }
 const district=await auditDistrict({project:p,index:new SceneIndex(p.objects)},{ids:buildings.map(b=>b.id),includePath:true})
 assert.deepEqual(district.issues,[])
 assert.equal(district.summary.pass,n)
 assert.ok(district.complete)
 const targets=district.buildings.map(({start})=>[start.x-origin.x,start.z-origin.z])
 if(key==='mill')for(const x of [-77,-19])for(const z of [-141,-81]){
  const lane=new Map()
  design(p.objects,(a,y,b,state)=>lane.set([a-origin.x,y-origin.y,b-origin.z].join(),state),{
   minX:origin.x+x-2,maxX:origin.x+x+2,minY:origin.y,maxY:origin.y+2,
   minZ:origin.z+z-31,maxZ:origin.z+z+7})
  for(let i=-2;i<=2;i++)for(let j=-31;j<=7;j++){
   assert.ok(lane.get([x+i,0,z+j].join()))
   for(const h of [1,2])assert.ok(!lane.has([x+i,h,z+j].join()))
  }
  targets.push([x,z-31])
 }
 walk(p.objects,targets)
 const streets=new Set(),sidewalks=new Set()
 const surface=(x,y,z)=>streets.add(x+','+z)
 surface.roadSurface=({kind,x,z})=>{if(kind==='sidewalk')sidewalks.add(x+','+z)}
 design(p.objects.filter(o=>o.kind==='road'),surface)
 for(const z of [0,-2,2])for(let x=-112;x<112;x++)assert.ok(streets.has([origin.x+x,origin.z+z].join()))
 for(let z=-192;z<=0;z++)assert.ok(streets.has([origin.x+101,origin.z+z].join()))
 design(p.objects.filter(o=>o.kind==='prefab'),(x,y,z,state)=>{
  if(y===origin.y&&sidewalks.has(x+','+z))assert.fail('sidewalk overpainted at '+[x-origin.x,z-origin.z,state])
  if(y<=origin.y||y>origin.y+3||!streets.has(x+','+z))return
  // The two outer road cells form a service strip. Check both sides
  // and all junctions separately from the 11 unobstructed traffic cells.
  assert.ok(Math.abs(z-origin.z)===6&&Math.abs(x-origin.x-101)>6&&
   /^minecraft:(?:(?:oak|jungle|dark_oak)_wood|calcite|polished_andesite|andesite_wall)/.test(state),
   'obstruction '+[x-origin.x,y-origin.y,z-origin.z,state])
 })
})
