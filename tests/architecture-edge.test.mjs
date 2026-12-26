import test from 'node:test'
import assert from 'node:assert/strict'
import {bundle} from './bundle.mjs'

const {
  applyRecipe,changeFloor,copyLevels,validatePlans,validateArchitecture,proposal,
  fresh,valid,bounds,design,parseProject,serialize,initialView,makeBuilding,buildingPlan,
  floorLayout,compile,trial
}=bundle([
  "export * from './src/architecture'",
  "export {proposal} from './src/planner'",
  "export {fresh,valid,bounds,design,parseProject,serialize,initialView} from './src/model'",
  "export {makeBuilding,buildingPlan} from './engine/index.ts'",
  "export {floorLayout} from './engine/buildings.ts'",
  "export {compile} from './src/compile-worker'",
  "export {trial} from './src/agent-plan'"
].join('\n'))

const stone='minecraft:stone',brick='minecraft:bricks',air='minecraft:air'
const at=(x,y,z,state=stone)=>[x,y,z,x,y,z,state]
const range=(from,to,set)=>({from,to,set})
const add=(options={})=>({type:'building.add',x:-19,y:64,z:-33,style:'shop',width:23,depth:19,floors:4,...options})
const building=(options={})=>makeBuilding('site',-19,64,-33,{style:'shop',width:23,depth:19,floors:4,...options})
const project=(...objects)=>({...fresh(),objects})
const text=(...operations)=>JSON.stringify({operations})
const edit=(set,id='site')=>({type:'edit',id,set})
const changed=(b,...sets)=>proposal(text(...sets.map(s=>edit(s,b.id))),project(b)).objects[0]
const fitted=(b,i,...details)=>valid(changeFloor(b,i,{...b.floorPlans?.[i],details}))
const point=(x,y,z)=>({minX:x,maxX:x,minY:y,maxY:y,minZ:z,maxZ:z})
const read=(b,x,y,z)=>{
  const cells=[]
  design([b],(_x,_y,_z,s)=>cells.push(s),point(x,y,z))
  assert.equal(cells.length,1)
  return cells[0]
}
function freeze(obj){
  if(obj&&typeof obj==='object'&&!Object.isFrozen(obj)){
    for(const value of Object.values(obj))freeze(value)
    Object.freeze(obj)
  }
  return obj
}

test('copying a category over both sides of the source removes inherited overrides only within that category',()=>{
  const source={facade:'classic',use:'library',furnished:false,details:[at(2,1,1)],split:false,doorOffset:0}
  const target={use:'office',finish:'industrial',furnished:true,floor:brick,partition:stone,details:[at(1,1,1,brick)],
    facade:'frame',split:true,partitionOffset:-1,doorOffset:3}
  const b=freeze(building({floors:5,facade:'loggia',floorPlans:{0:target,1:target,2:source,3:target,4:target}}))
  for(const [part,expected] of Object.entries({
    facade:{...target,facade:'classic'},
    layout:{...target,split:false,doorOffset:0,partitionOffset:undefined},
    interior:{facade:'frame',split:true,partitionOffset:-1,doorOffset:3,use:'library',furnished:false,details:source.details},
    all:source
  })){
    const out=valid(copyLevels(b,2,1,3,part))
    for(const i of [1,3])assert.deepEqual(out.floorPlans[i],JSON.parse(JSON.stringify(expected)))
    for(const i of [0,2,4])assert.deepEqual(out.floorPlans[i],b.floorPlans[i])
    assert.equal(out.facade,b.facade)
  }
  const inherited=changeFloor(b,2,{})
  assert.equal(copyLevels(inherited,2,0,4,'all').floorPlans,undefined)
  assert.deepEqual(copyLevels(inherited,2,1,1,'interior').floorPlans[1],
    {facade:'frame',split:true,partitionOffset:-1,doorOffset:3})
  for(const args of [[0,3,2,'all'],[-1,0,1,'all'],[1,1,5,'layout'],[0,0.5,2,'facade'],[0,1,2,'toString']])
    assert.throws(()=>copyLevels(b,...args))
  for(const i of [-1,1.5,5,NaN])assert.throws(()=>changeFloor(b,i,{}),/楼层/)
})

