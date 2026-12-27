import test from 'node:test'
import assert from 'node:assert/strict'
import {bundle} from './bundle.mjs'

const {fresh,design,parseProject,serialize,initialView,bounds,proposal,reviewPlan,parseSkill,exercise,
 createSkills,readSkill,SceneIndex,auditDistrict,auditBuilding,itemsBounds,architectureLesson,presets}=bundle(`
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
 export {architectureLesson,presets} from './src/skill-presets'
`)
const name='china-districts',doc=presets.find(d=>d.name===name)
const origin={x:-149,y:71,z:247}
const reference={convention:12,electronics:16,workers:18,garden:16}

test('the opt-in district shelf serves ordinary, paged operations with no implicit file or code loading',()=>{
 assert.ok(architectureLesson(doc))
 assert.throws(()=>createSkills(process.cwd()).get(name),/未启用/)
 const shelf=createSkills(process.cwd(),[name])
 const [info]=shelf.list().skills
 assert.deepEqual(info.variants,Object.keys(reference).slice(1))
 assert.doesNotMatch(shelf.read({name}).markdown,/operations|mapstudio/)
 assert.deepEqual(parseSkill(doc.text),doc)
 for(const variant of [undefined,...info.variants]){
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

// Ground contacts, setbacks and roof details can be hard to see from a
// thumbnail. Check the full occupied envelope of every block, not just doors.
for(const [key,n] of Object.entries(reference))test(key+' keeps all storeys, streets and main entrances usable',async()=>{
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
 const streets=new Set()
 design(p.objects.filter(o=>o.kind==='road'),(x,y,z)=>streets.add(x+','+z))
 for(const z of [0,-2,2])for(let x=-112;x<112;x++)assert.ok(streets.has([origin.x+x,origin.z+z].join()))
 for(let z=-192;z<=0;z++)assert.ok(streets.has([origin.x+101,origin.z+z].join()))
 design(p.objects.filter(o=>o.kind==='prefab'),(x,y,z,state)=>{
  if(y<=origin.y||y>origin.y+3||!streets.has(x+','+z))return
  // The only low structures in the public right of way are median railings.
  assert.ok(z===origin.z&&y===origin.y+1&&/^minecraft:(iron_bars|polished_andesite)/.test(state),
   'obstruction '+[x-origin.x,y-origin.y,z-origin.z,state])
 })
})
