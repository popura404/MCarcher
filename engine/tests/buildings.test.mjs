import test from 'node:test'
import assert from 'node:assert/strict'
import { crc32 } from 'node:zlib'
import { makeBuilding, makePrefab, makeRoad, generate, buildingPlan, objectBounds, captureTemplate, exportSchem, importTemplate, AIR, FLOOR_HEIGHT } from '../index.ts'
import { floorLayout } from '../buildings.ts'
import { transformXZ } from '../states.ts'
import { baked, read, verifySingle, verifyClipped, parse, key } from './util.mjs'

const compass=['north','east','south','west']
const door=(s)=>s?.startsWith('minecraft:oak_door[')
const stair=(s)=>s?.startsWith('minecraft:oak_stairs[')
const passage=(s)=>s===AIR||door(s)
const motions=[[0,-1],[1,0],[0,1],[-1,0]]

/** Walk from the main opening. Floors have two blocks of head clearance.
 * No jump/flying/gap edges. Only north-facing treads can add height in the
 * original plan. In the rotated plan paths must approach the rotated tread.
 * A matched closed wooden door is traversable by opening it. */
function checkPlan(o){
  const m=baked([o],undefined,true)
  const b=objectBounds(o)
  const rc=(x,y,z)=>read(m,x,y,z)
  const cell=(x,y,z)=>{
    const local=transformXZ(x,z,o.width,o.depth,o.rotation/90,false)
    return [o.x+local[0],o.y+y,o.z+local[1]]
  }
  const room=(x,y,z)=>passage(rc(x,y+1,z))&&passage(rc(x,y+2,z))
  function validFloor(x,y,z){
    const block=rc(x,y,z)
    if(block===undefined||passage(block)||!room(x,y,z))return false
    if(stair(block))return true
    return ((y-o.y)%FLOOR_HEIGHT)===0&&y<b.maxY-2
  }
  const {stairX:sx,stairZ:sz,doorX,partitionX}=buildingPlan(o)
  const entrance=cell(doorX,0,o.depth-1)
  assert.ok(validFloor(...entrance),'entrance '+JSON.stringify(o))
  const todo=[entrance],seen=new Set([key(...entrance)])
  for(let i=0;i<todo.length;i++){
    const [x,y,z]=todo[i]
    for(let dir=0;dir<4;dir++)for(const rise of [-1,0,1]){
      const [dx,dz]=motions[dir]
      const xx=x+dx,yy=y+rise,zz=z+dz
      const k=key(xx,yy,zz)
      if(seen.has(k)||!validFloor(xx,yy,zz))continue
      if(rise){
        const t=rise>0?rc(xx,yy,zz):rc(x,y,z)
        if(!stair(t)||!t.includes('facing='+compass[(dir+(rise>0?0:2))%4]))continue
      }
      todo.push([xx,yy,zz]);seen.add(k)
    }
  }
  function verifyAt(x,y,z,desc){
    const p=cell(x,y,z)
    assert.ok(seen.has(key(...p)),desc+' '+key(...p)+' '+JSON.stringify(o))
  }
  if(o.style==='warehouse'){
    verifyAt(0,0,buildingPlan(o).westDoorZ,'west entrance')
    verifyAt(buildingPlan(o).doorOfficeX,0,o.depth-1,'office entrance')
  }
  for(let f=1;f<o.floors;f++){
    const y=f*FLOOR_HEIGHT
    verifyAt(sx,y,sz-1,'upper landing')
    verifyAt(sx+1,y,sz-1,'upper landing 2')
    if(!o.floorPlans&&o.split&&sz>=5&&o.width-partitionX-2>=8){
      verifyAt(partitionX+3,y,sz-4,'north room')
      verifyAt(partitionX+3,y,sz+1,'south room')
      verifyAt(sx-2,y,Math.min(o.depth-2,sz+8),'side room')
    }
  }
  if(o.floorPlans)for(let f=0;f<o.floors;f++){
    const y=f*FLOOR_HEIGHT,layout=floorLayout(o,f)
    if(f+1<o.floors){
      verifyAt(sx,y,sz+5,'lower landing')
      verifyAt(sx+1,y,sz+5,'lower landing 2')
    }
    if(!layout.split)continue
    const verifyDoor=(x,z,dx,dz)=>{
      assert.ok(door(rc(...cell(x,y+1,z))),'missing door at '+[x,y,z])
      verifyAt(x-dx,y,z-dz,'room approach')
      verifyAt(x+dx,y,z+dz,'room exit')
    }
    verifyDoor(layout.doorX,layout.frontZ,0,1)
    if(layout.kind==='office'){
      verifyDoor(layout.doorX,layout.backZ,0,1)
      verifyDoor(layout.sideX,layout.doorZ,1,0)
    }
  }
  for(const [k,s] of m)if(door(s)){
    const [x,y,z]=parse(k),upper=s.includes('half=upper')
    assert.equal(rc(x,y+(upper?-1:1),z),s.replace(upper?'half=upper':'half=lower',upper?'half=lower':'half=upper'))
    if(!upper)assert.ok(seen.has(key(x,y-1,z)),'door unreachable '+k+' '+JSON.stringify(o))
  }
  return m
}