test('reset, overlapping inclusive ranges and explicit overrides compose in that order for every edit',()=>{
  const b=freeze(building({floors:6,split:false,furnished:false,finish:'cool',floorPlans:{
    0:{floor:brick},1:{finish:'warm',floor:brick},2:{floor:brick,facade:'frame'},3:{use:'cafe'},
    5:{partition:stone}
  }}))
  // Supply the JSON keys in reverse precedence order.
  const first=changed(b,{
    floorPlans:{2:{use:'lobby',floor:'polished_andesite'},3:{details:[],finish:'industrial'}},
    floorRanges:[range(1,4,{use:'office',details:[at(2,1,2,'bookshelf')]}),range(2,3,{use:'meeting',finish:'warm'})],
    resetFloors:[1,3],finish:'warm',use:'library',floor:'birch_planks'
  })
  const items=[at(2,1,2,'minecraft:bookshelf')]
  assert.deepEqual(first.floorPlans,{
    0:{floor:brick},1:{use:'office',details:items},
    2:{use:'lobby',finish:'warm',details:items,facade:'frame',floor:'minecraft:polished_andesite'},
    3:{use:'meeting',finish:'industrial',details:[]},4:{use:'office',details:items},5:{partition:stone}
  })
  const after=changed(freeze(first),{resetFloors:[2],floorRanges:[range(2,2,{use:'retail'})]},
    {use:'cafe',floor:'oak_planks',floorPlans:{2:{details:[at(2,1,2,'bricks')]}}})
  assert.deepEqual(after.floorPlans[2],{use:'retail',details:[at(2,1,2,brick)]})
  const reset=changed(after,{resetFloors:[0,1,2,3,4,5]})
  assert.equal(reset.floorPlans,undefined)
  for(const [item,y,expected] of [[first,5,'minecraft:birch_planks'],[first,10,'minecraft:polished_andesite'],
    [first,11,'minecraft:bookshelf'],[first,16,air],[after,10,'minecraft:oak_planks'],[after,11,brick],[reset,11,air]])
    assert.equal(read(item,b.x+2,b.y+y,b.z+2),expected)
})

test('whole-building recipes replace previous custom plans and preserve the rotated structural envelope',()=>{
  const styles={exchange:['frame','plant','office'],garden:['loggia','garden','apartment'],
    library:['masonry','parapet','library'],atelier:['ribbon','garden','office']}
  for(const [key,expected] of Object.entries(styles))for(const floors of [1,2,4,48]){
    const b=freeze(building({style:'warehouse',width:31,depth:21,rotation:270,floors,doorOffset:1,
      partition:brick,furnished:false,floorPlans:{0:{details:[at(22,2,2)]},47:{doorOffset:2}}}))
    const next=valid(applyRecipe(b,key))
    assert.deepEqual([next.facade,next.crown,next.use],expected)
    assert.deepEqual(bounds(next),bounds(b))
    assert.deepEqual(buildingPlan(next),buildingPlan(b))
    assert.equal(next.id,b.id)
    assert.equal(next.partition,undefined)
    assert.equal(next.furnished,true)
    assert.equal(next.floorPlans?.[0]?.details,undefined)
    assert.equal(next.floorPlans?.[47]?.doorOffset,undefined)
    if(floors===1)assert.equal(next.floorPlans,undefined)
    else assert.equal(next.floorPlans[0].use,key==='atelier'?'cafe':'lobby')
    if(floors>2&&['exchange','library'].includes(key))
      assert.equal(next.floorPlans[floors-1].use,key==='exchange'?'meeting':'cafe')
    assert.deepEqual(applyRecipe(next,key),next)
  }
})

