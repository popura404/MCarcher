import test from 'node:test'
import assert from 'node:assert/strict'
import {bundle} from './bundle.mjs'

const {auditBuilding,makeBuilding,buildingPlan,floorLayout,generate,transformXZ,transformState,objectBounds,FLOOR_HEIGHT:H}=bundle([
  "export {auditBuilding} from './src/building-audit.ts'",
  "export {makeBuilding,buildingPlan,generate,transformState,objectBounds,FLOOR_HEIGHT} from './engine/index.ts'",
  "export {transformXZ} from './engine/states.ts'",
  "export {floorLayout} from './engine/buildings.ts'"
].join('\n'))
const building=(options={})=>makeBuilding('draft',-10003,-25,20481,options)
const rotations=[0,90,180,270]
const point=(b,x,y,z)=>{
  const [xx,zz]=transformXZ(x,z,b.width,b.depth,b.rotation/90,false)
  return {x:b.x+xx,y:b.y+y,z:b.z+zz}
}
function connected(a){
  assert.equal(a.complete,true)
  assert.equal(a.reachableFloors,a.floors)
  assert.deepEqual(a.issues.filter(i=>!['windows','lights'].includes(i.kind)),[])
  for(const l of a.levels){
    assert(l.reachable>0 && l.reachable<=l.walkable)
    assert.equal(l.reachableDoors,l.doors)
    assert.equal(l.reachableStairs,l.index+1===a.floors?0:2)
  }
}

test('rotated entry, aligned door approaches and both stair landings lead to all storeys',()=>{
  for(const style of ['residential','shop','warehouse']){
    const base=building({style,doorOffset:2})
    const reference=auditBuilding(base)
    assert(reference.checks.every(c=>c.pass),JSON.stringify(reference))
    for(const rotation of rotations){
      const b={...base,rotation},before=structuredClone(b)
      const a=auditBuilding(b),p=buildingPlan(b)
      connected(a)
      assert.deepEqual(a.entry,point(b,p.doorX+Math.floor((p.doorWidth-1)/2),1,b.depth-1))
      assert.equal(a.entryWidth,style==='shop'?2:style==='warehouse'?5:1)
      assert.deepEqual(a.levels,reference.levels)
      assert.deepEqual(b,before)
    }
  }
})

test('one open floor counts exact interior feet positions without facade cells or roof lights',()=>{
  const b=building({style:'shop',floors:1,width:16,depth:13,rotation:90,split:false,furnished:false,
    glass:'demo:window[facing=east]',facade:'ribbon',crown:'garden'})
  const a=auditBuilding(b),level=a.levels[0]
  connected(a)
  assert.equal(level.y,b.y)
  assert.equal(level.walkable,(b.width-2)*(b.depth-2))
  assert.equal(level.reachable,level.walkable)
  assert.equal(level.doors,0)
  assert.equal(level.stairs,0)
  const box=objectBounds(b)
  let windows=0,lights=0,externalLights=0
  generate([b],(x,y,z,s)=>{
    const edge=x===box.minX||x===box.maxX||z===box.minZ||z===box.maxZ
    if(edge&&y>b.y&&y<b.y+H&&s===transformState(b.glass,b.rotation))windows++
    if(s==='minecraft:sea_lantern'){
      if(edge||y>b.y+H)externalLights++
      else lights++
    }
  })
  assert(windows>0&&lights>0&&externalLights>0)
  assert.equal(level.windows,windows)
  assert.equal(level.lights,lights)
})

test('warehouse upper void has no supporting floor and the roof lights above it belong to the hall',()=>{
  for(const rotation of rotations){
    const b=building({style:'warehouse',width:31,depth:21,floors:2,furnished:false,split:false,rotation})
    const a=auditBuilding(b),[hall,office]=a.levels
    connected(a)
    assert.equal(hall.lights,11)
    assert.equal(office.lights,3)
    assert(office.walkable<(b.width-buildingPlan(b).partitionX-2)*(b.depth-2))
    assert(hall.walkable>3*office.walkable)
    assert.equal(office.walkable,office.reachable)
    assert.equal(hall.doors+office.doors,0)
  }
})

test('minimum footprints and moved room walls preserve doors without treating seats as stair flights',()=>{
  for(const style of ['residential','shop','warehouse'])for(const [width,depth] of [[11,11],[17,13],[31,21]]){
    const b=building({style,width,depth,rotation:270,floors:4,doorOffset:200,floorPlans:{
      0:{split:true,partitionOffset:-99,doorOffset:99},
      1:{split:true,partitionOffset:99,doorOffset:-99},
      2:{split:false,furnished:false},
      3:{split:true,partitionOffset:-99,doorOffset:-99}
    }})
    const a=auditBuilding(b)
    connected(a)
    assert.equal(a.levels[2].doors,0)
    assert.equal(a.levels[1].doors,depth===11?0:depth===13?1:3)
    assert.deepEqual(a.levels.map(l=>l.y),[b.y,b.y+5,b.y+10,b.y+15])
  }
})

