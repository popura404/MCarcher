// Standalone, synthetic projects. No runtime data, player files or absolute paths.
import assert from 'node:assert/strict'
import {mkdir,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {gzipSync,gunzipSync} from 'node:zlib'
import {bundle} from '../tests/bundle.mjs'
import {estateSite,context,stableExample} from '../tests/fixtures/estate.mjs'

const {serialize,parseProject,initialView,fresh,makeRoad,sidewalkProfiles,auditWalkWidth,plantDigest,
 planDistrict,replanDistrict,districtProject,savedEstates}=bundle(`
 export {serialize,parseProject,initialView,fresh} from './src/model'
 export {makeRoad,sidewalkProfiles} from './engine/index.ts'
 export {auditWalkWidth} from './src/streets/width'
 export {plantDigest} from './src/streets/plan'
 export {planDistrict,replanDistrict} from './src/urban/plan'
 export {districtProject} from './src/urban/stage'
 export {savedEstates} from './src/estate/spec'
`)
const [dir,...rest]=process.argv.slice(2)
assert.equal(rest.length,0,'只需指定一个新的输出目录')
const files=new Map()
function pack(key,p,view={}){
 assert.equal(p.world,undefined)
 const bytes=gzipSync(serialize(p,{...initialView(),zoom:6.7,angle:.3,pitch:.8,y:72,z:14,...view}))
 bytes[9]=10
 const result=parseProject(gunzipSync(bytes).toString('utf8'))
 files.set(key+'.mcs',bytes)
 return result
}
const ready=c=>{assert.ok(c.ready,JSON.stringify(c.issues));return c}
const preview=async(p,args)=>ready(await planDistrict(context(p),args))
async function revisit(p){
 const [{area,revisit}]=savedEstates(p)
 const c=await preview(p,{area,revisit})
 assert.equal(c.access.passed,6)
 return c
}

const {spec,project,road}=estateSite()
road.sidewalkProfile='estate'
road.sidewalkMaterial=sidewalkProfiles.estate.material
const court=stableExample(districtProject(project,await preview(project,spec)))
const area={...spec.area,minX:-80,maxX:80,minZ:-55,maxZ:85}
const street={roadId:road.id,density:85,spacing:9,seed:1997,clearWidth:3}
const green=await preview(court,{area,street})
const planted=districtProject(court,green)
const byId=new Map(planted.objects.map(o=>[o.id,o]))
for(const link of planted.streets[0].links){
 const o=byId.get(link.id)
 o.id=link.id=link.key
 link.digest=plantDigest(o)
}
const saved=pack('qingyin-green',planted)
const before=await revisit(saved)
const retry=await preview(saved,{area,street})
assert.equal(retry.batches.length,0)
const brick=await preview(saved,{area,street:{...street,paving:'bricks',pavingOnly:true}})
assert.deepEqual(brick.diff.changed,[road.id])
const paved=pack('qingyin-bricks',districtProject(saved,brick))
assert.deepEqual(paved.objects.slice(1),saved.objects.slice(1))
await revisit(paved)
const moved=ready(await replanDistrict(context(saved),before,{estate:{gateOffset:56}}))
const east=pack('qingyin-east',districtProject(saved,moved))
assert.equal((await revisit(east)).estate.record.target.x,8)
const {trees,shrubs,furniture,width}=green.street
console.log({trees,shrubs,furniture,clear:width.minimum,changed:moved.diff.changed.length,removed:moved.diff.removed.length})

const gallery=fresh('十种人行道')
for(const [i,p] of Object.values(sidewalkProfiles).entries()){
 const x=i<5?-60:60,z=i%5*40-80
 gallery.objects.push(makeRoad(p.id,[{x:x-37,y:64,z},{x:x+37,y:64,z}],{
  name:p.name+' · 单侧 '+p.width+' 格',sidewalkProfile:p.id,lamps:false}))
}
const atlas=pack('sidewalks',gallery,{zoom:3.2,mode:'map',x:0,z:0})
for(const o of atlas.objects)assert.equal(auditWalkWidth(atlas,o,sidewalkProfiles[o.id].clear).minimum,o.sidewalk)
if(dir){
 await mkdir(dir)
 for(const [name,bytes] of files)await writeFile(join(dir,name),bytes,{flag:'wx'})
 console.log('已生成并重开验证 '+files.size+' 份工程')
}
