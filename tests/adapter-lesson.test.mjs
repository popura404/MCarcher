import test from 'node:test'
import assert from 'node:assert/strict'
import editor from '../mcp/editor-tools.cjs'
import {bundle} from './bundle.mjs'

const {installAdapters,lessonScene,roadLesson,parseSkill,modLabel,matchesSkill,sampleScene,
 architectureLesson,roadExercise,presets,planText,proposal,fresh,checkRoadLesson,trial,baseBlocks,
 checkDesign,resetDesignCheck,validateCatalogData}=bundle(`
 export {installAdapters,lessonScene,roadLesson} from './world/adapters.cjs'
 export {parseSkill,modLabel} from './src/skills'
 export {matchesSkill} from './src/skill-access'
 export {sampleScene,architectureLesson,roadExercise,presets} from './src/skill-presets'
 export {checkRoadLesson} from './src/road-lesson'
 export {planText,trial} from './src/agent-plan'
 export {checkDesign,resetDesignCheck} from './src/agent-check'
 export {proposal} from './src/planner'
 export {fresh} from './src/model'
 export {baseBlocks} from './src/registry'
 export {validateCatalogData} from './src/catalog-data'
`)

const rule={name:'harbor-road',surfaceLabel:'石板',asphalt:'harbor:paving',stripe:'harbor:crossing',center:'harbor:divider',
 arrow:'harbor:direction',fence:'harbor:rail',sidewalk:['harbor:curb'],position:'joint',facing:'side'}
const pack={format:'mcarcher-adapter-1',namespace:'harbor',title:'港湾路材',aliases:['滨海铺装'],
 lessons:[{name:rule.name,example:'临港大道.mcs',requires:[rule.asphalt]},
  {name:'harbor-station',example:'车站.mcs',requires:['harbor:tiles'],architecture:true}],
 roadLessons:[rule]}
const guide=(name,mod='harbor',body='填入材料')=>parseSkill([
 '---','name: '+name,'description: 练习','metadata:','  mapstudio-mods: '+mod,'---',body
].join('\n'))

test('each bundled scene declares its own materials and copies cannot claim its adapter',()=>{
 const docs=presets.filter(sampleScene)
 assert.deepEqual(docs.map(d=>d.name).sort(),['bus-stop','doomsday-interiors','yuushya-facades','yuushya-roads'])
 for(const doc of docs){
  const scene=lessonScene(doc.name)
  assert.ok(scene.requires.length)
  for(const id of scene.requires){
   assert.ok(doc.mods.includes(id.split(':')[0]))
   assert.ok(doc.example.includes(id))
  }
  assert.equal(architectureLesson(doc),!!scene.architecture)
  const copy=parseSkill(doc.text)
  assert.ok(!sampleScene(copy)&&!architectureLesson(copy)&&!roadExercise(copy))
 }
 assert.equal(roadLesson().name,'yuushya-roads')
 assert.deepEqual(lessonScene('doomsday-interiors').requires,['doomsday_decoration:classroomdesk'])
})

test('a local adapter can opt a declared lesson into its own example, search and audit',()=>{
 const doc=guide(rule.name)
 assert.ok(!sampleScene(doc)&&!roadExercise(doc))
 installAdapters([pack])
 assert.ok(sampleScene(doc)&&roadExercise(doc))
 assert.ok(!architectureLesson(doc))
 assert.ok(architectureLesson(guide('harbor-station')))
 assert.equal(lessonScene(doc.name).example,'临港大道.mcs')
 assert.equal(modLabel(doc),'港湾路材')
 assert.ok(matchesSkill(doc,'滨海铺装','','harbor'))
 for(const other of [guide(rule.name,'other'),guide('generic')]){
  assert.ok(!sampleScene(other)&&!roadExercise(other))
 }
 installAdapters([])
 assert.ok(!sampleScene(doc)&&!roadExercise(doc))
 assert.equal(modLabel(doc),'harbor')
 assert.ok(!matchesSkill(doc,'滨海铺装','','harbor'))
 assert.ok(presets.every(p=>!sampleScene(p)))
 assert.ok(architectureLesson(presets.find(p=>p.name==='building-design')))
})

function practice(){
 const point=(x,z,state)=>[x,1,z,x,1,z,state]
 const operations=[
  {type:'road.add',points:[[-16,0,0],[16,0,0]],width:7,sidewalk:2,lamps:false,
   material:rule.asphalt,markings:true,markingMaterial:rule.center,sidewalkMaterial:rule.sidewalk[0]},
  {type:'structure.add',x:0,y:0,z:0,boxes:[
   ...[-3,-1,1,3].map(z=>[-1,0,z,1,0,z,rule.stripe]),
   point(7,-2,rule.arrow+'[side=west]'),point(-7,2,rule.arrow+'[side=east]'),
   point(-9,-4,rule.fence+'[side=south,joint=right]'),point(-8,-4,rule.fence+'[side=south,joint=left]'),
   point(8,4,rule.fence+'[side=north,joint=none]')
  ]}
 ]
 const body='~~~mapstudio\n'+JSON.stringify({anchor:'center',operations})+'\n~~~'
 const doc=guide(rule.name,'harbor',body)
 const args={exercise:doc.name,origin:{x:-20,y:72,z:8}}
 assert.throws(()=>planText(args,[]),/分享/)
 const text=planText(args,[doc])
 function entry(id,properties={}){
  const props=Object.keys(properties).sort().map(k=>k+'='+properties[k][0])
  return {id,properties,blockEntity:false,defaultState:id+(props.length?'['+props.join(',')+']':'')}
 }
 const side=['north','south','east','west']
 const blocks=[entry(rule.asphalt),entry(rule.stripe),entry(rule.center),entry(rule.sidewalk[0]),
  entry(rule.arrow,{side}),entry(rule.fence,{side,joint:['none','left','middle','right']})]
 const names=Object.fromEntries(blocks.map(b=>[b.id,b.id]))
 const project={...fresh(),catalog:{blocks:[...baseBlocks,...blocks],names}}
 validateCatalogData(project.catalog)
 return {text,names,project}
}