test('missing supports, empty windows and a blocked upper landing report world coordinates and advice',()=>{
  const b=building({style:'residential',floors:2,rotation:90,glass:'minecraft:air',floorPlans:{1:{floor:'minecraft:water'}}})
  const a=auditBuilding(b),p=buildingPlan(b)
  assert.equal(a.reachableFloors,1)
  assert.equal(a.levels[0].reachableStairs,0)
  assert.equal(a.levels[1].reachableDoors,0)
  assert.equal(a.levels[1].reachable,0)
  assert(a.levels.every(l=>l.windows===0))
  for(const kind of ['stairs','door','space','windows'])assert(a.issues.some(i=>i.kind===kind&&i.detail))
  assert.deepEqual(a.issues.find(i=>i.kind==='stairs').at,point(b,p.stairX,H+1,p.stairZ-1))
  const broken=auditBuilding({...b,floor:'minecraft:air',floorPlans:undefined})
  assert.equal(broken.reachableFloors,0)
  assert.deepEqual(broken.issues.find(i=>i.kind==='entrance').at,broken.entry)
  assert(broken.checks.some(c=>!c.pass&&c.detail.includes(String(broken.entry.x))))
})

test('an authored box at head height blocks an interior door while an overhead decoration does not',()=>{
  const base=building({style:'residential',width:21,depth:19,rotation:270,floors:1,furnished:false})
  const {doorX:x,frontZ:z}=floorLayout(base,0)
  const audit=y=>auditBuilding({...base,floorPlans:{0:{details:[[x,y,z-1,x,y,z-1,'minecraft:stone']]}}})
  const blocked=audit(2)
  assert.deepEqual(blocked.issues.find(i=>i.kind==='door').at,point(base,x,1,z))
  assert.equal(blocked.levels[0].reachableDoors,0)
  connected(audit(3))
})

test('a disconnected room behind custom furniture is located without counting decorative pockets as rooms',()=>{
  const b=building({style:'shop',width:17,depth:17,floors:1,split:false,furnished:false,
    floorPlans:{0:{details:[[1,2,8,15,2,8,'minecraft:bookshelf']]}}})
  const a=auditBuilding(b),issue=a.issues.find(i=>i.kind==='space')
  assert.equal(a.reachableFloors,1)
  assert.equal(a.levels[0].reachable,15*7)
  assert.equal(a.levels[0].walkable,15*14)
  assert(issue.at.z<b.z+8)
  assert.match(issue.detail,/3×3/)
})

test('dense rotated fit-outs preserve final writes and lamp counts across clipped tile edges',()=>{
  const boxes=[[27,2,27,35,2,35,'minecraft:stone'],[30,2,29,33,2,33,'minecraft:sea_lantern']]
  const withCopies=count=>building({width:57,depth:39,floors:4,style:'shop',rotation:90,furnished:false,split:false,
    floorPlans:Object.fromEntries(Array.from({length:4},(_,i)=>[i,{details:Array(count).fill(boxes).flat()}]))})
  const one=auditBuilding(withCopies(1)),many=auditBuilding(withCopies(64))
  assert.deepEqual(many,one)
  assert(many.levels.every(l=>l.lights>=20))
})

test('mixed-use 29 by 23 by 8 floors retain all room and stair routes through new facades',t=>{
  const floorPlans=Object.fromEntries(['retail','lobby','cafe','office','library','meeting','apartment','auto'].map((use,i)=>[i,{
    use,finish:i%2?'warm':'cool',facade:['loggia','frame','masonry','ribbon'][i%4],
    partitionOffset:i%3-1,doorOffset:i%4-1,split:i>0,partition:'minecraft:bricks',floor:'minecraft:stone'
  }]))
  const b=building({style:'shop',width:29,depth:23,floors:8,bay:4,crown:'plant',floorPlans})
  const expected=auditBuilding(b)
  const t0=performance.now()
  for(const rotation of rotations){
    const a=auditBuilding({...b,rotation})
    connected(a)
    assert.deepEqual(a.levels,expected.levels)
    assert(a.levels.every(l=>l.windows>0&&l.lights>0))
    assert.equal(a.levels.reduce((n,l)=>n+l.reachableDoors,0),21)
  }
  t.diagnostic('mean warmed audit over four rotations '+((performance.now()-t0)/4).toFixed(2)+' ms')
})

test('oversized geometry is refused before any generation, while all 48 compact storeys fit',()=>{
  const large=building({width:512,depth:512,floors:48,rotation:270,wall:'invalid block!'})
  const a=auditBuilding(large)
  assert.equal(a.complete,false)
  assert.equal(a.floors,48)
  assert.equal(a.checks.length,1)
  assert.equal(a.checks[0].pass,false)
  assert.match(a.checks[0].detail,/上限/)
  assert.deepEqual([a.levels,a.issues],[[],[]])
  connected(auditBuilding(building({width:11,depth:11,floors:48,style:'residential'})))
})
