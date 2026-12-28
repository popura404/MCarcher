import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {bundle} from './bundle.mjs'
import {packDocument} from './pack-document.mjs'

const {parseSkill,exercise,fresh,proposal,baseBlocks,loadCatalog,trial,compile,auditBuilding,validateFitout}=bundle(
 "export {parseSkill,exercise} from './src/skills';export {fresh} from './src/model';export {proposal} from './src/planner';"+
 "export {baseBlocks,loadCatalog} from './src/registry';export {trial} from './src/agent-plan';export {compile} from './src/compile-worker';"+
 "export {auditBuilding} from './src/building-audit';export {validateFitout} from './src/architecture'")

// The small registry samples are independent of the lesson JSON. Point
// MAPSTUDIO_SKILL_CATALOG at a Forge catalog to test the same cases against it.
const realFile=process.env.MAPSTUDIO_SKILL_CATALOG
const real=realFile&&loadCatalog(JSON.parse(readFileSync(realFile,'utf8')))
const lessons=[
 {name:'yuushya-facades',category:'facade',mod:'yuushya',size:[21,16,3],
  ids:['red_bricks','dark_oak_framed_planks','smooth_dark_stonetile']},
 {name:'doomsday-interiors',category:'interior',mod:'doomsday_decoration',size:[19,15,2],
  ids:['classroomdesk','chair','toolbox','tablelamp','radio','coffee','kettle']}
]
const center={x:-210,y:64,z:315}
const compass=['north','east','south','west']
function fixture({mod,ids}){
 const selected=ids.map(key=>{
  const id=mod+':'+key,directed=mod==='doomsday_decoration'
  const entry={id,blockEntity:false,defaultState:id+(directed?'[facing=north,waterlogged=false]':''),
   properties:directed?{facing:['east','north','south','west'],waterlogged:['false','true']}:{}}
  if(real){
   const b=real.get(id)
   assert.ok(b,id)
   assert.equal(b.blockEntity,false,id)
   assert.equal(b.defaultState,entry.defaultState)
   assert.deepEqual(b.properties,entry.properties,id)
   return b
  }
  return entry
 })
 const vanilla=real?[...real.values()].filter(b=>b.id.startsWith('minecraft:')):baseBlocks
 const blocks=[...vanilla,...selected], names=Object.fromEntries(blocks.map(b=>[b.id,b.id]))
 return {p:{...fresh(),catalog:{blocks,names}},blocks,names}
}

// Check positions and facing independently of the engine's rotation helpers.
async function build(raw,ctx,turns){
 const {p,blocks,names}=ctx
 const text=JSON.stringify({operations:[{...raw,rotation:turns*90}]})
 const r=trial(text,p,undefined,names)
 assert.equal(r.valid,true,r.issues.join(', '))
 assert.deepEqual(r.warnings,[])
 const [b]=proposal(text,p,undefined,names).objects
 assert.equal(b.rotation,turns*90)
 validateFitout(b)
 const a=auditBuilding(b)
 assert.equal(a.complete,true)
 assert.deepEqual(a.issues,[])
 assert.equal(a.reachableFloors,b.floors)
 assert.ok(a.checks.length&&a.checks.every(c=>c.pass))
 for(const l of a.levels){
  assert.equal(l.reachable,l.walkable)
  assert.equal(l.reachableStairs,l.index<b.floors-1?2:0)
  assert.ok(l.windows>0&&l.lights>0)
 }
 const c=await compile({op:'patch',items:[b],old:[],zones:[],flat:center.y,catalog:blocks})
 assert.deepEqual(c.problems,[])
 const {palette,changes}=JSON.parse(c.text)
 const cells=new Map(changes.map(([x,y,z,i])=>[[x-b.x,y-b.y,z-b.z].join(),palette[i]]))
 assert.equal(cells.size,b.width*b.depth*(b.floors*5+3))
 assert.equal(cells.size,r.generatedWrites)
 assert.equal(p.objects.length,0)
 const at=(x,y,z)=>{
  const u=b.width-1-x,v=b.depth-1-z
  const [i,j]=[[x,z],[v,x],[u,v],[z,u]][turns]
  return cells.get([i,y,j].join())
 }
 const facing=dir=>compass[(compass.indexOf(dir)+turns)%4]
 if(!turns)assert.deepEqual(a.entry,{...center,y:center.y+1})
 for(const x of [center.x-b.x,center.x-b.x+1]){
  for(const y of [1,2]){
   const state=at(x,y,b.depth-1)
   assert.ok(state.startsWith('minecraft:oak_door[facing='+facing('south')+',half='+(y===1?'lower':'upper')))
   assert.equal(at(x,y,b.depth-2),'minecraft:air')
  }
 }
 return {b,at,facing,cells}
}

function checkShop({b,at},pitch=5){
 assert.equal(b.wall,'yuushya:red_bricks')
 assert.equal(b.trim,'yuushya:dark_oak_framed_planks')
 assert.equal(b.roof,'yuushya:smooth_dark_stonetile')
 assert.equal(b.bay,pitch)
 assert.equal(b.floorPlans[0].facade,'ribbon')
 for(let x=0;x<b.width;x++){
  const column=x%pitch===0
  assert.equal(at(x,7,15),column?b.trim:b.glass)
  if(pitch===5){
   assert.equal(at(x,12,15),column?b.trim:[2,3].includes(x%5)?b.glass:b.wall)
   assert.equal(at(x,16,15),column?b.wall:b.roof)
   if(x<9||x>12)assert.equal(at(x,2,15),b.glass)
  }
 }
}

