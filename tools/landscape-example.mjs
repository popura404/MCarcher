// All sites are synthetic. Never read a user world or overwrite a prior example.
import assert from 'node:assert/strict'
import {mkdir,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {gzipSync,gunzipSync} from 'node:zlib'
import {bundle} from '../tests/bundle.mjs'
import {context} from '../tests/fixtures/estate.mjs'
import {medianSite} from '../tests/fixtures/median.mjs'
import {parkSite} from '../tests/fixtures/park.mjs'
import {waterfrontSite} from '../tests/fixtures/waterfront.mjs'

const {serialize,parseProject,initialView,plantDigest,planDistrict,districtProject}=bundle(`
 export {serialize,parseProject,initialView} from './src/model'
 export {plantDigest} from './src/streets/plan'
 export {planDistrict} from './src/urban/plan'
 export {districtProject} from './src/urban/stage'
`)
const [dir,...extra]=process.argv.slice(2)
assert.equal(extra.length,0,'只需指定一个新目录')
const files=new Map()
const views={
 median:{x:0,y:67,z:0,zoom:8.2,angle:.2,pitch:.76},
 park:{x:0,y:67,z:3,zoom:12,angle:.37,pitch:.85},
 waterfront:{x:0,y:67,z:0,zoom:7.2,angle:.08,pitch:.85}
}
for(const site of [medianSite,parkSite,waterfrontSite]){
 const {project,area,landscape}=await site()
 const {kind}=landscape
 const c=await planDistrict(context(project),{area,landscape})
 assert.ok(c.ready,JSON.stringify(c.issues))
 const result=districtProject(project,c)
 assert.equal(result.world,undefined)
 const byId=new Map(result.objects.map(o=>[o.id,o]))
 for(const l of result.landscapes[0].links){
  const o=byId.get(l.id)
  o.id=l.id=l.key
  l.digest=plantDigest(o)
 }
 const data=gzipSync(serialize(result,{...initialView(),...views[kind]}))
 data[9]=10
 const p=parseProject(gunzipSync(data).toString('utf8'))
 const again=await planDistrict(context(p),{area,landscape})
 assert.ok(again.ready,JSON.stringify(again.issues))
 assert.equal(again.batches.length,0)
 assert.equal(again.landscape.removed.length,0)
 const {trees,shrubs,furniture,paths}=c.landscape
 console.log(kind,{trees,shrubs,furniture,paths})
 files.set(kind+'.mcs',data)
}
if(dir){
 await mkdir(dir)
 for(const [name,bytes] of files)await writeFile(join(dir,name),bytes,{flag:'wx'})
 console.log('已生成并重开验证 '+files.size+' 份工程')
}