test('named road inspections use custom IDs, center line, facing and guardrail join keys',()=>{
 const schema=editor.tools.find(t=>t.name==='check_road_lesson').inputSchema
 assert.equal(schema.properties.lesson.type,'string')
 assert.deepEqual(schema.required,[])
 const {text,names,project}=practice()
 const draft=s=>proposal(s,project,undefined,names).objects
 const items=draft(text),before=structuredClone(items)
 const wrong={...rule,name:'harbor-other',asphalt:'harbor:inlay'}
 installAdapters([{...pack,roadLessons:[wrong,rule]}])
 assert.ok(!checkRoadLesson(items)[0].pass)
 const checks=checkRoadLesson(items,'',rule.name)
 assert.equal(checks.length,5)
 assert.ok(checks.every(c=>c.pass),JSON.stringify(checks))
 assert.match(checks[0].title,/石板/)
 assert.deepEqual(items,before)
 assert.deepEqual(trial(text,project,undefined,names,rule.name).checks,checks)
 assert.equal(trial(text,project,undefined,names).checks,undefined)
 const missing=trial(text,fresh(),undefined,names,rule.name)
 assert.equal(missing.valid,false)
 assert.ok(missing.issues.some(reason=>reason.includes(rule.asphalt)))
 assert.match(checkRoadLesson(items,'','absent')[0].detail,/编号/)
 const wrongJoin=draft(text.replace('joint=right','joint=none'))
 assert.match(checkRoadLesson(wrongJoin,'',rule.name).at(-1).detail,/joint=right/)
 assert.match(checkRoadLesson(draft(text.replace('side=west','side=east')),'',rule.name)[2].detail,/朝西/)
 installAdapters([])
 assert.equal(checkRoadLesson(items)[0].pass,false)
 assert.equal(checkRoadLesson(items,'',rule.name)[0].pass,false)
})

test('non-standard facing and rail connection values are matched by rule only',()=>{
 const directions={north:'n',south:'s',east:'e',west:'w'}
 const joins={left:'start',middle:'through',right:'end',none:'single'}
 const alt={...rule,name:'harbor-alt',joins,directions}
 installAdapters([{...pack,roadLessons:[rule,alt]}])
 const {text,names,project}=practice()
 const translate=s=>s.replace(/side=([a-z]+)/g,(_,k)=>'side='+directions[k])
  .replace(/joint=([a-z]+)/g,(_,k)=>'joint='+joins[k])
 for(const block of project.catalog.blocks){
  if(block.id!==rule.arrow&&block.id!==rule.fence)continue
  block.defaultState=translate(block.defaultState)
  block.properties.side=Object.values(directions)
  if(block.id===rule.fence)block.properties.joint=Object.values(joins)
 }
 validateCatalogData(project.catalog)
 const translated=translate(text)
 const report=trial(translated,project,undefined,names,alt.name)
 assert.equal(report.valid,true)
 assert.ok(report.checks.every(c=>c.pass))
 assert.ok(trial(translated,project,undefined,names,rule.name).checks.some(c=>!c.pass))
 const bad=trial(translated.replace('joint=end','joint=start'),project,undefined,names,alt.name)
 assert.match(bad.checks.at(-1).detail,/joint=end/)
})

test('desktop validation passes the chosen adapter through the isolated worker, including removal',async t=>{
 // Load a separate worker bundle with its own stock rules. Messages use
 // structured cloning, just as the desktop validation worker does.
 const saved={Worker:globalThis.Worker,self:globalThis.self,postMessage:globalThis.postMessage}
 t.after(()=>{
  resetDesignCheck()
  for(const [k,v] of Object.entries(saved)){
   if(v===undefined)delete globalThis[k]
   else globalThis[k]=v
  }
 })
 globalThis.self={}
 bundle("import './src/agent-check-worker.ts'")
 const receive=globalThis.self.onmessage
 globalThis.Worker=class {
  constructor(name){assert.equal(name,'agent-check-worker.js')}
  postMessage(message){
   globalThis.postMessage=result=>this.onmessage({data:structuredClone(result)})
   receive({data:structuredClone(message)})
  }
  terminate(){}
 }
 const {text,names,project}=practice()
 const check=()=>checkDesign(text,project,undefined,names,rule.name)
 installAdapters([pack])
 const report=await check()
 assert.equal(report.valid,true)
 assert.equal(report.checks.length,5)
 assert.ok(report.checks.every(c=>c.pass))
 installAdapters([])
 const next=await check()
 assert.equal(next.valid,true)
 assert.equal(next.checks.length,1)
 assert.equal(next.checks[0].pass,false)
 assert.equal(project.objects.length,0)
})
