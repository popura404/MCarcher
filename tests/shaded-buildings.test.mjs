import test from 'node:test'
import assert from 'node:assert/strict'
import {bundle} from './bundle.mjs'

const {Site,shopHouse,shopDoorOffsets,lobbyDoorOffset,fresh,design,proposal,reviewPlan,auditBuilding}=bundle(`
 export {Site} from './src/districts/site'
 export * from './src/districts/shaded-buildings'
 export {fresh,design} from './src/model'
 export {proposal} from './src/planner'
 export {reviewPlan} from './src/agent-plan'
 export {auditBuilding} from './src/building-audit'
`)

// The district inspector follows the registered apartment entrance. Inspect
// the finished voxels here as well, including the four extra retail doors.
test('a shop house keeps four shop aisles separate from the apartment staircase in both directions',()=>{
 const ox=37,oz=-26
 for(let i=0;i<8;i++){
  const sign=i<4?1:-1,levels=5+i%3,s=new Site()
  shopHouse(s,ox,oz,sign>0?0:180,levels,i)
  const base=fresh(),operations=s.operations()
  assert.equal(operations.length,2)
  for(const op of operations)op.y+=base.ground
  const plan=proposal(JSON.stringify({operations}),base)
  const review=reviewPlan(plan,base)
  assert.ok(review.valid,review.issues.join())
  const [body,facade]=plan.objects
  const audit=auditBuilding(body)
  assert.deepEqual(audit.issues,[])
  assert.equal(audit.reachableFloors,levels)
  assert.deepEqual(audit.entry,{x:ox+sign*lobbyDoorOffset,y:base.ground+1,z:oz})
  design([facade],(x,y,z)=>{
   const u=(x-ox)*sign,v=(z-oz)*sign,h=y-base.ground
   assert.ok(u>=-12&&u<=12&&v<=2)
   if(v<=0)assert.ok(v>=-11&&h>=1&&h<=4&&u<=8,'overlay clips the stairs or upper floor')
  })
  const cells=new Map()
  design(plan.objects,(x,y,z,state)=>cells.set([(x-ox)*sign,y-base.ground,(z-oz)*sign].join(),state),
   {minX:ox-12,maxX:ox+12,minZ:oz-12,maxZ:oz+12,minY:base.ground,maxY:base.ground+4})
  const at=(x,y,z)=>cells.get([x,y,z].join())??'minecraft:air'
  assert.equal(new Set([...shopDoorOffsets,lobbyDoorOffset]).size,5)
  for(const x of [...shopDoorOffsets,lobbyDoorOffset]){
   for(const y of [1,2]){
    const door=at(x,y,0)
    assert.match(door,/^minecraft:oak_door\[/)
    assert.ok(door.includes('half='+(y===1?'lower':'upper')))
    assert.ok(door.includes('facing='+(sign>0?'south':'north')))
    for(let z=x===lobbyDoorOffset?-3:-10;z<=2;z++)if(z!==0)
     assert.equal(at(x,y,z),'minecraft:air','blocked aisle at '+[x,y,z])
   }
  }
  for(const x of shopDoorOffsets)for(let z=-11;z<=0;z++)for(let y=1;y<=4;y++)
   assert.equal(at(x+3,y,z),'minecraft:light_gray_concrete','missing partition at '+[x+3,y,z])
  assert.match(at(lobbyDoorOffset,1,-4),/^minecraft:oak_stairs\[/)
 }
})
