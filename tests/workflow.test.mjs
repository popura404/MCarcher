import test from 'node:test'
import assert from 'node:assert/strict'
import {bundle} from './bundle.mjs'
const {stateResolver,compile,makeRoad,makeBuilding,pt,makePrefab,fresh,serialize,parseProject,initialView,design,proposal,summary,baseBlocks,readBlock}=bundle(`
export * from './src/model.ts'
export * from './src/registry.ts'
export * from './src/planner.ts'
export * from './src/compile-worker.ts'
export {makeRoad,makeBuilding,makePrefab} from './engine/index.ts'
`)
const grass='minecraft:grass_block[snowy=false]',air='minecraft:air',asphalt='minecraft:black_concrete'
const world={dimension:'minecraft:overworld',minY:-64,maxY:319}
function simulation(){
 const states=new Map()
 const read=async coords=>coords.map(([cx,cz])=>{
  const palette=[air,grass]
  const ground={y:4,blocks:new Uint16Array(4096)}
  ground.blocks.fill(1,0,256)
  const sections=new Map([[4,ground]])
  for(const [pos,s] of states){
   const [x,y,z]=pos.split(',').map(Number)
   if(x>>4!==cx||z>>4!==cz)continue
   const sy=y>>4
   if(!sections.has(sy))sections.set(sy,{y:sy,blocks:new Uint16Array(4096)})
   if(!palette.includes(s))palette.push(s)
   sections.get(sy).blocks[(y&15)*256+(z&15)*16+(x&15)]=palette.indexOf(s)
  }
  return {cx,cz,palette,sections:[...sections.values()],blockEntities:[],partial:false}
 })
 const apply=r=>{
  const {changes,palette}=JSON.parse(r.text)
  for(const [x,y,z,n,b] of changes){
   const k=[x,y,z].join()
   assert.equal(states.get(k)??(y===64?grass:air),palette[b])
   states.set(k,palette[n])
  }
 }
 const patch=(items,old=[],extra={})=>compile({op:'patch',items,old,zones:[],world,...extra},read)
 const at=async(x,y,z)=>readBlock((await read([[x>>4,z>>4]]))[0],x,y,z)
 return {states,apply,patch,at}
}
const road=(width,id='road',z=0)=>makeRoad(id,[pt(-30,64,z),pt(30,64,z)],{width,markings:false,sidewalk:0})