test('rotated local boxes keep their facing and last-write order in narrow cross-section clips',()=>{
  const details=[
    [10,1,5,24,4,17,'stripped_oak_log[axis=x]'],
    [13,1,7,20,3,13,'demo:desk[waterlogged=false,facing=north]'],
    [16,2,9,17,4,10,'spruce_stairs[shape=straight,half=top,facing=west,waterlogged=false]']
  ]
  for(const rotation of [0,90,180,270]){
    const config=add({y:-7,width:37,depth:27,furnished:false,split:false,rotation,
      floorRanges:[range(1,2,{details})]})
    const [b]=proposal(text(config),fresh(),undefined,{'demo:desk':'课桌'}).objects
    const r=rotation/90
    const log='minecraft:stripped_oak_log[axis='+['x','z','x','z'][r]+']'
    const desk='demo:desk[facing='+['north','east','south','west'][r]+',waterlogged=false]'
    const chair='minecraft:spruce_stairs[facing='+['west','north','east','south'][r]+',half=top,shape=straight,waterlogged=false]'
    const local=(u,v)=>[[u,v],[26-v,u],[36-u,26-v],[v,36-u]][r]
    const targets=new Map()
    for(const f of [1,2])for(let x=9;x<=25;x++)for(let z=4;z<=18;z++)for(let y=1;y<=4;y++){
      const [u,v]=local(x,z)
      const inside=(a,h,c,A,H,C)=>x>=a&&x<=A&&y>=h&&y<=H&&z>=c&&z<=C
      const expected=inside(...details[2])?chair:inside(...details[1])?desk:inside(...details[0])?log:air
      targets.set([b.x+u,b.y+f*5+y,b.z+v].join(),expected)
    }
    // Tile along world chunk and section boundaries, including the -1/0 transition.
    const box=bounds(b),visited=new Set()
    for(let tx=box.minX>>4;tx<=box.maxX>>4;tx++)for(let tz=box.minZ>>4;tz<=box.maxZ>>4;tz++){
      for(const [minY,maxY] of [[-1,-1],[0,1],[2,2],[4,6],[7,7]]){
        const c={minX:tx*16,minZ:tz*16,maxX:tx*16+15,maxZ:tz*16+15,minY,maxY}
        design([b],(x,y,z,state)=>{
          assert.ok((x>>4)===tx&&(z>>4)===tz&&y>=minY&&y<=maxY)
          const k=[x,y,z].join()
          if(targets.has(k)){
            assert.ok(!visited.has(k))
            visited.add(k)
            assert.equal(state,targets.get(k),rotation+'° at '+k)
          }
        },c)
      }
    }
    assert.equal(visited.size,targets.size)
  }
})

test('moved internal doorways reserve both approaches including head height, but allow overhead decoration',()=>{
  for(const rotation of [0,90,180,270]){
    const b=building({style:'residential',rotation,furnished:false,split:true,
      floorPlans:{1:{partitionOffset:-1,doorOffset:2}}})
    for(const f of [0,1]){
      const {frontZ,backZ,doorX,doorZ,sideX,kind}=floorLayout(b,f)
      const doors=[[doorX,frontZ,0,1]]
      if(kind==='office')doors.push([doorX,backZ,0,1],[sideX,doorZ,1,0])
      for(const [x,z,dx,dz] of doors){
        assert.throws(()=>fitted(b,f,at(x,1,z)),/内门|内墙/)
        for(const sign of [-1,1]){
          const u=x+sign*dx,v=z+sign*dz
          for(const y of [1,2])assert.throws(()=>fitted(b,f,at(u,y,v)),/内门/)
          assert.doesNotThrow(()=>fitted(b,f,at(u,3,v)))
        }
      }
    }
  }
  const b=building({style:'residential',split:true,furnished:false})
  const details=[at(3,2,8)]
  assert.throws(()=>changed(b,{floorPlans:{1:{details}}}),/第 2 层摆件 1.*内门/)
  const manual=changed(b,{floorPlans:{1:{details,split:false}}})
  assert.throws(()=>changed(manual,{floorRanges:[range(0,2,{split:true})]}),/内门/)
  assert.throws(()=>valid(copyLevels(manual,2,1,1,'layout')),/内门/)
  assert.equal(valid(copyLevels(manual,2,1,1,'all')).floorPlans,undefined)
})

test('stairwells, landings, guardrails, entrance widths and warehouse voids are rechecked after structural edits',()=>{
  const b=building({rotation:270,split:false,floors:3})
  const {stairX:x,stairZ:z,doorX}=buildingPlan(b)
  for(const floor of [0,1,2])for(const u of [x,x+1]){
    for(const v of [z,z+4])assert.throws(()=>fitted(b,floor,at(u,4,v)),/楼梯/)
    for(const v of [z-1,z+5]){
      assert.throws(()=>fitted(b,floor,at(u,2,v)),/平台/)
      assert.doesNotThrow(()=>fitted(b,floor,at(u,3,v)))
    }
  }
  assert.throws(()=>fitted(b,1,at(x-1,1,z+1)),/栏杆/)
  assert.doesNotThrow(()=>fitted(b,1,at(x-1,2,z+1)))
  for(const u of [doorX,doorX+1]){
    assert.throws(()=>fitted(b,0,at(u,2,b.depth-2)),/入口/)
    assert.doesNotThrow(()=>fitted(b,0,at(u,3,b.depth-2)))
  }
  const single=fitted({...b,floors:1},0,at(x,1,z))
  assert.throws(()=>changed(single,{floors:2}),/楼梯/)
  const moved=fitted(b,0,at(doorX-2,1,b.depth-2))
  assert.throws(()=>changed(moved,{doorOffset:-2}),/入口/)
  const w=building({style:'warehouse',width:31,depth:21,split:false})
  const plan=buildingPlan(w)
  assert.throws(()=>fitted(w,2,at(plan.partitionX,4,1)),/办公翼/)
  assert.throws(()=>fitted(w,0,at(plan.doorOfficeX,2,w.depth-2)),/入口/)
  for(const v of [plan.passageZ,plan.passageZ+1])
    assert.throws(()=>fitted(w,0,at(plan.partitionX+1,1,v)),/入口/)
  const nearWall=fitted(w,1,at(w.width-2,1,1))
  assert.throws(()=>changed(nearWall,{width:30}),/办公翼|室内边界/)
})

