import {bundle} from './bundle.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
const {BrushStroke,design,makeBuilding,parseProject,serialize,fresh,initialView}=bundle("export * from './src/brush';export * from './src/model';export {makeBuilding} from './engine/index.ts'")
function draw(items,clip){
 const out=new Map()
 design(items,(x,y,z,s)=>out.set([x,y,z].join(),s),clip)
 return out
}
const stone='minecraft:stone',air='minecraft:air'
test('a sparse drag fills interpolated cells, de-duplicates and clips negative coordinates',()=>{
 const s=new BrushStroke(stone,[])
 s.sample({x:-8,y:60,z:-3});s.sample({x:-8,y:60,z:2});s.sample({x:-5,y:61,z:2});s.sample({x:-8,y:60,z:2})
 const out=s.finish()
 assert.equal(out.manual,true);assert.equal(draw([out]).size,9)
 assert.equal(draw([out],{minX:-8,maxX:-5,minY:61,maxY:61,minZ:2,maxZ:2}).size,2)
 assert.equal(draw([out]).has('-5,60,-3'),false)
})
test('manual corrections stay above generated buildings across save and reopen',()=>{
 const stroke=new BrushStroke(air,[])
 stroke.sample({x:0,y:64,z:0})
 const adjust=stroke.finish(),b=makeBuilding('b',0,64,0)
 const doc=Object.assign(fresh(),{objects:[adjust,b]})
 assert.notEqual(draw([b]).get('0,64,0'),air)
 assert.equal(draw(parseProject(serialize(doc,initialView())).objects).get('0,64,0'),air)
 assert.equal(draw([{...adjust,hidden:true},b]).get('0,64,0'),draw([b]).get('0,64,0'))
})
test('a protected block never joins the stroke, even if the protection is later removed',()=>{
 const stroke=new BrushStroke(stone,[{minX:0,maxX:0,minY:0,maxY:99,minZ:0,maxZ:0}])
 stroke.sample({x:0,y:64,z:0})
 assert.throws(()=>stroke.finish(),/保护/)
 stroke.sample({x:3,y:64,z:0})
 assert.equal(stroke.skippedCount,1)
 assert.equal(draw([stroke.finish()]).size,3)
})
test('an extremely zoomed-out drag is rejected atomically',()=>{
 const s=new BrushStroke(stone,[])
 s.sample({x:-29999980,y:70,z:0});s.sample({x:29999980,y:70,z:0})
 assert.throws(()=>s.finish(),/放大/)
 assert.equal(s.cells.size,1)
})
