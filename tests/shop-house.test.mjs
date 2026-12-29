import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {temporary} from '../world/test/fixtures.cjs'
import {createFlatWorld} from '../world/new-world.cjs'
import {openWorld,blockAt} from '../world/index.cjs'
import {bundle} from './bundle.mjs'

const {Site,shopHouse,shopUnit,shopDoorOffsets,lobbyDoorOffset,fresh,design,proposal,serialize,
 initialView,parseProject,updateGroup,copyGroup,removeGroup,detachGroup,groupItems,groupBounds,
 fileFeatures,requiresNewFile,compile,stateResolver,groundBlock,verifyHistory}=bundle(`
 export {Site} from './src/districts/site'
 export {shopUnit} from './src/districts/shaded'
 export * from './src/districts/shaded-buildings'
 export * from './src/model'
 export * from './src/assembly'
 export {fileFeatures,requiresNewFile} from './src/assembly-data'
 export {proposal} from './src/planner'
 export {compile} from './src/compile-worker'
 export {stateResolver} from './src/registry'
 export {groundBlock} from './src/eyedropper'
 export {verifyHistory} from './src/verify'
`)
const plan=(p,operations)=>proposal(JSON.stringify({operations}),p)
const scene=ops=>({...fresh(),objects:plan(fresh(),ops).objects})
const save=p=>serialize(p,initialView())
const reopen=p=>parseProject(save(p))
const edit=(p,set)=>({...p,objects:plan(p,[{type:'edit',id:p.objects[0].id,set}]).objects})
const desktop=(p,set)=>({...p,objects:updateGroup(p,{...p.objects[0],...set})})
const ids=p=>p.objects.map(o=>o.id)
const op={...shopUnit().operations()[0],y:64}
function reference(n,rotation=0,x=0,z=0){
 const s=new Site()
 shopHouse(s,x,z,rotation,n,0)
 return scene(s.operations().map(o=>({...o,y:o.y+64})))
}
function cells(objects,clip){
 const m=new Map()
 design(objects,(x,y,z,state)=>m.set([x,y,z].join(),state),clip)
 return m
}
const solid=objects=>[...cells(objects)].filter(([,v])=>v!=='minecraft:air')

test('S01–03 one operation preserves the original finished scene and refills new storeys',()=>{
 const six=scene([op]),[root,front]=six.objects
 assert.equal(shopUnit().operations().length,1)
 assert.deepEqual(root.assembly,{recipe:'shop-house',version:1,slots:{front:front.id}})
 assert.deepEqual(front.binding,{parentId:root.id,slot:'front'})
 assert.notEqual(root.floorPlans[1].details,root.floorPlans[2].details)
 assert.notEqual(root.floorPlans[1].details[0],root.floorPlans[2].details[0])
 const three=reopen(edit(six,{floors:3})),seven=edit(three,{floors:7})
 assert.equal(three.format,'mc-map-studio-2')
 assert.deepEqual(ids(three),ids(six))
 assert.deepEqual(ids(seven),ids(six))
 assert.deepEqual(cells(edit(three,{floors:6}).objects),cells(six.objects))
 assert.deepEqual(cells(edit(six,{floors:7}).objects),cells(seven.objects))
 assert.deepEqual(cells(desktop(three,{floors:7}).objects),cells(seven.objects))
 assert.equal(solid([seven.objects[0]]).length,6158)
 // Frozen visible states guard the drawing code shared by both generators.
 for(const [p,n,count,digest] of [
  [three,3,3354,'38b60118c67abfad3406651935cbaa6b7fe33fa67bcc814aea9a7ac7e919155b'],
  [six,6,6179,'d955363f895de87f406dc3b0e71ecb9f76aca0d16d08833766be346558f4fc87'],
  [seven,7,7112,'eef75c44814f3bacb6504c39005595691396c1661212750e9024a9a5f5f7080e']
 ]){
  assert.deepEqual(cells(p.objects),cells(reference(n).objects))
  const states=solid(p.objects).sort(([a],[b])=>a<b?-1:a>b?1:0)
  assert.equal(states.length,count)
  assert.equal(createHash('sha256').update(JSON.stringify(states)).digest('hex'),digest)
 }
})

test('S04 dormant plans, deliberate resets and explicit empty details survive a round trip',()=>{
 const custom=[[2,1,3,2,2,3,'minecraft:gold_block']]
 const six=edit(scene([op]),{floorPlans:{4:{details:custom}},resetFloors:[5]})
 const three=reopen(edit(six,{floors:3}))
 const next=edit(three,{floors:7,floorRanges:[{from:6,to:6,set:{finish:'warm'}}],
  floorPlans:{6:{details:[],finish:'cool'}}})
 const floors=next.objects[0].floorPlans
 assert.deepEqual(floors[4].details,custom)
 assert.deepEqual(floors[5],{})
 assert.deepEqual(floors[6],{furnished:false,split:false,details:[],finish:'cool'})
 assert.deepEqual(desktop(reopen(desktop(next,{floors:3})),{floors:7}).objects[0].floorPlans,floors)
 assert.equal(edit(three,{floors:7}).objects[0].floorPlans[6].details.length,64)
})

