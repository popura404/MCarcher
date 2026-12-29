import test from 'node:test'
import assert from 'node:assert/strict'
import {bundle} from './bundle.mjs'
const {proposal,filterProposal,fresh,shift,makePrefab,importTemplate,design,
 buildingOutline,attachmentColumns,
 groupBounds,groupItems,updateGroup,checkLinkedPlacement,movedFootprint,replaceSlot,compile}=bundle(`
 export * from './src/model'
 export * from './src/assembly'
 export * from './src/editor-assembly'
 export * from './src/building-outline'
 export * from './src/planner'
 export * from './src/palette'
 export * from './src/compile-worker'
 export {makePrefab,importTemplate} from './engine/index.ts'
`)
const add={type:'building.add',name:'梧桐里',x:-12,y:64,z:-12,style:'residential',
 width:25,depth:13,floors:6,assembly:{recipe:'cn-residence',version:1}}
const barrier={type:'structure.add',x:-10,y:65,z:1,boxes:[[0,0,0,20,2,0,'minecraft:bricks']]}
const text=JSON.stringify({operations:[add,barrier]})
function selected(){
 const p=fresh(),first=proposal(text,p)
 assert.equal(first.notes.length,2)
 assert.equal(first.objects.length,4)
 const one=proposal(filterProposal(text,[0]),p)
 assert.equal(one.notes.length,1)
 assert.equal(one.objects.length,3)
 assert.equal(one.id,one.objects[0].id)
 return {...p,objects:one.objects}
}

test('selecting the linked operation previews one complete, movable group in the editor',()=>{
 const p=selected(),[b,front]=p.objects
 const ghost=shift(b,-131,0,49)
 const moved=updateGroup(p,ghost)
 const preview=movedFootprint(groupBounds(p.objects,front),b,ghost)
 assert.deepEqual(preview,groupBounds(moved,moved[0]))
 assert.deepEqual(moved.map(o=>o.id),p.objects.map(o=>o.id))
 checkLinkedPlacement(p,moved)
 assert.throws(()=>checkLinkedPlacement(p,moved,{minY:-64,maxY:90}),/维度高度/)
 const invalid=updateGroup(p,{...b,wall:'minecraft:chest'})
 assert.throws(()=>checkLinkedPlacement(p,invalid),/方块实体/)
 assert.notEqual(b.wall,'minecraft:chest')
})

test('oblique editor contours stay perpendicular and attachment picking matches only generated columns',()=>{
 const p=selected()
 for(const rotation of [38.75,45,123.4,315]){
  const [b,...parts]=updateGroup(p,{...p.objects[0],rotation})
  const [a,c,,d]=buildingOutline(b)
  const u=[c[0]-a[0],c[1]-a[1]],v=[d[0]-a[0],d[1]-a[1]]
  assert(Math.abs(u[0]*v[0]+u[1]*v[1])<1e-8)
  assert(Math.abs(Math.hypot(...u)-b.width)<1e-8)
  assert(Math.abs(Math.hypot(...v)-b.depth)<1e-8)
  for(const part of parts){
   const occupied=new Set(),t=part.template
   design([part],(x,y,z)=>occupied.add(x-part.x+(z-part.z)*t.width))
   assert.deepEqual(attachmentColumns(t),occupied)
   assert(occupied.size>0&&occupied.size<t.width*t.depth)
  }
 }
})

test('linked palette replacement cannot update any derived projection, even through another instance',()=>{
 const p=selected(),[,front]=p.objects
 const asset=front.template
 const plain=makePrefab('manual',160,64,160,asset)
 const all={...p,objects:[plain,...p.objects],library:[asset]}
 const expected=new RegExp(front.binding.parentId+'.*解除')
 assert.throws(()=>replaceSlot(all,front,0,'glass'),expected)
 assert.throws(()=>replaceSlot(all,plain,0,'glass',true),expected)
 const changed=replaceSlot(all,plain,0,'glass',false)
 assert.equal(changed.objects[2],front)
 assert.equal(changed.library[0],asset)
 assert.equal(plain.template,asset)
})

test('desktop capture and .schem include all members from a child selection, with explicit area clipping',async()=>{
 const p=selected()
 p.objects=updateGroup(p,{...p.objects[0],floors:3,rotation:90})
 const area=groupBounds(p.objects,p.objects[1])
 const items=groupItems(p.objects,p.objects[2])
 const query={items,name:'梧桐里',zones:[],old:[]}
 const template=await compile({...query,op:'capture',area})
 const imported=await importTemplate(await compile({...query,op:'schem'}),'house.schem')
 assert.deepEqual([imported.width,imported.height,imported.depth],[16,18,26])
 function voxels(list){
  const map=new Map()
  design(list,(x,y,z,s)=>{
   const k=[x,y,z].join()
   if(s==='minecraft:air')map.delete(k)
   else map.set(k,s)
  })
  return map
 }
 const expected=voxels(items)
 for(const t of [template,imported]){
  assert.deepEqual(voxels([makePrefab('copy',area.minX,area.minY,area.minZ,t)]),expected)
 }
 const edge={...area,maxX:area.minX}
 const crop=await importTemplate(await compile({...query,op:'schem',area:edge}),'strip.schem')
 assert.equal(crop.width,1)
 assert.ok(crop.palette.some(s=>s.includes('smooth_stone_slab')))
})
