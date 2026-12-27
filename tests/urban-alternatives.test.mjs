import test from 'node:test'
import assert from 'node:assert/strict'
import {bundle} from './bundle.mjs'
import {flatSite,complexSite,planningContext} from './fixtures/planning.mjs'

const {planDistrict,replanDistrict,districtProject}=bundle(`
 export {planDistrict,replanDistrict} from './src/urban/plan'
 export {districtProject} from './src/urban/stage'
`)
const raw=({area,counts,seed,connections})=>({area,counts,seed,connections})

test('路网比较逐组复核复杂坡道，保持通行后优先减挖填，同代价择可建面积较大者',async()=>{
 const s=complexSite(),ctx=planningContext(s)
 const steps=[]
 const c=await planDistrict(ctx,raw(s),{onProgress:(stage,n)=>{if(stage==='比较备选路网')steps.push(n)}})
 assert.ok(c.ready)
 assert.deepEqual(steps,[1,2])
 assert.equal(c.alternatives.length,3)
 assert.equal(c.alternatives.filter(r=>r.selected).length,1)
 assert.ok(c.alternatives.every(r=>r.ready&&r.connected&&!r.missing&&r.passed===5&&!r.unresolved))
 const [first,...alternates]=c.alternatives
 const selected=c.alternatives.find(r=>r.selected)
 assert.ok(selected.earthwork<first.earthwork)
 assert.equal(selected.earthwork,c.construction.cut+c.construction.fill)
 for(const r of alternates)assert.ok(selected.earthwork<r.earthwork||selected.earthwork===r.earthwork&&selected.usable>=r.usable)
 const changed=structuredClone(c)
 changed.alternatives[0].selected=true
 assert.throws(()=>districtProject(s.project,changed),/变化/)
 const local=await replanDistrict(ctx,c,{lockLotIds:[c.lots.find(l=>l.buildingId).id]})
 assert.deepEqual(local.network,c.network)
 assert.deepEqual(local.items,c.items)
 assert.equal(local.alternatives,undefined)
})

test('东侧仓库缺口有改善，手动排除获选路网的地块不会把街道切回默认位置',async()=>{
 const s=flatSite(),ctx=planningContext(s)
 const spec={...raw(s),counts:{warehouse:22},zoning:{warehouse:'east'}}
 const c=await planDistrict(ctx,spec)
 assert.ok(c.ready)
 assert.ok(c.alternatives[0].missing>c.shortfall.warehouse)
 assert.equal(c.shortfall.warehouse,1)
 assert.equal(c.access.passed,22)
 const lot=c.lots.find(l=>l.status==='built')
 const retry=await planDistrict(ctx,{...spec,excludedLotIds:[lot.id]})
 assert.ok(retry.ready)
 assert.deepEqual(retry.network,c.network)
 assert.deepEqual(retry.alternatives,c.alternatives)
 assert.equal(retry.lots.find(l=>l.id===lot.id).status,'excluded')
 const bad=await planDistrict(ctx,{...raw(s),excludedLotIds:['removed-lot']})
 assert.ok(!bad.ready&&bad.issues.some(i=>i.code==='LOT_UNKNOWN'))
 assert.throws(()=>districtProject(s.project,bad),/未通过/)
})

test('比较后续路网时可取消，无工程写入，不在已满足且零挖填的平地上重复试算',async()=>{
 const s=flatSite(),ctx=planningContext(s),initial=structuredClone(s.project)
 const normal=await planDistrict(ctx,raw(s))
 assert.equal(normal.alternatives,undefined)
 const abort=new AbortController()
 await assert.rejects(planDistrict(ctx,{...raw(s),counts:{warehouse:22},zoning:{warehouse:'east'}},
  {signal:abort.signal,onProgress(stage,n){if(stage==='比较备选路网'&&n===2)abort.abort()}}),{name:'AbortError'})
 assert.deepEqual(s.project,initial)
})
