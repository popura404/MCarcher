import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {bundle} from './bundle.mjs'

const {createSession,fresh,initialView,bounds,design,serialize,parseProject,archiveDelta,archiveSnapshot,
 proposal,exercise,presets,transformState,groupItems,groupRoot,groupBounds,changedItems,updateGroup,copyGroup,
 removeGroup,detachGroup,changedTiles,SceneIndex}=bundle(`
 export {createSession} from './mcp/session'
 export * from './src/model'
 export * from './src/assembly'
 export * from './src/archive'
 export {changedTiles} from './src/dirty'
 export {SceneIndex} from './src/spatial'
 export {presets} from './src/skill-presets'
 export {exercise} from './src/skills'
 export {proposal} from './src/planner'
 export {transformState} from './engine/states.ts'
`)
const doc=presets.find(d=>d.name==='china-millennium')
const frozen={example:readFileSync(new URL('./fixtures/cn-residence-v1.json',import.meta.url),'utf8')}
const origin={x:0,y:64,z:0}
const place=(d=doc,at=origin)=>proposal(exercise(d,at),fresh())
const scene=(d=doc,at=origin)=>({...fresh(),objects:place(d,at).objects})
const plan=(p,operations,area)=>proposal(JSON.stringify({operations}),p,area)
const edit=(p,set)=>({...p,objects:plan(p,[{type:'edit',id:p.objects[0].id,set}]).objects})
const save=p=>serialize(p,initialView())
const ids=p=>p.objects.map(o=>o.id)
function cells(items,clip){
 const result=new Map()
 design(items,(x,y,z,state)=>result.set([x,y,z].join(),state),clip)
 return result
}

test('design_schema keeps assembly guidance with the corresponding operation topics',async t=>{
 const session=await createSession({root:process.cwd()})
 t.after(()=>session.close())
 const signal=new AbortController().signal
 const rules=async topic=>(await session.call('design_schema',{topic},signal)).rules.join('\n')
 for(const topic of ['road','building','prefab','structure','edit']){
  const {operations}=await session.call('design_schema',{topic},signal)
  assert.deepEqual(operations.map(o=>o.type),[topic==='edit'?topic:topic+'.add'])
 }
 assert.match(await rules('building'),/cn-residence/)
 assert.match(await rules('building'),/switchback/)
 assert.match(await rules('edit'),/plinthHeight/)
 assert.match(await rules('edit'),/binding\.parentId/)
 assert.match(await rules('structure'),/boxes/)
 const road=await rules('road')
 assert.match(road,/lampSpacing/)
 assert.match(road,/sidewalkDetail/)
 assert.doesNotMatch(road,/cn-residence/)
})

test('A01 default is one operation, with exactly the original six-storey states per slot',()=>{
 const before=scene(frozen),{objects,notes,id}=place()
 const [root,front,east]=objects
 assert.equal(notes.length,1)
 assert.equal(id,root.id)
 assert.deepEqual(root.assembly,{recipe:'cn-residence',version:1,slots:{front:front.id,east:east.id}})
 assert.deepEqual(front.binding,{slot:'front',parentId:id})
 assert.deepEqual(east.binding,{slot:'east',parentId:id})
 assert.deepEqual([front,east].map(o=>cells([o]).size),[601,104])
 for(const [i,o] of objects.entries())assert.deepEqual(cells([o]),cells([before.objects[i]]))
 assert.deepEqual(cells(objects),cells(before.objects))
 assert.deepEqual(groupBounds(objects,east),{minX:-12,minY:64,minZ:-12,maxX:13,maxY:96,maxZ:3})
})

