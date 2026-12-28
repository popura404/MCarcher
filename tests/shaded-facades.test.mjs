import test from 'node:test'
import assert from 'node:assert/strict'
import {bundle} from './bundle.mjs'

const {Site,shopHouse,shopDoorOffsets,design,fresh,proposal,blockIndex,stateResolver}=bundle(`
 export {Site} from './src/districts/site'
 export {shopHouse,shopDoorOffsets} from './src/districts/shaded-buildings'
 export {design,fresh} from './src/model'
 export {proposal} from './src/planner'
 export {blockIndex,stateResolver} from './src/registry'
`)

test('shop signs and lobby hoods leave the full two-block apron clear to a height of three',()=>{
 const blocks=blockIndex(),resolve=stateResolver()
 for(const [turn,[dx,dz]] of [[1,0],[0,1],[-1,0],[0,-1]].entries()){
  const signs=new Set(),sills=new Set()
  for(let index=0;index<8;index++){
   const s=new Site()
   shopHouse(s,0,0,turn*90,5+index%3,index)
   const operations=s.operations()
   assert.ok(operations[1].boxes.length<=1024)
   const {objects}=proposal(JSON.stringify({operations}),fresh())
   const row=new Map()
   design(objects,(x,y,z,state)=>{
    const u=x*dx+z*dz,v=z*dx-x*dz
    if(v===0&&y===1&&shopDoorOffsets.some(offset=>u===offset+2))sills.add(state)
    if(v<=0||state==='minecraft:air')return
    assert.ok(Math.abs(u)<=12&&v<=2,'projection past lot boundary')
    assert.ok(y>=4,'apron obstructed at '+[u,y,v])
    const full=resolve(state)
    assert.equal(blocks.get(full.split('[')[0])?.blockEntity,false,state)
    if(y===4)row.set([u,v].join(),full)
   })
   for(let x=-12;x<=12;x++)assert.ok(row.has([x,1].join()),'broken shop fascia or lobby hood')
   for(const x of shopDoorOffsets){
    const pattern=[]
    for(let z=1;z<=2;z++)for(let i=-2;i<=2;i++)pattern.push(row.get([x+i,z].join()))
    signs.add(pattern.join('|'))
   }
  }
  assert.equal(signs.size,8)
  assert.ok(sills.has('minecraft:glass')&&sills.has('minecraft:bookshelf')&&sills.has('minecraft:oak_planks'))
 }
})
