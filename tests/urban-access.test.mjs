import test from 'node:test'
import assert from 'node:assert/strict'
import {bundle} from './bundle.mjs'
import {flatSite,planningContext} from './fixtures/planning.mjs'

const {checkAccess,districtSpec,districtEntries,compileBoxes,makeRoad,makeBuilding,fresh}=bundle(`
 export {checkAccess} from './src/urban/access'
 export {districtSpec} from './src/urban/spec'
 export {districtEntries} from './src/district-audit'
 export {compileBoxes} from './src/structure'
 export {makeRoad,makeBuilding} from './engine/index.ts'
 export {fresh} from './src/model'
`)
const block=(id,x,y,z,X=x,Z=z)=>compileBoxes(id,{x:0,y:0,z:0},'围墙',
 [[x,y,z,X,y+1,Z,'minecraft:bricks']],{cells:0,writes:0,volume:0})
async function audit(site,items,options={}){
 const issues=[],before=structuredClone(site.project)
 const report=await checkAccess(planningContext(site),districtSpec(site.project,{area:site.area}),items,issues,options)
 assert.deepEqual(site.project,before)
 return {report,issues}
}
test('新增围墙堵住旧楼门外通路，入口本身仍畅通时也必须拒绝',async()=>{
 const s=flatSite()
 const baseline=await audit(s,[])
 assert.equal(baseline.report.passed,1)
 assert.equal(baseline.issues.length,0)
 const old=s.project.objects.find(o=>o.id===s.oldId)
 const {outside:p}=districtEntries(old)[0]
 const {report,issues}=await audit(s,[block('wall',p.x-2,p.y,p.z-24,p.x-2,p.z+24)])
 const b=report.buildings[0]
 assert.equal(b.openWidth,b.entryWidth)
 assert.notEqual(b.status,'pass')
 assert.ok(issues.some(i=>i.level==='error'&&i.id===s.oldId&&i.point))
})

test('仍可走通但装卸口变窄时拒绝候选，无入口元数据的投影另外提示',async()=>{
 const s=flatSite(),old=s.project.objects.find(o=>o.id===s.oldId)
 old.style='warehouse'
 const entries=districtEntries(old)
 assert.ok(entries.length>1)
 const {x,y,z}=entries[0].outside
 s.project.objects.push(block('warehouse-corner',50,65,20))
 const {report,issues}=await audit(s,[block('pillar',x,y,z)])
 assert.equal(report.buildings[0].status,'pass')
 assert.equal(report.notApplicable,1)
 assert.ok(issues.some(i=>i.code==='ENTRY_NARROWED'&&i.level==='error'))
 assert.ok(issues.some(i=>i.code==='NO_ENTRY_METADATA'&&i.level==='warning'))
})

test('没有人行道目标的新楼不能确认，查询半径之外的道路不能替代',async()=>{
 const site={project:fresh(),area:flatSite().area}
 const building=makeBuilding('home',0,64,0,{style:'residential',width:21,depth:21})
 const unused=makeRoad('far',[{x:-40,y:64,z:54},{x:40,y:64,z:54}])
 const {report,issues}=await audit(site,[unused,building])
 assert.equal(report.notApplicable,1)
 assert.ok(issues.some(i=>i.level==='error'&&i.id===building.id&&i.code==='NO_SIDEWALK_TARGET'))
})

test('分组巡检包括最后一栋及全部路径，进度事件可取消且不发布草稿',async()=>{
 const s={project:fresh(),area:{...flatSite().area,minX:-50,maxX:973}}
 const b=Array.from({length:33},(_,i)=>makeBuilding('b'+i,29*i,64,0,{width:21,depth:21,style:'residential'}))
 const street=makeRoad('street',[{x:-40,y:64,z:32},{x:970,y:64,z:32}])
 const progress=[]
 const {report,issues}=await audit(s,[street,...b],{onProgress:(_,n,total)=>progress.push([n,total])})
 assert.equal(report.checked,33)
 assert.equal(report.passed,33)
 assert.ok(report.buildings.every(i=>i.target&&i.path.length&&i.roadId==='street'))
 assert.deepEqual(issues,[])
 assert.deepEqual(progress.at(-1),[33,33])
 assert.ok(progress.length>=5)
 const controller=new AbortController()
 await assert.rejects(audit(s,[street,...b],{signal:controller.signal,onProgress:(_,n)=>{if(n>=8)controller.abort()}}),{name:'AbortError'})
 assert.deepEqual(s.project.objects,[])
})
