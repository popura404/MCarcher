import test from 'node:test'
import assert from 'node:assert/strict'
import {bundle} from './bundle.mjs'

const {makeBuilding,inspectBuilding,buildingPlan,floorLayout,transformXZ,generate}=bundle([
  "export {makeBuilding,buildingPlan,generate} from './engine/index.ts'",
  "export {floorLayout} from './engine/buildings.ts'",
  "export {transformXZ} from './engine/states.ts'",
  "export {inspectBuilding} from './src/inspect-building.ts'"
].join('\n'))
const building=(options={})=>makeBuilding('test',-10003,-28,20481,
  {style:'residential',width:23,depth:17,floors:3,...options})
const world=(p,x,y,z)=>({
  x:p.origin.x+x*p.xStep.x+z*p.zStep.x,y:p.origin.y+y,z:p.origin.z+x*p.xStep.z+z*p.zStep.z
})

test('default response is a bounded audit without names, paths, other settings or box arrays',()=>{
  const b=building({name:'C:\\private\\design',privateData:{x:'private'},floorPlans:{
    1:{details:[[3,1,1,3,1,1,'demo:private_material']]}
  }})
  const a=inspectBuilding(b)
  const text=JSON.stringify(a)
  assert.equal(a.complete,true)
  assert.equal(a.levels.length,b.floors)
  assert.equal(a.reachableFloors,b.floors)
  assert.equal(a.issueCount,a.issues.length)
  assert(a.checks.length>0)
  assert(!('plan' in a))
  assert.doesNotMatch(text,/private|details|ascii|legend/)
  assert(Buffer.byteLength(text)<4096)
})

test('rotations retain the local plan, and the reported basis maps each door to an actual paired world door',()=>{
  const base=building({style:'shop',facade:'frame',crown:'garden',floorPlans:{1:{
    partitionOffset:-1,doorOffset:2,use:'meeting',finish:'industrial',split:true
  }}})
  for(const i of [0,1,2]){
    const ref=inspectBuilding(base,i).plan
    for(const rotation of [0,90,180,270]){
      const b={...base,rotation}
      const a=inspectBuilding(b,i),p=a.plan
      assert.deepEqual(p.ascii,ref.ascii)
      assert.equal(p.ascii.length,b.depth)
      assert.equal(p.height,5)
      assert.equal(p.y,b.y+5*i)
      assert.equal(p.worldFront,['south','west','north','east'][rotation/90])
      for(const row of p.ascii){
        assert.equal(row.length,b.width)
        assert.match(row,/^[\x20-\x7e]+$/)
        for(const c of row)assert(p.legend[c])
      }
      for(const [x,z] of [[0,0],[3,2],[b.width-1,b.depth-1]]){
        const [dx,dz]=transformXZ(x,z,b.width,b.depth,rotation/90,false)
        assert.deepEqual(world(p,x,2,z),{x:b.x+dx,y:b.y+i*5+2,z:b.z+dz})
      }
      const doors=new Map()
      generate([b],(x,y,z,s)=>{
        if(s.startsWith('minecraft:oak_door['))doors.set([x,y,z].join(','),s)
      },{minY:p.y+1,maxY:p.y+2})
      assert.equal(doors.size,p.doors.length*2)
      for(const d of p.doors){
        assert.equal(p.ascii[d.z][d.x],d.kind==='entry'?'E':'D')
        const {x,y,z}=world(p,d.x,1,d.z)
        const lower=doors.get([x,y,z].join(','))
        assert.equal(doors.get([x,y+1,z].join(',')),lower.replace('half=lower','half=upper'))
        for(const [x0,z0,x1,z1] of p.partitions)
          assert(d.x<x0||d.x>x1||d.z<z0||d.z>z1,'wall segment extends across a door')
      }
      if(i===1){
        assert.equal(p.layout.use,'meeting')
        assert.equal(p.layout.finish,'industrial')
        assert.equal(p.doors.filter(d=>d.kind==='inner').length,3)
        assert.equal(p.layout.doorOffset,floorLayout(b,i).doorOffset)
      }
      if(i===0)assert.deepEqual(world(p,p.entry.x,1,p.entry.z),a.entry)
    }
  }
})