test('S05 all four rotations match static writes across negative chunks and after moving',()=>{
 const p=scene([op])
 for(const floors of [2,3,5,6,7,17])for(const rotation of [0,90,180,270]){
  const expected=reference(floors,rotation,-31,-13),{x,z}=expected.objects[0]
  const q=reopen(edit(p,{x,z,floors,rotation}))
  assert.deepEqual(cells(q.objects),cells(expected.objects),[floors,rotation].join())
  const moved=desktop(q,{x:x+128,z:z-48})
  assert.equal(cells(moved.objects,groupBounds(q.objects,q.objects[1])).size,0)
  assert.deepEqual(cells(moved.objects),cells(reference(floors,rotation,97,-61).objects))
 }
})

test('S06 inspect all four shop doors separately from the residential entrance',()=>{
 const p=scene([op])
 const check=objects=>{
  const m=cells(objects)
  for(const x of [...shopDoorOffsets,lobbyDoorOffset])for(const y of [65,66]){
   assert.match(m.get([x,y,0].join()),/^minecraft:oak_door\[/)
   for(let z=x===lobbyDoorOffset?-3:-10;z<=2;z++)if(z!==0)
    assert.equal(m.get([x,y,z].join())??'minecraft:air','minecraft:air','blocked entrance '+[x,y,z])
  }
  assert.match(m.get('10,65,-4'),/^minecraft:oak_stairs\[/)
 }
 check(p.objects)
 const blocked=plan(p,[{type:'structure.add',x:-5,y:65,z:-1,boxes:[[0,0,0,0,1,0,'stone']]}])
 assert.throws(()=>check(blocked.objects),/blocked entrance -5,65,-1/)
 for(const [i,x] of shopDoorOffsets.entries()){
  const details=[[x+12,1,11,x+12,2,11,'stone']]
  assert.throws(()=>edit(p,{floorPlans:{0:{details}}}),new RegExp('第 '+(i+1)+' 间商铺'))
 }
})

test('S07–08 refuse incompatible edits, blocked bounds, locks and a 33rd expanded object',()=>{
 const p=scene([op]),[root,child]=p.objects,prior=save(p)
 for(const set of [{floors:1},{floors:18},{width:24},{depth:12},{doorOffset:0},{style:'shop'},
  {rotation:45},{use:'office'},{floorPlans:{0:{split:true}}},{floorPlans:{0:{furnished:true}}}])
  assert.throws(()=>edit(p,set),/ASSEMBLY_UNSUPPORTED_EDIT.*detach_group/)
 const details=[[1,1,1,1,1,1,'stone']]
 assert.throws(()=>edit(p,{floors:17,floorPlans:{0:{details}}}),/1,024/)
 assert.throws(()=>edit(desktop(p,{locked:true}),{floors:3}),/锁定/)
 assert.throws(()=>updateGroup(p,{...child,x:0}),/detach_group/)
 for(const x of [0,96]){
  const zones=[{id:'a',name:'屋檐',minX:x,maxX:x,minY:94,maxY:94,minZ:1,maxZ:1}]
  assert.throws(()=>edit({...p,zones},{x:root.x+96}),/保护区/)
 }
 const full=Array(16).fill({...op,floors:2})
 assert.equal(plan(p,full).objects.length,p.objects.length+32)
 assert.throws(()=>plan(p,[...full,{type:'edit',id:root.id,set:{floors:3}}]),/展开后超过 32/)
 assert.throws(()=>plan(p,[{...op,assembly:root.assembly}]),/assembly/)
 assert.equal(save(p),prior)
})

test('S09–11 groups keep independent IDs and invalid or reversed snapshots never load',()=>{
 const p=scene([op]),[root,child]=p.objects
 const copy=copyGroup(p,child)
 assert.equal(new Set([...ids(p),...copy.map(o=>o.id)]).size,4)
 assert.deepEqual(groupItems(copy,copy[1]),copy)
 assert.equal(cells(desktop(p,{hidden:true}).objects).size,0)
 assert.deepEqual(removeGroup(p,root),[])
 const detached={...p,objects:detachGroup(p,child)}
 assert.deepEqual(cells(reopen(detached).objects),cells(p.objects))
 assert.equal(reopen(detached).format,'mc-map-studio-1')
 const legacy=fileFeatures(reopen(reference(6))),linked=fileFeatures(reopen(p))
 assert.equal(legacy.shop,false)
 assert.equal(linked.shop,true)
 const varied=fileFeatures({...p,cityPlans:[{spec:{appearance:'frontage-v1'}}]})
 assert.equal(requiresNewFile('mc-map-studio-4','mc-map-studio-4',linked,varied),true)
 assert.equal(requiresNewFile('mc-map-studio-4','mc-map-studio-4',varied,varied),false)
 for(const before of [1,2,3,4]){
  const format='mc-map-studio-'+before,after='mc-map-studio-'+Math.max(before,2)
  assert.equal(requiresNewFile(format,after,legacy,linked),true)
  assert.equal(requiresNewFile(format,after,linked,linked),false)
 }
 const text=save(p)
 for(const damage of [
  p=>p.objects.pop(),p=>p.objects.reverse(),p=>p.objects[0].assembly.version++,
  p=>p.objects[0].assembly.recipe='other',p=>p.objects[0].assembly.slots.east='extra',
  p=>p.objects[0].assembly.slots.front=root.id,p=>p.objects[0].assembly.slots.front='',
  p=>p.objects[1].binding.parentId='other',p=>p.objects[1].binding.slot='east',
  p=>p.objects[1].locked=true,p=>p.objects[1].x++,p=>p.assets[0].palette[0]='minecraft:bricks'
 ]){
  const altered=JSON.parse(text)
  damage(altered)
  assert.throws(()=>parseProject(JSON.stringify(altered)),/联动|商住楼/,String(damage))
 }
})

test('S13 Anvil readback after lowering and moving restores old blocks and leaves protected edits alone',async t=>{
 const tmp=await temporary(),resolve=stateResolver()
 let world,stage=0
 t.after(async()=>{try{await world?.close()}finally{await tmp.cleanup()}})
 const base=new Map([['0,94,1','minecraft:gold_block'],['-5,65,-1','minecraft:diamond_block']])
 const blocks=new Map(base),visited=new Set()
 // Materialize each game save in a separate disposable Anvil directory.
 async function saveWorld(){
  await world?.close()
  const palette=[...new Set(blocks.values())]
  const changes=[...blocks].map(([key,state])=>[...key.split(',').map(Number),palette.indexOf(state),-1])
  const output=await createFlatWorld({parent:tmp.dir,folder:'stage-'+stage++,name:'Shop',ground:64,
   spawn:{x:0,z:0},spawnRadius:2,patch:{format:'mc-map-patch-1',dimension:'minecraft:overworld',dataVersion:3465,palette,changes}})
  world=await openWorld(output.path)
 }
 const read=coords=>world.getChunks(coords,true)
 const patch=(p,zones=[])=>compile({op:'patch',items:p.objects,zones,world:world.info,
  old:p.patches,name:p.name,inspect:true},read)
 async function apply(p,zones=[]){
  const result=await patch(p,zones)
  assert.equal(result.conflicts,undefined)
  assert.deepEqual(result.problems,[])
  const {palette,changes}=JSON.parse(result.text)
  const expected=cells(p.objects)
  for(const key of expected.keys())visited.add(key)
  for(const [x,y,z,next,before] of changes){
   const key=[x,y,z].join()
   assert.ok(visited.has(key),'write beyond old/new geometry '+key)
   assert.equal(palette[before],blocks.get(key)??groundBlock(64,y),key)
   blocks.set(key,palette[next])
  }
  await saveWorld()
  const chunks=new Map()
  for(const key of visited){
   const [x,y,z]=key.split(',').map(Number),chunk=[x>>4,z>>4].join()
   if(!chunks.has(chunk))chunks.set(chunk,await world.getChunk(x>>4,z>>4,true))
   const target=expected.get(key)??base.get(key)??groundBlock(64,y)
   assert.equal(blockAt(chunks.get(chunk),x,y,z),resolve(target),key)
  }
  const verified=await verifyHistory(result.history,read)
  return reopen({...p,patches:verified.patches})
 }
 await saveWorld()
 const six=await apply(scene([op]))
 blocks.set('-1,94,1','minecraft:emerald_block')
 await saveWorld()
 const three=edit(six,{floors:3})
 assert.equal((await patch(three)).conflicts.rows[0].kind,'changed')
 const zones=[{id:'keep',name:'protected',minX:-1,maxX:-1,minY:94,maxY:94,minZ:1,maxZ:1}]
 base.set('-1,94,1','minecraft:emerald_block')
 const other={type:'structure.add',x:1,y:94,z:1,boxes:[[0,0,0,0,0,0,'bricks']]}
 const low=await apply({...three,objects:plan(three,[other]).objects},zones)
 await apply(edit(low,{x:8,z:5,rotation:90}),zones)
})