test('A02–03 shrink, save and reopen, then restore all 705 cells and their IDs',t=>{
 const original=scene(),p=parseProject(save(edit(original,{floors:3})))
 assert.deepEqual(ids(p),ids(original))
 assert.equal(bounds(p.objects[0]).maxY,81)
 const after=cells(p.objects.slice(1))
 const ys=[...after.keys()].map(key=>Number(key.split(',')[1]))
 assert.equal(Math.max(...ys),79)
 assert.equal(ys.filter(y=>y>81).length,0)
 for(const key of ['-6,79,1','13,79,-8'])assert.match(after.get(key),/^minecraft:smooth_stone_slab\[.*type=bottom/)
 assert.equal(after.get('0,67,1'),'minecraft:smooth_stone')
 for(const key of ['-6,91,2','10,85,1'])assert.equal(after.has(key),false)
 const back=edit(p,{floors:6})
 assert.deepEqual(ids(back),ids(original))
 for(const [i,o] of back.objects.entries())assert.deepEqual(cells([o]),cells([original.objects[i]]))
 t.diagnostic('Visible child cells: 705 → '+after.size+' → 705')
})

test('A04 every storey count is recalculated, preserving dormant overrides and alternating outdoor units',()=>{
 const eighth={use:'office',split:false,details:[[3,1,7,3,2,7,'minecraft:gold_block']]}
 const high=edit(scene(),{floors:8,floorPlans:{7:eighth}})
 const one=parseProject(save(edit(high,{floors:1})))
 const first=cells(one.objects.slice(1))
 assert.ok(![...first.values()].some(s=>s.includes('glass')||s.includes('iron_block')))
 assert.equal(first.has('-6,69,2'),false)
 assert.equal(Math.max(...one.objects.slice(1).map(o=>bounds(o).maxY)),69)
 const two=cells(edit(one,{floors:2}).objects.slice(1))
 assert.equal(two.get('-6,71,2'),'minecraft:light_blue_stained_glass')
 assert.equal(two.get('-10,70,1'),'minecraft:iron_block')
 assert.equal(two.has('10,75,1'),false)
 const back=edit(one,{floors:8})
 assert.deepEqual(back.objects[0].floorPlans[7],eighth)
 assert.deepEqual(cells(back.objects),cells(high.objects))
 const front=cells([back.objects[1]])
 assert.equal(front.has('-10,90,1'),false)
 assert.equal(front.get('10,95,1'),'minecraft:iron_block')
 assert.equal(front.get('-10,100,1'),'minecraft:iron_block')
 assert.equal(bounds(edit(one,{floors:48}).objects[2]).maxY,304)
})

test('A05 each rotation transforms the same world states once, including negative chunk seams',()=>{
 const original=scene(),local=cells(original.objects.slice(1))
 let p=original
 const x=-1624,z=-1613,y=73
 for(const rotation of [0,90,180,270,0]){
  p=edit(p,{x,y,z,rotation})
  assert.deepEqual(ids(p),ids(original))
  const expected=new Map()
  for(const [key,state] of local){
   const [a,b,c]=key.split(',').map(Number),u=a+12,v=c+12
   const [dx,dz]=[[u,v],[12-v,u],[24-u,12-v],[v,24-u]][rotation/90]
   expected.set([x+dx,y+b-64,z+dz].join(),transformState(state,rotation,false))
  }
  assert.deepEqual(cells(p.objects.slice(1)),expected)
  assert.equal(cells(p.objects,groupBounds(original.objects,original.objects[0])).size,0)
 }
 const dirty=changedTiles(original.objects,p.objects)
 assert.ok(dirty(0,0)&&dirty(-102,-100)&&!dirty(-50,-50))
 const clip={minX:x,maxX:x+24,minY:y,maxY:y+30,minZ:-1600,maxZ:-1585}
 const hits=new SceneIndex(p.objects).query(clip)
 assert.deepEqual(hits.map(o=>o.id),[p.objects[1].id])
 assert.deepEqual(cells(hits,clip),cells(p.objects,clip))
 assert.equal(cells(hits,clip).size,601)
})

test('A06 copies, lock and hide toggles, detachment and removal are atomic',()=>{
 const p=scene(),[root,front,east]=p.objects
 const copies=copyGroup(p,front),all={...p,objects:[...p.objects,...copies]}
 assert.equal(new Set(ids(all)).size,6)
 assert.deepEqual(groupItems(all.objects,copies[2]),copies)
 assert.equal(groupRoot(all.objects,copies[1]),copies[0])
 assert.deepEqual({...copies[0].assembly.slots},{front:copies[1].id,east:copies[2].id})
 const moved=updateGroup(all,{...copies[0],x:-859,floors:2})
 assert.deepEqual(changedItems(all.objects,moved),moved.slice(3))
 assert.deepEqual(removeGroup({...p,objects:moved},moved[3]),p.objects)
 const locked={...p,objects:updateGroup(p,{...root,locked:true})}
 assert.ok(locked.objects.every(o=>o.locked))
 assert.throws(()=>removeGroup(locked,locked.objects[0]),/锁定/)
 assert.throws(()=>detachGroup(locked,locked.objects[0]),/锁定/)
 assert.throws(()=>updateGroup(locked,{...locked.objects[0],locked:false,x:99}),/锁定/)
 const hidden={...p,objects:updateGroup(locked,{...locked.objects[0],hidden:true})}
 assert.equal(cells(hidden.objects).size,0)
 assert.ok(hidden.objects.every(o=>o.hidden&&o.locked))
 const unlocked={...p,objects:updateGroup(hidden,{...hidden.objects[0],locked:false})}
 const shown=updateGroup(unlocked,{...unlocked.objects[0],hidden:false})
 assert.ok(shown.every(o=>!o.hidden&&!o.locked))
 assert.deepEqual(cells(shown),cells(p.objects))
 assert.throws(()=>removeGroup(p,east),/detach_group/)
 assert.throws(()=>updateGroup(p,{...front,mirror:true}),/detach_group/)
 assert.throws(()=>plan(p,[{type:'edit',id:east.id,set:{z:99}}]),new RegExp(root.id))
 const detached={...p,objects:detachGroup(p,east)}
 assert.deepEqual(cells(detached.objects),cells(p.objects))
 assert.deepEqual(ids(detached),ids(p))
 assert.equal(detached.objects[1].template,front.template)
 assert.deepEqual(changedItems(detached.objects,edit(detached,{floors:1}).objects).map(o=>o.id),[root.id])
 assert.equal(JSON.parse(save(detached)).format,'mc-map-studio-1')
})

test('A07 old and new child bounds, locks, sizes and expanded budgets are checked before commit',()=>{
 const p=scene(),[root,front,east]=p.objects,prior=save(p)
 const change=set=>({type:'edit',id:root.id,set})
 const zone=x=>({id:'z',name:'仅落水管',minX:x,maxX:x,minY:65,maxY:65,minZ:-12,maxZ:-12})
 for(const x of [13,125]){
  const q={...p,zones:[zone(x)]}
  assert.throws(()=>plan(q,[change({x:100})]),/保护区/)
  assert.throws(()=>updateGroup(q,{...root,x:100}),/保护区/)
 }
 const area={...groupBounds(p.objects,root),maxX:12}
 assert.throws(()=>plan(p,[change({x:-13})],{...area,minX:-13}),/选区/)
 assert.throws(()=>edit(p,{x:29999959}),/超出世界边界|坐标超出范围/)
 assert.throws(()=>edit({...p,objects:[root,front,{...east,locked:true}]},{floors:3}),/锁定/)
 for(const set of [{width:27},{depth:15},{doorOffset:1},{style:'shop'}]){
  assert.throws(()=>plan(p,[change({floors:3}),change(set)]),/ASSEMBLY_UNSUPPORTED_EDIT/)
 }
 const [op]=JSON.parse(exercise(doc,origin)).operations
 const box={type:'structure.add',x:0,y:0,z:0,boxes:[[0,0,0,99,9,988,'minecraft:stone']]}
 assert.throws(()=>plan(p,[box,op]),/超过 100 万格/)
 assert.throws(()=>plan(p,Array(11).fill(op)),/展开后超过 32/)
 for(const assembly of [null,[],{...op.assembly,slots:root.assembly.slots},{...op.assembly,version:2},{...op.assembly,path:'x'}]){
  assert.throws(()=>plan(p,[{...op,assembly}]),/assembly|规则/)
 }
 assert.throws(()=>edit(p,{assembly:op.assembly}),/不支持字段/)
 assert.equal(save(p),prior)
 assert.ok(p.objects[0]===root&&p.objects[1]===front&&p.objects[2]===east)
})

test('A08 v1 remains static, v2 archive deltas round-trip and damaged links never reopen',()=>{
 const legacy=parseProject(save(scene(frozen)))
 assert.equal(legacy.format,'mc-map-studio-1')
 assert.deepEqual(changedItems(legacy.objects,edit(legacy,{floors:3}).objects).map(o=>o.id),[legacy.objects[0].id])
 const p=scene(),edited=edit(p,{rotation:270,floors:3})
 const snapshot=archiveSnapshot(undefined,structuredClone(archiveDelta(undefined,p)))
 const next=archiveSnapshot(snapshot,structuredClone(archiveDelta(p,edited)))
 const text=save(next),restored=parseProject(text)
 assert.equal(restored.format,'mc-map-studio-2')
 assert.deepEqual(ids(restored),ids(p))
 assert.deepEqual(cells(restored.objects),cells(edited.objects))
 assert.equal(save(restored),text)
 for(const damage of [
  p=>p.format='mc-map-studio-1',
  p=>p.objects.pop(),
  p=>delete p.objects[0].assembly,
  p=>p.objects[0].assembly.version=2,
  p=>p.objects[0].assembly.slots.front=p.objects[0].id,
  p=>p.objects[0].assembly.slots.east=p.objects[1].id,
  p=>p.objects[1].binding.slot='east',
  p=>p.objects[1].binding.parentId='other',
  p=>p.objects[1].manual=true,
  p=>p.objects[1].hidden=true,
  p=>p.objects[2].x++,
  p=>p.objects[2].rotation=0,
  p=>p.assets[0].palette[0]='minecraft:bricks'
 ]){
  const copy=JSON.parse(text)
  damage(copy)
  assert.throws(()=>parseProject(JSON.stringify(copy)),/联动/,String(damage))
 }
})

test('A12 all eighteen exercises survive save and reopen with the intended bindings',()=>{
 const variants=[undefined,...Object.keys(doc.variants)]
 assert.equal(variants.length,18)
 for(const variant of variants){
  const text=exercise(doc,{x:-43,y:64,z:101},variant)
  const p={...fresh(),objects:proposal(text,fresh()).objects}
  const restored=parseProject(save(p))
  const children=variant==='shop-house'?1:variant?0:2
  assert.equal(restored.format,children?'mc-map-studio-2':'mc-map-studio-1')
  assert.equal(restored.objects.filter(o=>o.binding).length,children)
  assert.deepEqual(ids(restored),ids(p))
  assert.equal(save(restored),save(p))
 }
})
