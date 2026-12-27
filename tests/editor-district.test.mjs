import test from 'node:test'
import assert from 'node:assert/strict'
import {bundle} from './bundle.mjs'
const {fresh,proposal,SceneIndex,auditDistrict,entryReview,districtCandidate}=bundle(`
 export {fresh} from './src/model'
 export {SceneIndex} from './src/spatial'
 export {proposal} from './src/planner'
 export {auditDistrict} from './src/district-audit'
 export {entryReview} from './src/district-plan'
 export {districtCandidate} from './src/district-candidate'
`)
const residence={type:'building.add',name:'梧桐里',style:'residential',x:-12,y:64,z:-12,width:25,depth:13,
 floors:6,assembly:{recipe:'cn-residence',version:1}}
const road={type:'road.add',points:[[-24,64,-50],[-24,64,50]],width:7,sidewalk:2,lamps:false}
const wall={type:'structure.add',x:-13,y:65,z:0,boxes:[[0,0,0,0,1,0,'minecraft:bricks']]}
const replay=(p,...operations)=>proposal(JSON.stringify({operations}),p).objects
function context(){
 const project=fresh()
 project.objects=replay(project,residence,road)
 const [root]=project.objects
 project.objects=replay(project,{type:'edit',id:root.id,set:{floors:3,rotation:90}})
 const vp={project,index:new SceneIndex(project.objects),restore(){assert.fail('used live project to restore candidate')},
  async readChunks(){assert.fail('unexpected world read')}}
 return {vp,project,ids:[root.assembly.slots.east]}
}

test('desktop candidate can block a rotated residence without altering the live index or draft',async()=>{
 const {vp,project,ids}=context()
 const start=await auditDistrict(vp,{ids})
 assert.equal(start.buildings[0].distance,6)
 const candidate=replay(project,wall),review=districtCandidate(vp,candidate)
 assert.notEqual(review.index,vp.index)
 const report=await entryReview(review,project.objects)
 assert.equal(report.errors,1)
 assert.deepEqual(report.affectedIds,[project.objects[0].id])
 assert.equal(report.issues[0].code,'ENTRY_BLOCKED')
 assert.equal(report.issues[0].blockerId,candidate.at(-1).id)
 assert.deepEqual(report.issues[0].at,{x:-13,y:65,z:0})
 assert.deepEqual(await auditDistrict(vp,{ids}),start)
 const restored=districtCandidate(vp,project.objects)
 assert.deepEqual(await auditDistrict(restored,{ids}),start)
})

test('desktop candidate uses its own hidden owners for history restoration on private chunks',()=>{
 const {vp,project}=context()
 vp.world={minY:-64,maxY:319,serial:1}
 const [root]=project.objects,air='minecraft:air',stone='minecraft:stone'
 project.patches=[{status:'applied',ids:[root.id],palette:[air,stone],changes:[[0,65,0,1,0,1,0]]}]
 const chunk=()=>({cx:0,cz:0,palette:[air,stone],sections:[{y:4,blocks:new Uint16Array(4096).fill(1)}],
  top:new Uint16Array(256),heights:new Int16Array(256),colors:new Uint32Array(256)})
 const visible=chunk(),hidden=chunk()
 districtCandidate(vp,project.objects).restore(visible)
 districtCandidate(vp,project.objects.map(o=>({...o,hidden:true}))).restore(hidden)
 assert.equal(visible.sections[0].blocks[256],0)
 assert.equal(hidden.sections[0].blocks[256],1)
})

test('desktop switched projects, refreshed worlds, original view and aborted reads invalidate the report',async()=>{
 for(const invalidate of [
  (vp,job)=>job.abort(),
  vp=>{vp.world={...vp.world,serial:12}},
  vp=>{vp.project=fresh()},
  vp=>{vp.original=true}
 ]){
  const {vp,project,ids}=context(),job=new AbortController()
  vp.world={minY:-64,maxY:319,serial:1}
  const read=Promise.withResolvers(),began=Promise.withResolvers()
  vp.readChunks=()=>{began.resolve();return read.promise}
  const pending=auditDistrict(districtCandidate(vp,replay(project,wall)),{ids},job.signal)
  await began.promise
  invalidate(vp,job)
  read.resolve([])
  await assert.rejects(pending,/aborted|改变|变化/)
 }
})
