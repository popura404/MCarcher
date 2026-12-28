import test from 'node:test'
import assert from 'node:assert/strict'
import {bundle} from './bundle.mjs'

const {Layer,Site,streetTree,planTreeRows,plantTreeRows,shadedTrees,proposal,fresh,MAX_BOXES}=bundle(`
 export * from './src/districts/site'
 export * from './src/districts/shaded-trees'
 export {proposal,MAX_BOXES} from './src/planner'
 export {fresh} from './src/model'
`)

test('tree rows follow either curb on straight and oblique routes',()=>{
 const options={start:[0,0],end:[24,0],offset:4,spacing:8,forms:['banyan']}
 const coordinates=items=>items.map(p=>[p.x,p.z,p.rotation])
 const east=planTreeRows(options)
 assert.deepEqual(coordinates(east),[[4,-4,0],[12,-4,0],[20,-4,0],[4,4,180],[12,4,180],[20,4,180]])
 assert.ok(east.every(p=>p.form==='banyan'))
 assert.deepEqual(coordinates(planTreeRows({...options,end:[0,-24],sides:['right']})),
  [[4,-4,90],[4,-12,90],[4,-20,90]])
 assert.deepEqual(coordinates(planTreeRows({...options,end:[-24,0],sides:['left']})),
  [[-4,4,180],[-12,4,180],[-20,4,180]])
 const diagonal=planTreeRows({...options,end:[12,16],offset:5,margin:5,spacing:10,sides:['left']})
 assert.deepEqual(coordinates(diagonal),[[7,1,90],[13,9,90]])
 assert.throws(()=>planTreeRows({...options,spacing:0}))
 assert.throws(()=>planTreeRows({...options,end:[0,0]}))
})

test('blocked automatic pitches move locally while surveyed pits never migrate',()=>{
 const options={start:[10,8],end:[42,8],offset:0,spacing:8,sides:['left']}
 const original=planTreeRows(options)
 const blocked={...options,avoid:[{x:22,z:8,radius:1}],canPlant:p=>Math.abs(p.x-30)>2}
 const revised=planTreeRows(blocked)
 assert.deepEqual(revised.map(p=>p.x),[14,20,38])
 assert.deepEqual(revised.at(-1),original.at(-1))
 assert.deepEqual(planTreeRows({...blocked,stations:{left:[4,12,20,28]}}),[original[0],original[3]])
 assert.equal(planTreeRows({...options,stations:{left:[4,4,4]}}).length,1)
})

test('canopies stay attached, persistent and above traffic in all three tree forms',()=>{
 function connected(cells,form,i){
  const queue=[[0,1,0]]
  assert.ok(cells.delete('0,1,0'))
  for(const [x,y,z] of queue)for(const d of [-1,1])
   for(const p of [[x+d,y,z],[x,y+d,z],[x,y,z+d]])if(cells.delete(p.join()))queue.push(p)
  assert.equal(cells.size,0,form+' seed '+i)
 }
 for(const form of ['camphor','banyan','flame'])for(let i=0;i<16;i++){
  const a=new Layer()
  const extend=i%2===1
  streetTree(a,form,i*1777,extend)
  const cells=new Set(),limbs=new Set()
  for(const [x,y,z,X,Y,Z,state] of a.boxes){
   const leaf=state.includes('leaves')
   if(leaf){
    assert.match(state,/persistent=true/)
    assert.ok(y>=9)
   }
   if(y>0&&y<=6)assert.deepEqual([x,z,X,Z],[0,0,0,0])
   assert.ok(z>=-2&&Z<=(extend?6:5)&&x>=-6&&X<=6&&Y<=15)
   for(let u=x;u<=X;u++)for(let v=y;v<=Y;v++)for(let w=z;w<=Z;w++){
    const cell=[u,v,w].join()
    cells.add(cell)
    if(!leaf&&v>0)limbs.add(cell)
   }
  }
  connected(cells,form,i)
  connected(limbs,form,i)
 }
})

test('the sample avoids the junction, lamps and shop fronts, and longer rows split before the box cap',()=>{
 const s=new Site()
 shadedTrees(s,6)
 const operations=s.operations()
 assert.equal(operations.length,1)
 const boxes=operations[0].boxes
 const trunks=boxes.filter(b=>b[6]==='rooted_dirt')
 assert.equal(trunks.length,20)
 assert.ok(trunks.every(([x,,z])=>Math.abs(x)>7&&Math.abs(z)===6))
 const entrances=[-43,-18,18,43].flatMap(x=>[-10,-5,0,5,10].map(d=>x+d))
 const north=trunks.filter(b=>b[2]<0).map(b=>b[0])
 const south=trunks.filter(b=>b[2]>0).map(b=>b[0])
 assert.equal(north.length,10)
 assert.equal(south.length,10)
 assert.ok(north.every(x=>!south.includes(x)))
 assert.ok(trunks.every(([x])=>!entrances.includes(x)))
 for(const [x,y,z,X,,Z] of boxes){
  assert.ok(z>=-8&&Z<=8)
  if(y<=6)for(const lamp of [-39,-19,19,39])assert.ok(x>lamp||X<lamp)
 }
 const road=new Site()
 const rows=plantTreeRows(road,{start:[-128,0],end:[128,0],offset:5})
 assert.ok(road.operations().length>1)
 assert.ok(road.operations().every(o=>o.boxes.length<=MAX_BOXES))
 assert.equal(road.operations().flatMap(o=>o.boxes).filter(b=>b[6]==='rooted_dirt').length,rows.length)
 for(const scene of [s,road]){
  const ops=scene.operations().map(o=>({...o,y:64}))
  assert.equal(proposal(JSON.stringify({operations:ops}),fresh()).objects.length,ops.length)
 }
})

test('the road centre gets openings to the sky while both curbs keep most of their shade',()=>{
 const site=new Site()
 shadedTrees(site,6)
 const leaves=new Map()
 for(const [x,,z,X,,Z,state] of site.operations()[0].boxes){
  if(!state.includes('leaves'))continue
  for(let w=z;w<=Z;w++){
   if(!leaves.has(w))leaves.set(w,new Set())
   for(let u=Math.max(-55,x);u<=Math.min(55,X);u++)leaves.get(w).add(u)
  }
 }
 const coverage=z=>(leaves.get(z)?.size??0)/111
 assert.ok(coverage(0)>.15&&coverage(0)<.4)
 for(const side of [-1,1]){
  assert.ok(coverage(side*5)>.75)
  assert.ok(coverage(side*7)>.65)
 }
})