test('single assembly patches restore originals across sections and respect later ownership',async()=>{
 const {states,patch,at,apply}=simulation()
 const original='minecraft:bricks',pos='-6,91,2'
 states.set(pos,original)
 const p=fresh()
 p.objects=proposal(JSON.stringify({operations:[{type:'building.add',x:-12,y:64,z:-12,width:25,depth:13,
  style:'residential',floors:6,assembly:{recipe:'cn-residence',version:1}}]}),p).objects
 const [root]=p.objects
 const edit=set=>proposal(JSON.stringify({operations:[{type:'edit',id:root.id,set}]}),p).objects
 const first=await patch(p.objects)
 apply(first)
 assert.equal(await at(-6,91,2),'minecraft:light_blue_stained_glass')
 const verified=await patch([],first.history,{op:'verify'})
 assert.equal(verified.different+verified.waiting+verified.unavailable,0)
 assert.ok(verified.applied>0)
 assert.ok(verified.patches.every(h=>h.status==='applied'))
 const short=edit({floors:3}),opts={single:true,scene:short}
 const next=await patch(short,verified.patches,opts)
 assert.ok(next.restored>0)
 const data=JSON.parse(next.text)
 assert.ok(data.changes.some(([x,y,z,n])=>[x,y,z].join()===pos&&data.palette[n]===original))
 const retry=await patch(short,next.history,opts)
 assert.deepEqual(JSON.parse(retry.text),data)
 states.set(pos,'minecraft:gold_block')
 await assert.rejects(patch(short,verified.patches,opts),/外部修改/)
 const manual=makePrefab('manual',-6,91,2,{width:1,height:1,depth:1,palette:['minecraft:gold_block'],
  name:'覆盖',blocks:[0,0],warnings:[]},{manual:true})
 const skip=await patch(short,verified.patches,{single:true,scene:[{...manual,manual:true},...short]})
 assert.equal(skip.deferred,1)
 assert.equal(skip.skipped,0)
 assert.ok(!JSON.parse(skip.text).changes.some(r=>r.slice(0,3).join()===pos))
 assert.ok(skip.history.some(h=>h.changes.some(r=>r.slice(0,3).join()===pos)))
 const zone={minX:-6,maxX:-6,minY:91,maxY:91,minZ:2,maxZ:2}
 const protectedPatch=await patch(short,verified.patches,{...opts,zones:[zone]})
 assert.ok(protectedPatch.history.some(h=>h.changes.some(r=>r.slice(0,3).join()===pos)))
 states.set(pos,'minecraft:light_blue_stained_glass')
 apply(retry)
 assert.equal(await at(-6,91,2),original)
 assert.equal(await at(10,85,1),air)
 const moved=edit({floors:3,x:120,z:150})
 const move=await patch(moved,retry.history,{single:true,scene:moved})
 apply(move)
 assert.equal(await at(-6,79,1),air)
 assert.match(await at(126,79,163),/smooth_stone_slab/)
 assert.equal(await at(-6,91,2),original)
})
test('Forge defaults expand omitted properties, never a wildcard',()=>{
 const resolve=stateResolver()
 assert.equal(baseBlocks.length,1003)
 assert.equal(resolve('grass_block'),grass)
 assert.notEqual(resolve('grass_block[snowy=true]'),grass)
 assert.equal(resolve('oak_stairs[facing=east]'),'minecraft:oak_stairs[facing=east,half=bottom,shape=straight,waterlogged=false]')
 assert.throws(()=>resolve('water[level=80]'),/属性/)
 assert.throws(()=>resolve('stone[facing=east]'),/属性/)
})
test('Narrowing after a separate building was added restores original state',async()=>{
 const {states,apply,patch}=simulation()
 const v1=await patch([road(11)])
 apply(v1)
 assert.equal(states.get('0,64,4'),asphalt)
 const v2=await patch([road(5),makeBuilding('b',10,64,19,{floors:1})],v1.history)
 assert(v2.restored>10)
 apply(v2)
 assert.equal(states.get('0,64,4'),grass)
 assert.equal(states.get('0,64,2'),asphalt)
 await assert.rejects(patch([road(5),makeBuilding('b',10,64,19,{floors:1})],v2.history),/一致/)
})
test('Move, hide, select one or crop without cleaning other jobs',async()=>{
 const {patch,states,apply}=simulation()
 const a=road(9),b=road(7,'second',18)
 const p=await patch([a,b]);apply(p)
 const crop={minX:-14,minY:60,minZ:-6,maxX:16,maxY:70,maxZ:6}
 const v=await patch([road(3),b],p.history,{area:crop});apply(v)
 assert.equal(states.get('22,64,4'),asphalt)
 assert.equal(states.get('0,64,4'),grass)
 const t=await patch([road(3)],v.history,{single:true});apply(t)
 assert.equal(states.get('22,64,4'),grass)
 assert.equal(states.get('0,64,18'),asphalt)
 const u=await patch([road(3,'road',-8)],t.history,{hidden:['second']});apply(u)
 assert.equal(states.get('0,64,18'),asphalt)
 assert.equal(states.get('0,64,0'),grass)
 const del=await patch([],u.history);apply(del)
 assert.equal(states.get('0,64,18'),grass)
})
test('Unapplied updates can be re-exported, protected areas retain original history',async()=>{
 const {patch,states,apply}=simulation()
 const first=await patch([road(7)]);apply(first)
 const second=await patch([road(3)],first.history)
 const retry=await patch([road(3)],second.history)
 assert.deepEqual(JSON.parse(retry.text).changes,JSON.parse(second.text).changes)
 states.set('2,64,3','minecraft:bricks')
 await assert.rejects(patch([road(3)],retry.history),/外部修改/)
 const q={minX:1,minY:62,minZ:2,maxX:3,maxY:80,maxZ:3}
 const p=await patch([road(3)],retry.history,{zones:[q]})
 apply(p)
 assert.equal(states.get('2,64,3'),'minecraft:bricks')
 await assert.rejects(patch([road(3)],p.history),/外部修改/)
})
test('Unavailable mods and block entities produce a bounded, locatable report',async()=>{
 const {patch}=simulation()
 const m=await patch([{...road(3),material:'other:concrete'}])
 assert.equal(m.problems.length,1);assert.equal(m.problems[0].count,m.count)
 const c=await patch([{...road(3),material:'minecraft:chest'}])
 assert.match(c.problems[0].state,/方块实体/)
})
test('Forge patch carries only referenced states while history preserves unavailable originals',async()=>{
 const {states,apply,patch}=simulation()
 const missing='absent:tile[axis=z]',original='oldmod:brick[facing=west]'
 const stone='minecraft:stone',dirt='minecraft:dirt'
 states.set('0,64,0',missing)
 states.set('1,64,0',stone)
 const old=[{ids:['tile'],status:'applied',palette:[stone,original],changes:[[1,64,0,0,1,1,0]]}]
 const item=makePrefab('tile',0,64,0,{width:2,height:1,depth:1,name:'测试',
  palette:[missing,dirt],blocks:[0,0,1,1],warnings:[]})
 const result=await patch([item],old)
 assert.deepEqual(result.problems,[])
 const data=JSON.parse(result.text)
 assert.deepEqual(data.palette,[dirt,stone])
 assert.deepEqual(data.changes,[[1,64,0,0,1]])
 const batch=result.history.at(-1)
 const [, , ,wanted,base,seen]=batch.changes[0]
 assert.deepEqual([batch.palette[wanted],batch.palette[base],batch.palette[seen]],[dirt,original,stone])
 apply(result)
 assert.equal(states.get('0,64,0'),missing)
 const restore=await patch([],result.history)
 assert.match(restore.problems[0].state,/oldmod:brick/)
 const clear=await patch([{...item,includeAir:true,template:{...item.template,palette:[air,dirt]}}])
 assert.equal(clear.air,1)
 assert.match(clear.problems[0].state,/absent:tile/)
 assert.ok(JSON.parse(clear.text).palette.includes(missing))
})
test('world capture preserves states across zero and warns for stored block entities in the selection',async()=>{
 const area={minX:-1,maxX:0,minY:64,maxY:64,minZ:0,maxZ:0}
 const missing='absent:wall[facing=west,lit=true]'
 const read=async coords=>coords.map(([cx,cz])=>({
  cx,cz,partial:false,palette:[air,missing],sections:[{y:4,blocks:new Uint16Array(4096).fill(1)}],
  blockEntities:cx===-1?[{x:-1,y:64,z:0,id:'absent:custom'},{x:-2,y:64,z:0,id:'outside'}]:[]
 }))
 const template=await compile({op:'capture',area,items:[],old:[],world,zones:[],name:'选区'},read)
 assert.deepEqual(template.palette,[missing])
 assert.deepEqual(template.blocks,[0,0,1,0])
 assert.match(template.warnings[0],/1 个方块实体/)
 assert.ok(!JSON.stringify(template).includes('absent:custom'))
})
test('selection capture rejects invalid heights and incomplete or misaddressed chunk reads',async()=>{
 const area={minX:1,maxX:1,minY:64,maxY:64,minZ:0,maxZ:0}
 const capture=(read,overrides={})=>compile({op:'capture',items:[],old:[],world,zones:[],name:'选区',
  area:{...area,...overrides}},read)
 for(const bounds of [{maxY:320},{minY:-65}]){
  await assert.rejects(capture(()=>assert.fail('invalid selection must not trigger I/O'),bounds),/维度高度/)
 }
 const full={cx:0,cz:0,palette:[air],sections:[],blockEntities:[],partial:false}
 for(const rows of [[],[null],[{...full,partial:true}],[{...full,cx:1}],[{...full,sections:undefined}]]){
  await assert.rejects(capture(async()=>rows),/未完整生成区块/)
 }
 await assert.rejects(capture(async()=>[{...full,sections:[{y:4,blocks:new Uint16Array(4096).fill(2)}]}]),/缺少方块状态/)
 // Omitted vertical sections are valid air in a fully read chunk.
 assert.deepEqual((await capture(async()=>[full])).palette,[air])
})
test('linked-world patch cannot turn a missing palette value into an unbased write',async()=>{
 const item=makePrefab('tile',1,64,0,{width:1,height:1,depth:1,name:'测试',
  palette:[asphalt],blocks:[0,0],warnings:[]})
 const patch=c=>compile({op:'patch',items:[item],old:[],world,zones:[]},async()=>[c])
 const c={cx:0,cz:0,palette:[air],sections:[{y:4,blocks:new Uint16Array(4096).fill(2)}],blockEntities:[]}
 await assert.rejects(patch(c),/缺少方块状态/)
 await assert.rejects(patch({...c,cx:1}),/未完整生成/)
})
test('Height samples round-trip exactly, including unsigned low bits and reverse mapping',()=>{
 const p=fresh('高程')
 const o={kind:'terrain',name:'input',id:'h',x:-1,y:64,z:-2,width:3,depth:1,min:64,max:128,sea:68,heights:new Uint16Array([0,32769,65535]),invert:false,water:false,material:'minecraft:grass_block'}
 p.objects.push(o)
 const restored=parseProject(serialize(p,initialView())).objects[0]
 assert.deepEqual([...restored.heights],[0,32769,65535])
 const top=(item)=>{
  const cells=new Map()
  design([item],(x,y,z,s)=>{assert.equal(z,-2);if(s!==air)cells.set(x,y)})
  return [...cells.values()]
 }
 assert.deepEqual(top(restored),[64,96,128]);assert.deepEqual(top({...o,invert:true}),[128,96,64])
})
test('AI proposal can build from scratch and cannot modify a locked or protected structure',()=>{
 const p=fresh('隐私工程')
 p.world={path:'D:/secret/path',name:'not-shared',dimension:'minecraft:overworld',dataVersion:3465}
 p.objects=[{...road(7),locked:true}]
 const materials=Object.fromEntries(baseBlocks.map(x=>[x.id,x.id]))
 const ctx=JSON.stringify(summary(p,pt(0,64,0),undefined,materials,''))
 assert(!ctx.includes('secret'));assert(!ctx.includes('not-shared'))
 const run=(a)=>proposal(JSON.stringify({operations:[a]}),p,undefined,materials)
 assert.throws(()=>run({type:'edit',id:'road',set:{width:9}}))
 const op={type:'structure.add',x:-184,y:64,z:25,name:'悬挑',boxes:[[0,0,0,7,0,7,'minecraft:stone'],[0,1,0,0,5,0,'minecraft:stone'],[0,6,0,7,6,7,'minecraft:bricks']]}
 const r=run(op);assert.equal(r.objects.length,2);assert.equal(r.objects[1].template.blocks.length,266)
 p.zones=[{id:'z',name:'锁区',minX:-184,maxX:-180,minY:64,maxY:88,minZ:25,maxZ:28}]
 assert.throws(()=>run(op),/保护/)
 assert.equal(p.objects.length,1)
})
test('Verifying applied work catches a later reversion to original state',async()=>{
 const {patch,states,apply}=simulation()
 const v=await patch([road(5)])
 const pending=await patch([],v.history,{op:'verify'})
 assert.equal(pending.waiting,v.count)
 apply(v)
 const report=await patch([],v.history,{op:'verify'})
 assert.equal(report.applied,v.count)
 assert(report.patches.every(p=>p.status==='applied'))
 states.set('0,64,0',grass)
 const changed=await patch([],report.patches,{op:'verify'})
 assert.equal(changed.different,1)
 await assert.rejects(patch([road(5)],report.patches),/外部修改/)
})
test('A shared projection stays interned after saving many instances',()=>{
 const template={width:10,height:10,depth:10,name:'共享',palette:[asphalt],blocks:[],warnings:[]}
 for(let i=0;i<1000;i++)template.blocks.push(i,0)
 const p=fresh('A');p.library=[template]
 for(let i=0;i<100;i++)p.objects.push(makePrefab('m'+i,i*20,64,0,template))
 const out=serialize(p,initialView())
 assert(out.length<30000)
 const loaded=parseProject(out)
 assert.equal(loaded.objects[99].template,loaded.library[0])
 assert.equal(loaded.objects[99].x,1980)
})

