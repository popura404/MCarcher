import {test} from 'node:test'
import assert from 'node:assert/strict'
import {bundle} from './bundle.mjs'
const {visibleRuns}=bundle("export * from './src/path-overlay'")
const q=(x,y)=>({x,y})
const clip=(...points)=>visibleRuns(points,100,80,0)
test('clip distant routes crossing opposite edges without inventing a joint or losing dash phase',()=>{
 const route=[q(-10023,15),q(11,15),q(890,15),q(890,55),q(-4000,55)]
 const before=structuredClone(route)
 const [top,bottom]=clip(...route)
 assert.deepEqual(top.points,[q(0,15),q(11,15),q(100,15)])
 assert.equal(top.phase,3)
 assert.deepEqual(bottom.points,[q(100,55),q(0,55)])
 assert.equal(bottom.phase,(10023+890+40+790)%10)
 assert.deepEqual(route,before)
})
test('both diagonal directions, shared endpoints, parallel and outside-corner segments',()=>{
 assert.deepEqual(clip(q(-10,-10),q(100,100))[0].points,[q(0,0),q(80,80)])
 assert.deepEqual(clip(q(100,100),q(-10,-10))[0].points,[q(80,80),q(0,0)])
 assert.deepEqual(clip(q(50,-5),q(50,10),q(50,100))[0].points,[q(50,0),q(50,10),q(50,80)])
 assert.deepEqual(clip(q(-1,4),q(-1,50)),[])
 assert.deepEqual(clip(q(-40,3),q(3,-40)),[])
 assert.deepEqual(clip(q(4,5)),[])
 assert.deepEqual(visibleRuns([q(8,-10),q(10,-10)],100,80,15)[0].points,[q(8,-10),q(10,-10)])
})
test('a 32768 point road only submits local vertices to Canvas',()=>{
 const points=Array.from({length:32768},(_,i)=>q((i-16384)*80+5,40))
 const [run]=clip(...points)
 assert.deepEqual(run.points,[q(0,40),q(5,40),q(85,40),q(100,40)])
})