test('immutable floor snapshots round-trip and undoing a placed detail restores its pre-construction block',async()=>{
  const base=freeze(building({floorPlans:{0:{use:'cafe'}},split:false,furnished:false}))
  const book='minecraft:bookshelf'
  const placed=freeze(changed(base,{floorRanges:[range(1,2,{use:'library',details:[at(2,1,2,book)]})]}))
  const edited=freeze(changeFloor(placed,2,{...placed.floorPlans[2],details:[at(2,1,2,brick)]}))
  const reset=freeze(changed(edited,{resetFloors:[1]}))
  assert.deepEqual(placed.floorPlans[2].details,[at(2,1,2,book)])
  assert.deepEqual(edited.floorPlans[1].details,[at(2,1,2,book)])
  const [x,y,z]=[base.x+2,base.y+6,base.z+2]
  const area=point(x,y,z),view={...initialView(),selected:base.id,cut:y}
  const patch=items=>compile({op:'patch',items,area,flat:64,old:[],zones:[]})
  const first=await patch([placed])
  assert.equal(first.count,1)
  const snapshots=[base,placed,edited,reset].map(item=>{
    const raw=serialize({...project(item),patches:first.history},view)
    const loaded=parseProject(raw)
    assert.deepEqual(loaded.patches,first.history)
    assert.deepEqual(loaded.view,view)
    return freeze(loaded)
  })
  const expect=[[air,air],[book,book],[book,brick],[air,brick]]
  for(const i of [3,2,1,0,1,2,3]){
    const b=snapshots[i].objects[0]
    assert.deepEqual([read(b,x,y,z),read(b,x,y+5,z)],expect[i])
  }
  assert.equal((await patch(snapshots[1].objects)).text,first.text)
  const blocks=new Uint16Array(4096)
  blocks[(y&15)*256+(z&15)*16+(x&15)]=1
  const chunk={cx:x>>4,cz:z>>4,sections:[{y:y>>4,blocks}],palette:[air,book],blockEntities:[]}
  const undo=await compile({op:'patch',items:snapshots[0].objects,area,zones:[],old:snapshots[0].patches,
    world:{dimension:'minecraft:overworld',minY:-64,maxY:319}},async coords=>{
    assert.deepEqual(coords,[[x>>4,z>>4]])
    return [chunk]
  })
  const {changes,palette}=JSON.parse(undo.text)
  assert.equal(undo.restored,1)
  assert.deepEqual(changes,[[x,y,z,palette.indexOf(air),palette.indexOf(book)]])
  assert.deepEqual(undo.problems,[])
})

test('48 storeys and 48 ordered ranges survive shrink, serialization, expansion and a full reset',()=>{
  const levels=Array.from({length:48},(_,i)=>i)
  const ranges=levels.map(i=>range(i,47,{doorOffset:i-24,finish:i%2?'warm':'cool'}))
  const [b]=proposal(text(add({width:11,depth:11,floors:48,floorRanges:ranges})),fresh()).objects
  const compact=changed(freeze(b),{floors:1})
  const again=parseProject(serialize(project(compact),initialView())).objects[0]
  const revived=changed(again,{floors:48})
  for(const i of levels)
    assert.deepEqual(revived.floorPlans[i],{doorOffset:i-24,finish:i%2?'warm':'cool'})
  assert.equal(changed(revived,{resetFloors:levels}).floorPlans,undefined)
  for(const invalid of [
    {resetFloors:[...levels,0]},{resetFloors:[48]},{resetFloors:['1']},{resetFloors:[2.5]},
    {floorRanges:[]},{floorRanges:[...ranges,ranges[0]]},{floorRanges:[range(24,23,{split:false})]},
    {floorRanges:[range(0,48,{split:false})]},{floorRanges:[range(0,1,{})]},
    {floorRanges:[{...ranges[0],until:4}]},{floorPlans:{48:{split:true}}}
  ])assert.throws(()=>changed(revived,invalid),/第 1 项/)
  assert.throws(()=>changed(compact,{floorPlans:{1:{use:'office'}}}),/超过建筑层数/)
  // Dormant plans are checked against the current footprint when the floor reappears.
  const wide=fitted(building({split:false}),3,at(20,1,1))
  const narrow=changed(wide,{floors:1,width:11})
  assert.throws(()=>changed(narrow,{floors:4}),/第 4 层摆件 1/)
  assert.equal(changed(narrow,{floors:4,resetFloors:[3]}).floorPlans,undefined)
})

