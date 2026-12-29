// All inputs are synthetic. With no output directory this runs entirely in memory.
import assert from 'node:assert/strict'
import {mkdir,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {gzipSync,gunzipSync} from 'node:zlib'
import {bundle} from '../tests/bundle.mjs'
import {estateSite,context} from '../tests/fixtures/estate.mjs'

const {serialize,parseProject,initialView,planDistrict,replanDistrict,districtProject,savedEstates,objectDigest}=bundle(`
 export {serialize,parseProject,initialView} from './src/model'
 export {planDistrict,replanDistrict} from './src/urban/plan'
 export {districtProject} from './src/urban/stage'
 export {savedEstates} from './src/estate/spec'
 export {objectDigest} from './src/city/revisit'
`)
const [dir,...extra]=process.argv.slice(2)
assert.ok(!extra.length,'只需指定一个新的输出目录')
const files=new Map()
function pack(name,p,zoom){
 assert.equal(p.world,undefined)
 const bytes=gzipSync(serialize(p,{...initialView(),zoom,angle:.25,pitch:.93,y:71}))
 bytes[9]=10 // Use the same gzip OS byte as the world writer on every host.
 const saved=parseProject(gunzipSync(bytes).toString('utf8'))
 files.set(name+'.mcs',bytes)
 return saved
}

// Only for this one-courtyard example. Use the local keys as permanent
// object names so two builds produce identical archives, even after a move.
function stableExample(p){
 const [r]=p.estates
 const names=new Map(Object.entries(r.ids).map(([key,id])=>[id,key]))
 const key=id=>names.get(id)
 for(const o of p.objects)if(names.has(o.id))o.id=key(o.id)
 r.groups=r.groups.map(g=>g.map(key))
 r.wallIds=r.wallIds.map(key)
 r.pathIds=r.pathIds.map(key)
 r.ids=Object.fromEntries([...names.values()].map(k=>[k,k]))
 r.digests=p.objects.slice(1).map(objectDigest)
 return p
}
async function reopen(p){
 const [{area,revisit}]=savedEstates(p)
 const c=await planDistrict(context(p),{area,revisit})
 assert.ok(c.ready,JSON.stringify(c.issues))
 assert.equal(c.batches.length,0)
 return c
}
for(const n of [6,32]){
 const {ctx,project,spec}=estateSite(n)
 const zoom=n===6?6:2.8
 if(n===6)pack('site',project,zoom)
 const start=performance.now()
 const c=await planDistrict(ctx,spec)
 assert.ok(c.ready,JSON.stringify(c.issues))
 assert.equal(c.access.passed,n)
 const {stats}=c.estate.evidence
 console.log({homes:n,groups:c.estate.record.groups.map(g=>g.length),batches:c.batches.map(b=>b.ids.length),
  samples:stats.samples,writes:c.batches.reduce((s,b)=>s+b.writes,0),
  longest:Math.max(...c.access.buildings.map(b=>b.distance)),ms:Math.round(performance.now()-start),
  processPeakMiB:Math.ceil(process.resourceUsage().maxRSS/1024)})
 const saved=pack('qingyin-'+n,stableExample(districtProject(project,c)),zoom)
 const retry=await reopen(saved)
 if(n===6){
  const moved=await replanDistrict(context(saved),retry,{estate:{gateOffset:56}})
  assert.ok(moved.ready,JSON.stringify(moved.issues))
  assert.deepEqual(moved.diff.changed,['wall-south','path-gate'])
  const after=await reopen(pack('qingyin-6-east',districtProject(saved,moved),zoom))
  assert.equal(after.estate.record.target.x,8)
 }
}
if(dir){
 await mkdir(dir)
 for(const [name,bytes] of files)await writeFile(join(dir,name),bytes,{flag:'wx'})
 console.log('已生成并复核 '+files.size+' 份工程')
}