test('warehouse hall, passage, office, railing and both stair lanes are distinguished',()=>{
  const b=building({style:'warehouse',width:31,depth:21,floors:2,rotation:270,split:false,furnished:false})
  const {partitionX:x,stairX:sx,stairZ:sz,passageZ:z,doorX,doorWidth}=buildingPlan(b)
  const ground=inspectBuilding(b,0).plan,upper=inspectBuilding(b,1).plan
  assert.equal(ground.ascii.at(-1).slice(doorX,doorX+doorWidth),'E'.repeat(doorWidth))
  assert.equal(ground.doors.length,3)
  assert.equal(ground.ascii[z-1][x],'|')
  assert.equal(ground.ascii[z][x],'+')
  assert.equal(ground.ascii[z+1][x],'+')
  assert.equal(upper.ascii[z][x],'|')
  assert.equal(upper.ascii[5][3],'~')
  assert.equal(upper.ascii[sz][sx-1],'=')
  assert.deepEqual(ground.stairs.shaft,[sx,sz,sx+1,sz+4])
  assert.equal(ground.stairs.down,false)
  assert.equal(upper.stairs.up,false)
  for(let k=0;k<5;k++)assert.equal(ground.ascii[sz+k].slice(sx,sx+2),'^^')
  assert.equal(upper.ascii[sz].slice(sx,sx+2),'vv')
  assert.equal(upper.ascii[sz+1].slice(sx,sx+2),'~~')
})

test('selected detail boxes preserve local directions and edits, depict head clearance and omit other storeys',()=>{
  const b=building({rotation:90,split:false,furnished:false,floorPlans:{
    0:{details:[[3,1,2,3,2,2,'demo:unshared']]},
    1:{details:[[4,1,2,6,1,2,'minecraft:oak_stairs[facing=south,half=bottom,shape=straight]'],
      [3,3,2,3,3,2,'minecraft:bookshelf'],[7,4,2,7,4,2,'minecraft:ochre_froglight[axis=y]']]}
  }})
  const before=structuredClone(b)
  const a=inspectBuilding(b,1)
  assert.deepEqual(a.plan.details,b.floorPlans[1].details)
  assert.equal(a.plan.ascii[2].slice(3,8),'+FFFL')
  assert.doesNotMatch(JSON.stringify(a),/unshared/)
  a.plan.details[0][6]='minecraft:bedrock'
  assert.deepEqual(b,before)
})

test('blocked doorway issue reports both local feet and world coordinates and stays ahead of truncated issues',()=>{
  const b=building({floors:16,glass:'minecraft:air',rotation:180,furnished:false})
  const index=14,{frontZ,doorX:x}=floorLayout(b,index)
  const z=frontZ-1
  b.floorPlans={[index]:{details:[[x,2,z,x,2,z,'minecraft:stone']]}}
  const a=inspectBuilding(b,index),p=a.plan
  assert(a.issueCount>8)
  assert.equal(a.issues.length,8)
  assert.equal(a.issues[0].index,index)
  const i=a.issues.find(q=>q.kind==='door'&&q.index===index)
  assert.deepEqual(i.local,{x,y:1,z:frontZ})
  assert.deepEqual(i.at,world(p,x,1,frontZ))
  assert.equal(p.ascii[z][x],'F')
  assert.equal(p.ascii[frontZ][x],'D')
})

test('oversized audit or ASCII maps give explicit omissions and only return the addressed bounded fit-out',()=>{
  const state='demo:'+'a'.repeat(251)
  const details=Array.from({length:128},()=>[2,1,3,2,1,3,state])
  const b=building({width:512,depth:512,floors:48,wall:'invalid wall!',floorPlans:{47:{details}}})
  const a=inspectBuilding(b,47)
  assert.equal(a.complete,false)
  assert.match(a.plan.omitted,/巡检上限/)
  assert(!('ascii' in a.plan))
  assert.deepEqual(a.plan.details,details)
  assert(Buffer.byteLength(JSON.stringify(a))<45000)
  assert.equal(inspectBuilding(b,46).plan.details.length,0)
  assert.throws(()=>inspectBuilding({...b,floorPlans:{47:{details:[...details,details[0]]}}},47),/128/)
  assert.throws(()=>inspectBuilding({...b,floorPlans:{47:{details:[[2,1,2,2,1,2,state+'x']]}}},47),/256/)
  for(const [width,depth] of [[96,96],[129,11]]){
    const q=inspectBuilding(building({width,depth,floors:1}),0)
    assert(q.complete)
    assert.match(q.plan.omitted,/平面图上限/)
    assert(!('ascii' in q.plan))
  }
})

test('level must be an in-range zero-based integer, checked before generating a plan',()=>{
  for(const v of [-1,1.25,3,'1',null,NaN,Infinity])assert.throws(()=>inspectBuilding(building({wall:'invalid wall!'}),v),/level/)
})