test('three-way conflict review records both values, only honours a matching reread, preserves manual work on later removal',async()=>{
 const {patch,apply,states}=simulation()
 const first=await patch([road(7)]);apply(first)
 const key='1,64,0'
 const item={...road(7),material:'minecraft:gray_concrete'}
 const mod='minecraft:bricks'
 states.set(key,mod)
 const conflict=await patch([item],first.history,{inspect:true})
 assert(!conflict.text)
 assert.deepEqual(conflict.conflicts,{count:1,rows:[{x:1,y:64,z:0,kind:'changed',actual:mod,previous:asphalt,next:item.material}]})
 const confirmed={[key]:mod}
 states.set(key,'minecraft:stone')
 await assert.rejects(patch([item],first.history,{confirmed}),/外部修改/)
 states.set(key,mod)
 const changed=await patch([item],first.history,{confirmed});apply(changed)
 assert.equal(states.get(key),item.material)
 const remove=await patch([],changed.history);apply(remove)
 assert.equal(states.get(key),mod)
})
test('ordinary vanilla doors cannot be built or removed one half at a time',async()=>{
 const {patch,apply,states}=simulation()
 const door=(n,mat)=>makePrefab('tile'+n,2,65+n,2,{blocks:[0,0],width:1,height:1,depth:1,name:'门',palette:[mat],warnings:[]},{includeAir:true})
 const lower=door(0,'minecraft:oak_door[half=lower]'),upper=door(1,'minecraft:oak_door[half=upper]')
 const first=await patch([lower],[],{inspect:true})
 assert.equal(first.conflicts.rows[0].kind,'door')
 const both=await patch([lower,upper]);apply(both)
 const crop={minX:0,maxX:3,minY:65,maxY:65,minZ:0,maxZ:3}
 await assert.rejects(patch([],both.history,{area:crop}),/门/)
 const remove=await patch([],both.history);apply(remove)
 assert.equal(states.get('2,65,2'),air);assert.equal(states.get('2,66,2'),air)
})
test('block entities cannot be overridden with a confirmed coordinate',async()=>{
 const read=async coords=>coords.map(([cx,cz])=>({cx,cz,partial:false,palette:[air],sections:[],blockEntities:[{x:1,y:64,z:0,id:'minecraft:chest'}]}))
 const r=await compile({op:'patch',items:[road(3)],old:[],world,zones:[],inspect:true,confirmed:{'1,64,0':air}},read)
 assert.equal(r.conflicts.count,1);assert.equal(r.conflicts.rows[0].kind,'entity');assert(!r.text)
})
