import test from 'node:test'
import assert from 'node:assert/strict'
import {bundle} from './bundle.mjs'

const {installAdapters,propertyDisplay,propertyOptions,previewHint,materialIndex,namespaceTitle,findMaterials,materialContext}=bundle(`
 export {installAdapters,propertyDisplay,previewHint} from './world/adapters.cjs'
 export * from './src/material-search'
 export {findMaterials} from './src/agent-plan'
 export {materialContext} from './src/ai-context'
`)
const pack={
 format:'mcarcher-adapter-1',namespace:'civic',title:'市政设施',aliases:['市政包','Civic Kits'],
 keywords:{signal:['调度台'],unlisted:['备用调度台']},suggestions:{'导流带':['lane_guide']},
 variants:[{prefix:'signal',defaults:{mode:'auto'},
  repairHints:{'mode=stale':'mode=auto'},
  properties:{mode:{label:'工作状态',values:{auto:'自动',manual:'手动'}}}
 }]
}
const entry=id=>({id,properties:{},defaultState:id,blockEntity:false})
const signal={...entry('civic:signal'),properties:{mode:['auto','manual']},defaultState:'civic:signal[mode=manual]'}

test('a Forge-only catalog uses the same adapter search terms in picker and MCP without creating registrations',()=>{
 installAdapters([pack])
 const labels={'civic:signal':'Control','other:signal':'Control','civic:unlisted':'Auxiliary'}
 const project={catalog:{names:labels,blocks:[signal,entry('other:signal')],terms:{[signal.id]:['指示器']}}}
 const original=structuredClone(project)
 const find=(query,args={})=>findMaterials(project,labels,{query,...args})
 const index=materialIndex(),text=index.text(signal.id,labels[signal.id],project.catalog.terms[signal.id])
 assert.ok(!text.includes(pack.title))
 for(const term of ['市政设施','市政包','civic kits','调度台','指示器','市政包 调度台 指示器']){
  assert.ok(index.matches('civic',text,term.split(' ')))
  const result=find(term,{registeredOnly:true})
  assert.equal(result.total,1)
  assert.equal(result.matches[0].id,signal.id)
  assert.equal(result.matches[0].label,'Control')
  assert.equal(result.matches[0].defaultState,signal.defaultState)
 }
 assert.equal(find('调度台',{namespace:'other'}).total,0)
 assert.equal(find('备用调度台').matches[0].registered,false)
 assert.equal(namespaceTitle('minecraft'),'原版')
 assert.equal(namespaceTitle('civic'),pack.title)
 assert.equal(namespaceTitle('other'),'other')
 assert.deepEqual(project,original)
 installAdapters([])
 assert.equal(namespaceTitle('civic'),'civic')
 assert.equal(find('调度台').total,0)
 assert.equal(find('指示器').total,1)
})

test('variant display and old hint repairs are opt-in and scoped to their adapter',()=>{
 installAdapters([pack])
 const stale=id=>id+'[mode=stale]'
 assert.equal(propertyDisplay(signal.id,'mode').label,'工作状态')
 assert.equal(propertyDisplay(signal.id,'mode').values.manual,'手动')
 assert.deepEqual(propertyOptions(signal.id,'mode',['manual','unknown'],{},{}),
  {title:'工作状态',options:{manual:'手动 · manual',unknown:'unknown'}})
 assert.equal(previewHint(signal.id,stale(signal.id)),'civic:signal[mode=auto]')
 assert.equal(previewHint(signal.id,signal.defaultState),signal.defaultState)
 for(const id of ['other:signal','civic:control']){
  assert.equal(propertyDisplay(id,'mode'),undefined)
  assert.equal(previewHint(id,stale(id)),stale(id))
 }
 installAdapters([])
 assert.equal(propertyDisplay(signal.id,'mode'),undefined)
 assert.equal(previewHint(signal.id,stale(signal.id)),stale(signal.id))
})

test('MCP repairs stale project hints just like the model preview and still prefers Forge states',()=>{
 installAdapters([pack])
 const hints={[signal.id]:'civic:signal[mode=stale]'}
 const query=blocks=>findMaterials({catalog:{blocks,hints}},{[signal.id]:'Control'},{}).matches[0].defaultState
 assert.equal(query([]),'civic:signal[mode=auto]')
 assert.equal(query([signal]),signal.defaultState)
 assert.equal(hints[signal.id],'civic:signal[mode=stale]')
 installAdapters([])
 assert.equal(query([]),hints[signal.id])
})

test('AI material selection combines common terms and scoped families without exporting adapter data',()=>{
 installAdapters([pack])
 const unrelated=['other:lane_guide','civic:lane_guider','other:signal']
 const ids=[...Array.from({length:250},(_,i)=>'other:filler_'+i),...unrelated,
  'civic:lane_guide','civic:lane_guide_red','civic:lane_guide_private','other:road_fence_oak']
 const blocks=ids.map(entry).concat(signal)
 blocks.find(b=>b.id==='civic:lane_guide_private').blockEntity=true
 const labels=Object.fromEntries([...ids,signal.id,'civic:unlisted'].map(id=>[id,id]))
 const summary=()=>materialContext({catalog:{blocks}},labels,undefined,'导流带、护栏与备用调度台')
 const result=summary()
 assert.deepEqual(result.materials.slice(0,4),[signal.id,'civic:lane_guide','civic:lane_guide_red','other:road_fence_oak'])
 assert.equal(result.materialDefaults[signal.id],signal.defaultState)
 for(const id of [...unrelated,'civic:unlisted','civic:lane_guide_private'])assert.ok(!result.materials.includes(id))
 assert.doesNotMatch(JSON.stringify(result),/导流带|市政设施|调度台|Civic Kits/)
 installAdapters([])
 const plain=summary()
 assert.equal(plain.materials[0],'other:road_fence_oak')
 assert.ok(!plain.materials.includes('civic:lane_guide'))
})