test('31×21 plan has clear 5-wide loading, stairs, office corridor and atrium',()=>{
  const o=makeBuilding('w',100,64,-100)
  assert.deepEqual(buildingPlan(o),{width:31,depth:21,floors:2,partitionX:20,stairX:27,stairZ:8,doorX:8,doorWidth:5,westDoorZ:15,doorOfficeX:22,passageZ:14})
  const m=checkPlan(o)
  for(let y=1;y<=6;y++)for(let x=8;x<=12;x++)assert.equal(read(m,100+x,64+y,-80),AIR)
  assert.equal(read(m,110,69,-90),AIR)
  for(let i=1;i<=5;i++)assert.match(read(m,127,64+i,-87-i),/oak_stairs\[facing=north/)
  assert.equal(read(m,120,71,-88),o.glass)
  assert.ok(door(read(m,123,70,-95)))
  assert.ok(door(read(m,123,70,-92)))
  const opened=checkPlan({...o,split:false})
  assert.equal(read(opened,123,70,-95),AIR)
  for(const [k,s] of opened){
    const [x,y]=parse(k)
    if(y<=69||x<=120)assert.equal(s,m.get(k),'changed floor/atrium: '+k)
  }
})
test('Every style and orientation, compact footprints and upper floors are walkable',()=>{
  for(const style of ['warehouse','residential','shop'])for(const rotation of [0,90,180,270]){
    for(const [width,depth,floors] of [[11,11,1],[11,11,3],[12,13,2],[13,13,4],[15,15,2],[17,19,4],[30,24,3]]){
      const o=makeBuilding('b',-347,45,910,{style,width,depth,floors,rotation})
      checkPlan(o)
    }
    checkPlan(makeBuilding('b',-347,-18,910,{style,rotation,doorOffset:-150,furnished:false,split:false}))
    checkPlan(makeBuilding('b',-347,-18,910,{style,rotation,doorOffset:150}))
  }
})
test('A clipped building occupies precisely the requested bounds regardless of rotation',()=>{
  for(const rotation of [0,90,180,270]){
    const o=makeBuilding('A',-8,60,-14,{width:37,depth:15,floors:3,rotation})
    const m=verifySingle(o)
    assert.equal(m.size,37*15*(3*FLOOR_HEIGHT+3))
    verifyClipped([o],[
      {minX:-16,minY:54,minZ:-20,maxX:-1,maxY:66,maxZ:3},
      {minX:0,minY:68,minZ:0,maxX:17,maxY:80,maxZ:16},
      {minX:-3,minY:65,minZ:-3,maxX:3,maxY:65,maxZ:3}
    ])
    assert.deepEqual(baked([o]),baked([{...o,rotation:rotation+360}]))
  }
})
test('A warehouse can become a reusable prefab and be repositioned above an existing road',async()=>{
  const building=makeBuilding('W',-52,-26,300)
  const source=baked([building]),bounds=objectBounds(building)
  const captured=captureTemplate('warehouse',bounds,(x,y,z)=>read(source,x,y,z))
  const loaded=await importTemplate(await exportSchem(captured))
  const copy=makePrefab('B',30,64,-15,loaded,{includeAir:true})
  const target={...building,x:copy.x,y:copy.y,z:copy.z}
  const road=makeRoad('access',[{x:40,y:64,z:3},{x:40,y:64,z:42}],{width:5,sidewalk:1})
  assert.deepEqual(baked([copy,road]),baked([target,road]))
  verifyClipped([building,copy,road],[
    {minX:31,minY:60,minZ:-12,maxX:48,maxY:74,maxZ:5},
    {minX:-52,minY:-24,minZ:306,maxX:-31,maxY:-15,maxZ:322}
  ])
})

test('legacy buildings emit the same states and coordinates without floor overrides',()=>{
  // Captured before per-floor editing, including small wings and atypical
  // outer door positions. These cover ceilings, furnishing and empty cells.
  const samples=[
    [{style:'warehouse'},3442565743],
    [{style:'warehouse',width:13,depth:22,floors:4,rotation:270},285834639],
    [{style:'warehouse',width:29,depth:15,floors:3,split:false},2931329090],
    [{style:'residential',rotation:90},2258613101],
    [{style:'residential',width:14,depth:13,floors:2,doorOffset:4},605518603],
    [{style:'shop',rotation:180},2428435454],
    [{style:'shop',width:26,depth:24,floors:4,furnished:false},4171769488],
    [{style:'warehouse',width:42,depth:29,floors:3,rotation:90},3201868522]
  ]
  for(const [options,expected] of samples){
    const b=makeBuilding('b',-12,61,20,options)
    for(const o of [b,{...b,floorPlans:{0:{},1:{doorOffset:0,partitionOffset:0},99:{split:false}}}]){
      let lines=''
      generate([o],(x,y,z,s)=>{lines+=x+','+y+','+z+'='+s+'\n'})
      assert.equal(crc32(Buffer.from(lines)),expected)
    }
  }
})

test('a second-floor edit moves three office walls and doors but keeps atrium, stairs, rails and all other floors',()=>{
  const original=makeBuilding('w',0,0,0,{floors:4})
  const floorPlans=Object.freeze({1:Object.freeze({split:true,furnished:false,partitionOffset:-1,doorOffset:-1})})
  const edited={...original,floorPlans}
  const old=baked([original]),now=checkPlan(edited)
  assert.deepEqual(buildingPlan(original),buildingPlan(edited))
  assert.deepEqual(floorLayout(edited,1),{
    kind:'office',split:true,furnished:false,partitionRange:[-4,4],doorRange:[-2,3],
    partitionOffset:-1,doorOffset:-1,frontZ:4,backZ:7,sideX:24,doorX:22,doorZ:15
  })
  for(const [x,z] of [[22,4],[22,7],[24,15]])assert.ok(door(read(now,x,6,z)))
  for(const [x,z] of [[23,5],[23,8],[25,16]])assert.equal(read(now,x,6,z),AIR)
  assert.equal(read(old,21,6,9),'minecraft:bookshelf')
  assert.equal(read(now,21,6,9),AIR)
  for(const [k,state] of old){
    const [x,y,z]=parse(k)
    if(y<6||y>=10||x<=20||x===30||z===0||z===20||x>=26&&z>=8&&z<=13)
      assert.equal(now.get(k),state,'protected structure changed: '+k)
  }
})

test('a floor can opt in or out independently of the building defaults',()=>{
  const b=makeBuilding('b',0,0,0,{floors:3,split:false,furnished:false})
  const sparse={...b,floorPlans:{1:{split:true,furnished:true}}}
  const defaults=makeBuilding('b',0,0,0,{floors:3})
  const open=baked([b]),closed=baked([defaults]),changed=checkPlan(sparse)
  const inverse=checkPlan({...defaults,floorPlans:{1:{split:false,furnished:false}}})
  for(const [k,off] of open){
    const [,y]=parse(k),second=y>=5&&y<10,on=closed.get(k)
    assert.equal(changed.get(k),second?on:off,k)
    assert.equal(inverse.get(k),second?off:on,k)
  }
  const warehouse=checkPlan({...defaults,floorPlans:{0:{split:true,doorOffset:-1}}})
  assert.ok(door(read(warehouse,22,1,6)))
  for(const [k,s] of closed){
    const [x,y,z]=parse(k)
    if(y>=5||x<=20||x===30||z===0||z===20)assert.equal(warehouse.get(k),s,k)
  }
})

test('wall and door limits respect compact footprints and keep room approaches reachable',()=>{
  const limits=makeBuilding('w',0,0,0,{floors:4,floorPlans:{
    1:{partitionOffset:-9999,doorOffset:9999},
    2:{partitionOffset:9999,doorOffset:-9999},
    3:{partitionOffset:Infinity,doorOffset:NaN}
  }})
  const a=floorLayout(limits,1),b=floorLayout(limits,2)
  assert.deepEqual([a.frontZ,a.backZ,a.sideX,a.doorX,a.doorZ],[2,4,24,23,19])
  assert.deepEqual([b.frontZ,b.backZ,b.sideX,b.doorX,b.doorZ],[6,12,25,22,14])
  assert.deepEqual(floorLayout(limits,3),floorLayout({...limits,floorPlans:{}},3))
  assert.throws(()=>floorLayout(limits,-1),/楼层/)
  assert.throws(()=>floorLayout(limits,4),/楼层/)
  assert.throws(()=>floorLayout(limits,1.5),/楼层/)
  checkPlan(limits)
  for(const style of ['warehouse','residential','shop']){
    for(const [width,depth] of [[11,11],[12,13],[14,14],[17,15],[29,17],[31,21],[38,25]]){
      const floorPlans={
        0:{split:true,partitionOffset:-100,doorOffset:100},
        1:{split:true,partitionOffset:100,doorOffset:100},
        2:{split:true,partitionOffset:-100,doorOffset:-100},
        3:{split:true,partitionOffset:-1,doorOffset:1}
      }
      const o=makeBuilding('compact',-12,44,38,{style,width,depth,floors:4,floorPlans,doorOffset:100})
      assert.equal(floorLayout(o,1).split,depth>=13)
      if(depth<13)assert.equal(floorLayout(o,0).kind,'none')
      checkPlan(o)
    }
  }
})

test('edited floor plans clip and rotate identically to a captured and reimported template',async()=>{
  const b=makeBuilding('source',-52,55,300,{floors:3,floorPlans:{
    0:{split:true,partitionOffset:-2,doorOffset:2},
    1:{split:true,partitionOffset:-1,doorOffset:-2},
    2:{split:false,furnished:false}
  }})
  const source=baked([b])
  const captured=captureTemplate('adjusted',objectBounds(b),(x,y,z)=>read(source,x,y,z))
  const asset=await importTemplate(await exportSchem(captured))
  for(const rotation of [0,90,180,270]){
    const target={...b,id:'target',x:-14,y:-20,z:-22,rotation}
    const copy=makePrefab('copy',-14,-20,-22,asset,{rotation,includeAir:true})
    assert.deepEqual(checkPlan(target),baked([copy]))
    verifyClipped([target],[
      {minX:-15,maxX:2,minZ:-23,maxZ:-4,minY:-15,maxY:-14},
      {minX:-2,maxX:18,minZ:-24,maxZ:9,minY:-13,maxY:-11},
      {minX:-15,maxX:18,minZ:-23,maxZ:11,minY:-11,maxY:-7}
    ])
  }
})
