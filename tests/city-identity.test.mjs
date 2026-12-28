import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {gunzipSync} from 'node:zlib'
import {bundle} from './bundle.mjs'
import {citySite,planningContext} from './fixtures/city.mjs'

const {serialize,parseProject,initialView,planDistrict,replanDistrict,districtProject,savedCities,forecast,affectedIds}=bundle(`
 export {initialView,parseProject,serialize} from './src/model'
 export {planDistrict,replanDistrict} from './src/urban/plan'
 export {districtProject} from './src/urban/stage'
 export {savedCities} from './src/city/revisit'
 export {forecast} from './src/planning/impact'
 export {affectedIds} from './src/city/dependencies'
`)
const open=()=>parseProject(gunzipSync(readFileSync(new URL('../docs/examples/v0.9-city.mcs',import.meta.url))).toString('utf8'))
const saved=p=>parseProject(serialize(p,initialView()))
const ctx=project=>planningContext({project})
function ready(c){
 assert.equal(c.ready,true,JSON.stringify(c.issues.filter(q=>q.level==='error').slice(0,2)))
 return c
}
test('已删图层的历史编号不转给另一个街区，新增街区仍能独立续编',async()=>{
 const p=open(),first=savedCities(p)[0]
 p.objects=p.objects.filter(o=>o.id!==first.revisit)
 const shift=768
 const move=q=>({...q,x:q.x+shift})
 const box=a=>({...a,minX:a.minX+shift,maxX:a.maxX+shift})
 const {project,spec}=citySite()
 for(const o of project.objects){
  o.id='B-'+o.id
  if(o.kind==='road')o.points=o.points.map(move)
  else o.x+=shift
  p.objects.push(o)
 }
 for(const b of project.zones)p.zones.push({...box(b),id:'B-'+b.id})
 spec.area=box(spec.area)
 spec.connections=spec.connections.map(q=>({...move(q),roadId:'B-'+q.roadId}))
 spec.keepIds=['B-old-building']
 const trial=ready(await planDistrict(ctx(p),spec))
 const next=saved(districtProject(p,trial))
 const [a,b]=savedCities(next)
 assert.equal(a.revisit,first.revisit)
 assert.notEqual(a.revisit,b.revisit)
 const ids=next.cityPlans.flatMap(q=>q.links.map(l=>l.id))
 assert.equal(ids.length,new Set(ids).size)
 const {area,revisit}=b
 const verified=ready(await planDistrict(ctx(next),{area,revisit}))
 assert.deepEqual(verified.diff.changed,[])
 assert.equal(verified.diff.retained.length,b.objects)
 const updated=saved(districtProject(next,verified))
 assert.deepEqual(updated.objects,next.objects)
 assert.deepEqual(updated.cityPlans[0],p.cityPlans[0])
 await assert.rejects(planDistrict(ctx(next),{area:first.area,revisit:first.revisit}),/已删除/)
})
test('修改局部布局种子不重种全城树木，重勘保持景观种子和新布局',async()=>{
 const p=open(),{area,revisit}=savedCities(p)[0]
 const c=ready(await planDistrict(ctx(p),{area,revisit}))
 const edit={uses:['residential'],area:{...area,minX:0},seed:2089}
 const before=forecast(c,edit)
 assert.ok(before.all.length&&before.outside.length&&before.routes>0)
 const d=ready(await replanDistrict(ctx(p),c,edit))
 assert.equal(d.spec.seed,2089)
 assert.equal(d.layoutDefaults.seed,1997)
 assert.deepEqual(d.items.filter(o=>o.kind==='terrain'),c.items.filter(o=>o.kind==='terrain'))
 const next=saved(districtProject(p,d))
 const again=ready(await planDistrict(ctx(next),{area,revisit}))
 assert.deepEqual(again.diff.changed,[])
 assert.equal(again.items.length,d.items.length)
})
test('逆序依赖和转向循环可完整追溯，重复认领的历史记录无法保存',()=>{
 const links=[
  {id:'decoration',needs:['home']},
  {id:'home',needs:['avenue']},
  {id:'avenue',needs:['bridge']},
  {id:'bridge',needs:['avenue','bank']},
  {id:'unrelated',needs:[]}
 ]
 assert.deepEqual(affectedIds(links,new Set(['bank'])),['bank','bridge','avenue','home','decoration'])
 const p=open()
 p.cityPlans.push(structuredClone(p.cityPlans[0]))
 assert.throws(()=>saved(p),/依赖记录无效/)
})