test('detail limits count expanded floor instances, including repeated boxes and copied levels',t=>{
  const details=Array.from({length:128},(_,i)=>at(1,1,1,i===127?brick:stone))
  const base=freeze(building({width:11,depth:11,floors:48,furnished:false,split:false}))
  const start=performance.now()
  const max=freeze(changed(base,{floorRanges:[range(0,7,{details})]}))
  const copied=valid(copyLevels(fitted(base,0,...details),0,0,7,'interior'))
  assert.deepEqual(copied,max)
  assert.equal(read(max,max.x+1,max.y+36,max.z+1),brick)
  assert.equal(read(max,max.x+1,max.y+41,max.z+1),air)
  const backed=serialize(project(max),initialView())
  assert.deepEqual(parseProject(backed).objects[0].floorPlans,max.floorPlans)
  t.diagnostic('1,024 detail placements, range and copy, two clipped reads and round-trip '+(performance.now()-start).toFixed(1)+' ms')
  assert.throws(()=>changed(max,{floorPlans:{8:{details:[at(1,1,1)]}}}),/1,024/)
  assert.throws(()=>changed(base,{floorRanges:[range(0,8,{details})]}),/1,024/)
  assert.throws(()=>valid(copyLevels(max,0,8,8,'all')),/1,024/)
  assert.throws(()=>changed(base,{floorPlans:{0:{details:[...details,details[0]]}}}),/128/)
  const shift=changed(max,{resetFloors:[0],floorRanges:[range(8,8,{details})]})
  assert.deepEqual(shift.floorPlans[8].details,details)
  assert.equal(shift.floorPlans[0],undefined)
  assert.equal(serialize(project(max),initialView()),backed)
})

test('operation and volume budgets cover edited envelopes even if the final change is tiny',()=>{
  const b=freeze(building({width:11,depth:11,floors:48}))
  const batch=Array.from({length:32},(_,i)=>edit({floorRanges:[range(i,47,{doorOffset:i})]}))
  const p=freeze(project(b))
  const result=proposal(text(...batch),p)
  assert.equal(result.notes.length,32)
  assert.equal(result.objects[0].floorPlans[47].doorOffset,31)
  assert.throws(()=>proposal(text(...batch,batch[0]),p),/32/)
  // 250 × 500 × (1 × 5 + 3) is exactly one million cells, measured without rasterizing.
  const exact=building({width:250,depth:500,floors:1})
  assert.equal(changed(exact,{finish:'warm'}).finish,'warm')
  assert.throws(()=>changed(exact,{width:251}),/100 万格/)
  assert.throws(()=>changed(exact,{width:11,depth:11},{finish:'cool'}),/第 2 项.*100 万格/)
  assert.throws(()=>proposal(text(...batch.slice(0,31),edit({floorPlans:{47:{details:[at(7,1,3)]}}})),p),/第 32 项.*楼梯/)
  assert.equal(p.objects[0],b)
  assert.equal(b.floorPlans,undefined)
})

