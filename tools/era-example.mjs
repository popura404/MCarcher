// Only synthetic fixtures. Stable example IDs keep archives comparable
// without changing the identifier policy of real editor projects.
import assert from 'node:assert/strict'
import {mkdir,writeFile} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'
import {join} from 'node:path'
import {gzipSync,gunzipSync} from 'node:zlib'
import {readPack,manifestZip} from '../world/pack-files.cjs'
import {bundle} from '../tests/bundle.mjs'
import {context,estateSite,stableExample} from '../tests/fixtures/estate.mjs'
import {infillSite,stableDistrict} from '../tests/fixtures/infill.mjs'

const {setPacks,planDistrict,districtProject,eraNames,initialView,serialize,parseProject}=bundle(`
 export {setPacks} from './world/packs.cjs'
 export {planDistrict} from './src/urban/plan'
 export {districtProject} from './src/urban/stage'
 export {eraNames} from './src/estate/spec'
 export {initialView,serialize,parseProject} from './src/model'
`)
const [dir,...extra]=process.argv.slice(2)
assert.equal(extra.length,0,'只需指定一个新目录')
const pack=await readPack(fileURLToPath(new URL('../tests/fixtures/estate-pack/',import.meta.url)))
const files=new Map([['qingyin-residential.zip',manifestZip(pack.manifest)]])
setPacks([{...pack,origin:'local',enabled:true}])
const ready=c=>{assert.ok(c.ready,JSON.stringify(c.issues));return c}
async function archive(name,p,view){
 assert.ok(!p.world)
 const data=gzipSync(serialize(p,{...initialView(),...view}))
 data[9]=10
 const result=parseProject(gunzipSync(data).toString('utf8'))
 for(const r of result.estates??[]){
  const c=ready(await planDistrict(context(result),{area:r.spec.area,revisit:r.groups[0][0]}))
  assert.equal(c.batches.length,0)
 }
 for(const r of result.landscapes??[]){
  const c=ready(await planDistrict(context(result),{area:r.area,landscape:r.spec}))
  assert.equal(c.batches.length,0)
 }
 files.set(name+'.mcs',data)
}
for(const era of [...Object.keys(eraNames),'pack']){
 const {project,spec,ctx}=estateSite()
 project.name=era==='pack'?'青荫里 · 单位院':eraNames[era]
 const style=era==='pack'?{generator:{ref:'qingyin-residential/work-unit-1990s@1'}}:{era}
 const c=ready(await planDistrict(ctx,{area:spec.area,estate:{...spec.estate,...style}}))
 const p=stableExample(districtProject(project,c))
 await archive(era,p,{x:0,y:era==='tower'?88:77,z:4,zoom:era==='tower'?6.2:7.4,angle:.43,pitch:.66})
 console.log(project.name,c.placed.residential,'栋 · 净距',c.estate.metrics.minGap,'格 · 可达',c.access.passed)
}
const {project,ctx,spec}=infillSite()
const fill=ready(await planDistrict(ctx,spec))
const p=districtProject(project,fill)
stableDistrict(p,fill.items)
await archive('infill',p,{x:0,y:76,z:0,zoom:3.9,angle:.18,pitch:.83})
console.log(project.name,fill.fill.estimate)
if(dir){
 await mkdir(dir)
 for(const [name,bytes] of files)await writeFile(join(dir,name),bytes,{flag:'wx'})
 console.log('已生成 1 份建筑包和 7 份可编辑工程，重开复验通过')
}