function checkWorkshop({b,at,facing,cells}){
 const seen=new Set(),amounts={}
 for(const [level,plan] of Object.entries(b.floorPlans)){
  const base=+level*5
  assert.equal(plan.split,false)
  assert.equal(plan.furnished,false)
  for(let z=1;z<=13;z++)for(const x of [9,10])for(const y of [1,2])
   assert.equal(at(x,base+y,z),'minecraft:air')
  for(const [x,y,z,X,Y,Z,state] of plan.details){
   for(let i=x;i<=X;i++)for(let j=y;j<=Y;j++)for(let k=z;k<=Z;k++){
    const key=[i,base+j,k].join(),s=at(i,base+j,k)
    assert.ok(!seen.has(key),'duplicate decoration '+key)
    seen.add(key)
    if(state.startsWith('minecraft:')){assert.equal(s,state);continue}
    const [,id,dir]=/^doomsday_decoration:(\w+)\[facing=(\w+)\]$/.exec(state)
    assert.equal(s,'doomsday_decoration:'+id+'[facing='+facing(dir)+',waterlogged=false]')
    amounts[id]=(amounts[id]||0)+1
    if(id==='chair'||id==='classroomdesk'){
     assert.equal(j,1)
     assert.equal(at(i,base,k),plan.floor??b.floor)
     if(id==='chair'){
      assert.equal(at(i,base+2,k),'minecraft:air')
      const [dx,dz]=[[0,-1],[1,0],[0,1],[-1,0]][compass.indexOf(dir)]
      const deskFacing=facing(compass[(compass.indexOf(dir)+2)%4])
      assert.equal(at(i+dx,base+1,k+dz),'doomsday_decoration:classroomdesk[facing='+deskFacing+',waterlogged=false]')
     }
    }else{
     assert.equal(j,2)
     assert.match(at(i,base+1,k),/^(minecraft:spruce_planks$|doomsday_decoration:classroomdesk\[)/)
     if(id==='radio')assert.equal(at(i,base+3,k),'minecraft:air')
    }
   }
  }
 }
 assert.deepEqual(amounts,{classroomdesk:14,chair:8,toolbox:2,tablelamp:3,radio:4,coffee:2,kettle:1})
 assert.equal([...cells.values()].filter(s=>s.startsWith('doomsday_decoration:')).length,34)
}

for(const lesson of lessons){
 const {name,category,mod,size,ids}=lesson
 const source=readFileSync(packDocument(name),'utf8').replaceAll('\r\n','\n')
 const doc=parseSkill(source),ctx=fixture(lesson),input=exercise(doc,center)
 const {operations:[raw]}=JSON.parse(input)
 test(name+' is explicitly categorized and only translates the building origin',()=>{
  assert.ok(source.includes('\nmetadata:\n  mapstudio-category: '+category+'\n  mapstudio-mods: '+mod+'\n'))
  assert.equal(doc.name,name)
  assert.equal(doc.scope,'modded')
  assert.equal(doc.category,category)
  assert.deepEqual(doc.mods,[mod])
  assert.deepEqual(doc.ids.filter(id=>!id.startsWith('minecraft:')).sort(),ids.map(id=>mod+':'+id).sort())
  for(const id of ids)assert.ok(doc.guide.includes(mod+':'+id),'the chapter text should identify '+id+' without the JSON exercise')
  assert.ok(doc.guide.match(/^## /gm).length>=4)
  assert.ok(!doc.guide.includes('building.add'))
  const {anchor,operations}=JSON.parse(doc.example)
  assert.equal(anchor,'center')
  assert.equal(operations.length,1)
  assert.equal(raw.type,'building.add')
  assert.deepEqual([raw.width,raw.depth,raw.floors],size)
  assert.deepEqual(raw,{...operations[0],x:center.x-Math.floor(raw.width/2),y:center.y,z:center.z-raw.depth+1})
 })
 test(name+' needs its own registry entries, display names alone do not authorize the materials',()=>{
  assert.throws(()=>trial(input,fresh(),undefined,{}),/未导入模组方块/)
  const r=trial(input,fresh(),undefined,ctx.names)
  assert.equal(r.valid,false)
  for(const id of ids)assert.ok(r.issues.some(issue=>issue.includes(mod+':'+id)))
 })
 for(const turn of [0,1,2,3])test(name+' remains usable and exports correct states at '+turn*90+'°',async()=>{
  const result=await build(raw,ctx,turn)
  if(category==='facade')checkShop(result)
  else checkWorkshop(result)
 })
 if(category==='facade')test('changing the bay spacing creates five full spans and retains the storefront entrance',async()=>{
  checkShop(await build({...raw,bay:4},ctx,0),4)
 })
 else test('extending the workshop into the entrance, stair or wall is rejected',()=>{
  for(const [x,z,reason] of [[9,13,/入口/],[15,5,/楼梯/],[16,10,/平台/],[18,2,/室内边界/]]){
   const op=structuredClone(raw)
   op.floorPlans[0].details.push([x,1,z,x,1,z,'minecraft:spruce_planks'])
   assert.throws(()=>trial(JSON.stringify({operations:[op]}),ctx.p,undefined,ctx.names),reason)
  }
 })
}
