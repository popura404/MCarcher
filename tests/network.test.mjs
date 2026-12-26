import test from 'node:test'
import assert from 'node:assert/strict'
import {bundle} from './bundle.mjs'
const {nearestJoin,moveJunction,connect,makeRoad}=bundle("export * from './src/network'; export {makeRoad} from './engine/index.ts'")
const p=(x,z,y=64)=>({x,y,z})
const road=makeRoad('main',[p(-10,0,60),p(10,0,70)])
const side=makeRoad('side',[p(0,-10),p(0,0,65)])
test('road projection snaps to an integer elevation on the same segment',()=>{
 const j=nearestJoin([road],p(0,-1),2)
 assert.deepEqual(j,{point:p(0,0,65),road:'main',segment:0})
 const [split]=connect([road],[j])
 assert.deepEqual(split.points,[road.points[0],j.point,road.points[1]])
 assert.equal(road.points.length,2)
 assert.equal(nearestJoin([road],p(0,-1),2,'main'),undefined)
 assert.equal(nearestJoin([{...road,hidden:true}],p(0,0),2),undefined)
})
test('two branch ends inserted on one edge retain order and de-duplicate',()=>{
 const one=nearestJoin([road],p(6,1),3),two=nearestJoin([road],p(-6,1),3)
 const [a,b]=connect([road,side],[one,two,two])
 assert.deepEqual(a.points,[road.points[0],two.point,one.point,road.points[1]])
 assert.equal(b,side)
 const node=nearestJoin([a],p(-7,0),2)
 assert.equal(node.point,two.point);assert.equal(node.segment,undefined)
})
test('moving an intersection preserves overpasses and hidden layers',()=>{
 const [main]=connect([road],[nearestJoin([road],p(0,-1),2)])
 const over=makeRoad('bridge',[p(0,-10,90),p(0,0,90)])
 const hidden={...side,id:'hidden',hidden:true}
 const next=p(1,2,67)
 const [m,s,b,h]=moveJunction([main,side,over,hidden],side,1,next)
 assert.deepEqual(m.points[1],next);assert.equal(s.points[1],next)
 assert.equal(b,over);assert.equal(h,hidden)
 assert.deepEqual(main.points[1],p(0,0,65))
})
test('a locked leg rejects the entire move, or can be detached explicitly',()=>{
 const [m]=connect([road],[nearestJoin([road],p(0,0),2)])
 const locked={...m,locked:true}
 assert.throws(()=>moveJunction([locked,side],side,1,p(1,1)),/锁定/)
 assert.equal(moveJunction([locked,side],side,1,p(1,1),false)[0],locked)
 assert.throws(()=>moveJunction([side],side,1,side.points[0]),/重合/)
})
