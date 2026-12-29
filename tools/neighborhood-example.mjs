// Synthetic acceptance cases. No directory argument means no disk writes.
import assert from 'node:assert/strict'
import {mkdir,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {gzipSync,gunzipSync} from 'node:zlib'
import {bundle} from '../tests/bundle.mjs'
import {estateSite,context,stableExample} from '../tests/fixtures/estate.mjs'
import {stableDistrict} from '../tests/fixtures/infill.mjs'
import {fourGates,crossing,blockedCourt} from '../tests/fixtures/neighborhood.mjs'
import {waterfrontSite} from '../tests/fixtures/waterfront.mjs'
import {streetscapeScene} from './streetscape-qa.cjs'

const {planDistrict,replanDistrict,districtProject,serialize,initialView,parseProject}=bundle(`
 export {planDistrict,replanDistrict} from './src/urban/plan'
 export {districtProject} from './src/urban/stage'
 export {serialize,initialView,parseProject} from './src/model'
`)
const [dir,...extra]=process.argv.slice(2)
assert.ok(!extra.length,'只需指定一个新的输出目录')
const files=new Map(),view={x:0,y:77,z:2,zoom:7,angle:.32,pitch:.77}
const ready=c=>{assert.ok(c.ready,JSON.stringify(c.issues));return c}
function archive(name,project,camera=view){
 assert.ok(!project.world)
 const data=gzipSync(serialize(project,{...initialView(),...camera}))
 data[9]=10
 files.set(name+'.mcs',data)
 return parseProject(gunzipSync(data).toString('utf8'))
}
function revisit(p,r=p.estates[0]){
 return planDistrict(context(p),{area:r.spec.area,revisit:r.groups[0][0]})
}
async function save(name,p,c,camera){
 ready(c)
 const existing=new Set(p.objects.map(o=>o.id))
 const saved=archive(name,stableDistrict(districtProject(p,c),c.items.filter(o=>!existing.has(o.id))),camera)
 for(const r of saved.estates??[])assert.equal(ready(await revisit(saved,r)).batches.length,0)
 for(const r of saved.landscapes??[]){
  const next=ready(await planDistrict(context(saved),{area:r.area,landscape:r.spec}))
  assert.equal(next.batches.length,0)
 }
 if(c.spec.street){
  const next=ready(await planDistrict(context(saved),c.spec))
  assert.equal(next.batches.length,0)
 }
 console.log(name,'·',saved.objects.length,'个对象，重开复核通过')
}
for(const name of ['four-gates','open','crossing']){
 const {project,spec,ctx}=name==='crossing'?crossing():fourGates()
 if(name==='open'){
  project.name='青荫里 · 开放绿篱'
  spec.estate.wall={style:'openHedge'}
 }
 const c=ready(await planDistrict(ctx,spec))
 assert.equal(c.access.passed,name==='crossing'?16:6)
 await save(name,project,c,name==='crossing'?{...view,zoom:3.4,pitch:.84}:view)
}
const site=estateSite()
const six=stableExample(districtProject(site.project,ready(await planDistrict(site.ctx,site.spec))))
six.name='青荫里 · 原址增至九栋'
await save('resized',six,await replanDistrict(context(six),ready(await revisit(six)),{estate:{count:9}}))

const {project,area,street,view:close}=await streetscapeScene()
await save('shelter',project,await planDistrict(context(project),{area,street}),close)
const bank=await waterfrontSite()
const landscape={...bank.landscape,railing:true,heightRange:[9,9],crownRadius:3,coveragePercent:10,allowCanopyOverWalk:false}
await save('waterfront',bank.project,await planDistrict(context(bank.project),{area:bank.area,landscape}),{...view,y:68,zoom:10})

const failed=await revisit(archive('blocked',await blockedCourt()))
assert.equal(failed.ready,false)
const cause=failed.issues.find(i=>i.level==='error'&&i.point)
assert.deepEqual(cause?.point,{x:-3,y:65,z:35})
console.log('blocked · 按预期禁止确认',cause.message)
if(dir){
 await mkdir(dir)
 for(const [name,data] of files)await writeFile(join(dir,name),data,{flag:'wx'})
}
