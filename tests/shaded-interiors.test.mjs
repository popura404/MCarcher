import test from 'node:test'
import assert from 'node:assert/strict'
import {bundle} from './bundle.mjs'

const {Site,shopHouse,shopDoorOffsets,fresh,design,proposal,auditBuilding,transformXZ}=bundle(`
 export {Site} from './src/districts/site'
 export {shopHouse,shopDoorOffsets} from './src/districts/shaded-buildings'
 export {fresh,design} from './src/model'
 export {proposal} from './src/planner'
 export {auditBuilding} from './src/building-audit'
 export {transformXZ} from './engine/states'
`)

const air='minecraft:air'
function sample(i){
 const s=new Site(),turn=i%4,levels=5+i%3,ground=64
 shopHouse(s,37,-12,turn*90,levels,i)
 const operations=s.operations()
 for(const o of operations)o.y+=ground
 const {objects}=proposal(JSON.stringify({operations}),fresh())
 const [body]=objects,cells=new Map()
 design(objects,(x,y,z,state)=>cells.set([x,y,z].join(),state))
 const at=(x,y,z)=>{
  const [u,v]=transformXZ(x,z,25,13,turn,false)
  return cells.get([body.x+u,ground+y,body.z+v].join())
 }
 return {at,body,levels}
}

// Mounted fixtures must touch the actual ceiling. All other objects must
// stand on the floor, a counter or another piece of furniture.
function supported(at,x,h,z){
 for(let y=1;y<=4;y++){
  if(at(x,h+y,z)===air)continue
  const below=at(x,h+y-1,z),above=at(x,h+y+1,z)
  assert.ok(below&&below!==air||y===4&&above&&above!==air,'unsupported at '+[x,h+y,z])
 }
}

test('shop displays leave two unobstructed lanes, a full-width entrance bay and daylight at both ends',()=>{
 for(let i=0;i<8;i++){
  const {at}=sample(i)
  for(const offset of shopDoorOffsets){
   const x=12+offset
   for(let z=1;z<=11;z++)for(let dx=-1;dx<=2;dx++){
    supported(at,x+dx,0,z)
    if(dx===0||dx===1||z>=10||z===1){
     for(let y=1;y<=3;y++)assert.equal(at(x+dx,y,z),air)
    }
   }
   for(const y of [2,3]){
    assert.match(at(x,y,0),/glass/)
    assert.match(at(x+1,y,12),/glass/)
   }
  }
 }
})

test('finished flats keep both stairs and every room accessible with continuous two-wide circulation',()=>{
 for(let i=0;i<8;i++){
  const {body,at,levels}=sample(i)
  const report=auditBuilding(body)
  assert.deepEqual(report.issues,[])
  for(let f=1;f<levels;f++){
   const h=5*f,level=report.levels[f]
   assert.ok(level.walkable>=150)
   assert.equal(level.reachable,level.walkable)
   for(let x=1;x<=19;x++)for(let z=1;z<=11;z++){
    supported(at,x,h,z)
    if(x>=18||x>=8&&x<=16&&(z===5||z===6))
     for(let y=1;y<=4;y++)assert.equal(at(x,h+y,z),air)
   }
   for(const [x,z,dx,dz] of [[17,6,1,0],[7,4,1,0],[7,8,1,0],[15,4,0,1]]){
    assert.match(at(x,h+1,z),/oak_door\[.*half=lower/)
    assert.match(at(x,h+2,z),/oak_door\[.*half=upper/)
    for(const k of [-1,1])for(const y of [1,2])assert.equal(at(x+k*dx,h+y,z+k*dz),air)
   }
   for(const z of [0,12])assert.match(at(2,h+2,z),/glass/)
   for(const z of [8,9]){
    assert.match(at(10,h+1,z),/spruce_stairs/)
    assert.equal(at(16,h+2,z),'minecraft:black_concrete')
   }
  }
 }
})