test('small construction clips near both world limits stay local on a 512 × 512 × 48-storey building',async t=>{
  // The full envelope exceeds 63 million cells. Repeated large boxes must stay
  // as definitions while the renderer and compiler evaluate just the clip.
  const limit=29_999_983
  const details=Array.from({length:127},()=>[1,1,1,506,4,510,stone])
  details.push(at(510,4,510,brick))
  const b={...building({width:512,depth:512,floors:48,furnished:false,split:false}),x:-limit,y:-63,z:limit-511}
  assert.deepEqual(bounds(b),{minX:-limit,minY:-63,minZ:limit-511,maxX:-limit+511,maxY:179,maxZ:limit})
  const source=freeze(valid(copyLevels(fitted(b,47,...details),47,40,47,'all')))
  const start=performance.now()
  for(const [turns,[u,v]] of [[510,510],[1,510],[1,1],[510,1]].entries()){
    const item={...source,rotation:turns*90}
    const x=b.x+u,z=b.z+v,y=b.y+47*5+4
    const area={minX:x-1,maxX:x+1,minZ:z-1,maxZ:z+1,minY:y,maxY:y}
    const result=await compile({op:'patch',items:[item],area,zones:[],old:[],flat:b.y})
    assert.deepEqual(result.problems,[])
    const {changes,palette}=JSON.parse(result.text)
    assert.equal(changes.length,9)
    assert.deepEqual(changes.filter(c=>palette[c[3]]===brick).map(c=>c.slice(0,3)),[[x,y,z]])
    assert.equal(read(item,x,y-5,z),brick)
    assert.equal(read(item,x,y-40,z),air)
  }
  t.diagnostic('four rotated 3 × 3 construction clips and eight single-cell reads '+(performance.now()-start).toFixed(1)+' ms')
})

test('invalid architecture settings, floor keys, malformed boxes and air-like surfaces cannot survive project import',()=>{
  const roundTrip=item=>parseProject(serialize(project(item),initialView()))
  for(const invalid of [
    {bay:2},{bay:10},{bay:3.1},{bay:'5'},{facade:'toString'},{crown:'greenhouse'},
    {use:'Library'},{finish:null},{trim:'air[]'},{partition:'void_air[bad=1]'}
  ]){
    assert.throws(()=>validateArchitecture(invalid))
    assert.throws(()=>roundTrip({...building(),...invalid}))
  }
  for(const k of ['-1',' 1','00','01','1e0','48','NaN','__proto__','constructor']){
    const plans={[k]:{split:false}}
    assert.throws(()=>validatePlans(plans),/楼层/)
    assert.throws(()=>roundTrip(building({floorPlans:plans})),/楼层/)
  }
  const tooLong='a'.repeat(257)
  const malformed=[
    [1,1,1,1,1,1],at(0,1,1),at(1,5,1),at(1,2,511),at(1,2.25,1),
    [2,1,1,1,1,1,stone],[1,1,2,1,1,1,stone],[1,4,1,1,3,1,stone],
    ...[null,1,{},' AIR ','air','cave_air','minecraft:void_air','bad name','stone[axis=]',
      'oak_stairs[facing=east,facing=north]',tooLong].map(s=>at(1,1,1,s))
  ]
  const badPlans=[null,[],{split:1},{furnished:'true'},{partitionOffset:513},{doorOffset:-513},
    {doorOffset:0.5},{facade:'auto'},{crown:'plant'},{details:{}},{floor:'air'},{partition:''},
    ...malformed.map(box=>({details:[box]}))]
  for(const plan of badPlans){
    assert.throws(()=>validatePlans({0:plan}))
    assert.throws(()=>roundTrip(building({floorPlans:{0:plan}})))
    assert.throws(()=>changed(building(),{floorRanges:[range(0,0,plan)]}),/第 1 项/)
  }
  validatePlans({47:{doorOffset:-512,partitionOffset:512,details:[at(510,4,510)]}})
})

test('all AI material paths reject control blocks and unimported mods, registry checks catch unknown vanilla states',()=>{
  const b=freeze(building({width:11,depth:11,floors:1,split:false,furnished:false}))
  const p=freeze(project(b))
  for(const state of ['command_block','minecraft:structure_void','jigsaw','demo:unlisted']){
    for(const set of [
      {trim:state},{partition:state},{floorPlans:{0:{floor:state}}},
      {floorRanges:[range(0,0,{partition:state})]},
      {floorPlans:{0:{details:[at(1,1,1,state)]}}},
      {floorRanges:[range(0,0,{details:[at(1,1,1,state)]})]}
    ])assert.throws(()=>changed(b,set),/控制方块|未导入模组方块/)
  }
  const check=state=>trial(text(edit({floorRanges:[range(0,0,{details:[at(1,1,1,state)]})]})),p,undefined,{})
  assert.throws(()=>check('oak_stairs[facing=up]'),/属性|取值/)
  assert.throws(()=>check('polished_andesite[direction=north]'),/属性|取值/)
  for(const [state,reason] of [['minecraft:imaginary_box',/未.*注册/],['minecraft:chest',/实体/]]){
    const out=check(state)
    assert.equal(out.valid,false)
    assert.match(out.issues.join(' '),reason)
  }
  assert.equal(check('oak_stairs[facing=north]').valid,true)
})
