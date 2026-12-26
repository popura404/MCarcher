import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {AIR,FACADES,CROWNS,FLOOR_HEIGHT,makeBuilding,objectBounds,generate,buildingPlan} from '../index.ts'
import {makeFacade} from '../facades.ts'
import {transformState,transformXZ,inverseXZ} from '../states.ts'
import {baked,read,verifyClipped} from './util.mjs'

const styles=FACADES.filter(s=>s!=='classic'),roofs=CROWNS.filter(s=>s!=='classic')
const building=options=>makeBuilding('house',-81,42,-37,{width:31,depth:17,style:'residential',floors:3,...options})
const shell=b=>makeFacade(b,buildingPlan(b))
const high=b=>b.floors*FLOOR_HEIGHT
function local(b,scene,x,y,z){
 const [dx,dz]=transformXZ(x,z,b.width,b.depth,b.rotation/90,false)
 return read(scene,b.x+dx,b.y+y,b.z+dz)
}
const registry=new Map(JSON.parse(readFileSync(new URL('../../data/blocks-1.20.1.json',import.meta.url),'utf8')).blocks.map(r=>[r.id,r]))
function stable(state){
 const [id,props]=state.split('['),def=registry.get(id)
 assert.ok(def,'unknown block '+state)
 assert.equal(def.blockEntity,false,state)
 const fields=Object.fromEntries(props?props.slice(0,-1).split(',').map(s=>s.split('=')):[])
 assert.deepEqual(Object.keys(fields).sort(),Object.keys(def.properties).sort(),state)
 for(const [k,v] of Object.entries(fields))assert.ok(def.properties[k].includes(v),state)
 if(id.endsWith('_leaves'))assert.equal(fields.persistent,'true')
}

test('classic and unset styles delegate the whole shell; wall and roof options are independent',()=>{
 const old=building({style:'warehouse',width:17,depth:15})
 const classic=building({...old,facade:'classic',crown:'classic',bay:8,trim:'minecraft:gold_block'})
 assert.deepEqual(baked([old]),baked([classic]))
 for(const b of [old,classic]){
  const f=shell(b)
  for(let y=0;y<=high(b)+2;y++){
   assert.equal(f.at(0,y,4),undefined)
   assert.equal(f.at(8,y,9),undefined)
  }
 }
 const onlyCrown=shell({...old,crown:'garden'})
 assert.equal(onlyCrown.at(0,1,1),undefined)
 assert.ok(onlyCrown.at(0,high(old),1))
 const onlyWall=shell({...old,facade:'frame'})
 assert.ok(onlyWall.at(0,1,1))
 assert.equal(onlyWall.at(3,high(old),3),undefined)
})

test('a bay grid, continuous ribbon, stepped brick arches and guarded upper loggias have different openings',()=>{
 const b=building({bay:5,use:'office',trim:'minecraft:black_concrete'})
 const face=facade=>shell({...b,facade}).at
 const frame=face('frame'),ribbon=face('ribbon'),brick=face('masonry'),loggia=face('loggia')
 const row=(at,y)=>Array.from({length:b.width},(_,x)=>at(x,y,0))
 assert.equal(new Set([frame,ribbon,brick,loggia].map(fn=>[6,7,8,9].map(y=>row(fn,y).join()).join('|'))).size,4)
 for(let y=1;y<high(b);y++)assert.equal(frame(5,y,0),b.trim)
 assert.ok(row(ribbon,5).every(s=>s===b.trim))
 assert.ok(row(ribbon,7).filter(s=>s===b.glass).length>row(frame,7).filter(s=>s===b.glass).length)
 assert.equal(ribbon(0,7,0),b.glass)
 assert.equal(brick(1,7,0),b.glass);assert.equal(brick(2,8,0),b.glass)
 assert.notEqual(brick(1,8,0),b.glass)
 assert.equal(brick(2,9,0),'minecraft:smooth_quartz')
 assert.equal(loggia(2,7,0),AIR);assert.equal(loggia(2,6,0),'minecraft:moss_block')
 assert.notEqual(loggia(2,2,0),AIR)
 for(let x=0;x<b.width;x++)for(let y=1;y<high(b);y++)if(loggia(x,y,0)===AIR){
  assert.equal(y%5,2)
  assert.ok(loggia(x,y-1,0)&&loggia(x,y+1,0))
  assert.notEqual(loggia(x,y-1,0),AIR);assert.notEqual(loggia(x,y+1,0),AIR)
 }
 const posts=pitch=>row(shell({...b,facade:'frame',bay:pitch}).at,7).filter(s=>s===b.trim).length
 assert.ok(posts(3)>posts(5)&&posts(5)>posts(9))
})

test('per-floor style and use override only their own storey and can revert to classic',()=>{
 const b=building({floors:4,facade:'frame',use:'office',floorPlans:{
  0:{facade:'classic'},1:{facade:'ribbon',use:'meeting'},2:{use:'retail'}
 }})
 const f=shell(b)
 assert.equal(f.at(2,2,0),undefined)
 assert.equal(f.at(2,7,0),b.wall)
 assert.equal(f.at(2,8,0),b.glass)
 assert.equal(f.at(2,11,0),b.glass)
 assert.equal(f.at(2,16,0),b.wall)
 const isolated=building({floorPlans:{1:{facade:'masonry'}}})
 const actual=baked([isolated]),before=baked([building({})])
 for(const y of [1,4,10,14,16])assert.equal(local(isolated,actual,5,y,0),local(isolated,before,5,y,0))
 assert.equal(local(isolated,actual,5,7,0),'minecraft:bricks')
})

test('door pairs, warehouse bays, stairwells and all interior voxels match the original in every orientation',()=>{
 for(const style of ['warehouse','residential','shop'])for(const rotation of [0,90,180,270]){
  for(const [width,depth,floors,doorOffset] of [[11,11,1,-512],[12,13,3,512],[23,16,2,0]]){
   const old=building({style,width,depth,floors,doorOffset,rotation})
   const {doorX,doorWidth,westDoorZ,doorOfficeX}=buildingPlan(old)
   const isEntry=(x,y,z)=>z===depth-1&&x>=doorX&&x<doorX+doorWidth&&y<=(style==='warehouse'?6:2)||
    style==='warehouse'&&y<=2&&(z===depth-1&&x===doorOfficeX||x===0&&(z===westDoorZ||z===westDoorZ+1))
   const before=baked([old])
   for(const [i,facade] of styles.entries()){
    const b={...old,facade,crown:roofs[i%roofs.length]}
    const f=shell(b),actual=baked([b],undefined,true)
    assert.equal(actual.size,width*depth*(high(b)+3))
    for(let x=0;x<width;x++)for(let z=0;z<depth;z++)for(let y=0;y<high(b);y++){
     const interior=x>0&&x<width-1&&z>0&&z<depth-1
     if(y>0&&!interior&&!isEntry(x,y,z))continue
     assert.equal(f.at(x,y,z),undefined)
     const s=local(b,actual,x,y,z)
     assert.equal(s,local(b,before,x,y,z))
     if(y&&isEntry(x,y,z)){
      if(style==='warehouse'&&z===depth-1&&x!==doorOfficeX)assert.equal(s,AIR)
      else assert.match(s,/^minecraft:oak_door\[/)
     }
    }
    const header=style==='warehouse'?7:3
    if(header<high(b))for(let x=doorX;x<doorX+doorWidth;x++)
     assert.notEqual(local(b,actual,x,header,depth-1),AIR)
   }
  }
 }
})

test('roof decks are continuous, elevated units have support, and garden crossings stay open',()=>{
 for(const [width,depth] of [[11,11],[12,15],[21,18],[46,33],[129,40]]){
  const signatures=new Set()
  for(const crown of roofs){
   const b=building({width,depth,crown}),f=shell(b)
   const at=(x,a,z)=>f.at(x,high(b)+a,z)
   const materials=new Set()
   let upper=0,open=0
   const footprint=[]
   for(let z=0;z<depth;z++)for(let x=0;x<width;x++){
    const base=at(x,0,z),first=at(x,1,z),top=at(x,2,z)
    for(const state of [base,first,top])materials.add(state)
    assert.ok(base&&base!==AIR)
    if(top!==AIR){upper++;assert.notEqual(first,AIR)}
    if(top===AIR&&first===AIR)open++
    if(x===0||x===width-1||z===0||z===depth-1)assert.notEqual(first,AIR)
    else if(crown==='garden'){
     const path=x===1||z===1||x===width-2||z===depth-2||Math.abs(2*x-width+1)<=1||Math.abs(2*z-depth+1)<=1
     if(path)assert.deepEqual([first,top],[AIR,AIR])
     if(top==='minecraft:flowering_azalea')assert.equal(first,'minecraft:moss_block')
    }
    footprint.push(top!==AIR?2:first!==AIR?1:0)
    assert.equal(at(x,3,z),undefined)
   }
   signatures.add(footprint.join(''))
   assert.ok(upper>=5&&open>=width+depth,crown+' '+width+'×'+depth)
   for(const state of materials)stable(state)
   if(crown==='parapet')assert.ok(materials.has(b.glass))
   if(crown==='plant')for(const s of ['blue_stained_glass','iron_block','polished_basalt[axis=y]'])assert.ok(materials.has('minecraft:'+s))
   if(crown==='garden')for(const s of ['moss_block','flowering_azalea','spruce_planks'])assert.ok(materials.has('minecraft:'+s))
  }
  assert.equal(signatures.size,3)
 }
})

test('all shell states belong to the 1.20.1 registry and directional finishes rotate exactly once',()=>{
 const states=new Set()
 for(const facade of styles)for(const crown of roofs){
  const options={width:17,depth:12,bay:4,facade,crown,wall:'minecraft:quartz_pillar[axis=z]',
   trim:'minecraft:polished_basalt[axis=x]',roof:'minecraft:stripped_oak_wood[axis=z]',glass:'minecraft:light_blue_stained_glass'}
  const source=building(options),unturned=shell(source)
  for(const rotation of [0,90,180,270]){
   const b=building({...options,rotation}),f=shell(b)
   const expected=new Map()
   generate([b],(x,y,z,state)=>{
    const [u,v]=inverseXZ(x-b.x,z-b.z,b.width,b.depth,rotation/90,false),h=y-b.y
    const original=unturned.at(u,h,v)
    if(!original)return
    if(!expected.has(original))expected.set(original,transformState(original,rotation))
    assert.equal(f.at(u,h,v),expected.get(original))
    assert.equal(state,expected.get(original))
    states.add(state)
   })
  }
 }
 for(const state of states)stable(state)
 for(const axis of ['x','z'])for(const id of ['quartz_pillar','stripped_oak_wood','polished_basalt','stripped_spruce_log'])
  assert.ok(states.has('minecraft:'+id+'[axis='+axis+']'),id+' '+axis)
})

test('clipped sections agree with the whole structure despite uneven bays, material changes and rotation',()=>{
 for(const [i,facade] of styles.entries()){
  const b=building({facade,crown:roofs[i%3],rotation:i*90,bay:3+i*2,width:26,depth:13,
   floorPlans:{0:{use:'cafe'},1:{facade:'loggia',use:'library'},2:{use:'apartment'}}})
  const box=objectBounds(b)
  verifyClipped([b],[
   {...box,maxX:box.minX+3,minY:b.y+2,maxY:b.y+8},
   {...box,minZ:box.maxZ-5,maxX:box.minX+11,minY:box.maxY-4},
   {...box,minY:box.maxY-1,minX:box.minX+1,maxX:box.maxX-2}
  ])
 }
})

test('a maximum-size tower generates a single requested roof corner without a world-size allocation',()=>{
 for(const rotation of [0,90,180,270]){
  const b=building({rotation,width:512,depth:511,floors:48,bay:9,facade:'loggia',crown:'plant'})
  const box=objectBounds(b),clip={...box,maxX:b.x+15,maxZ:b.z+15,minY:box.maxY-4}
  let count=0,vents=0
  generate([b],(x,y,z,s)=>{
   assert.ok(x>=clip.minX&&x<=clip.maxX&&y>=clip.minY&&y<=clip.maxY&&z>=clip.minZ&&z<=clip.maxZ)
   count++
   if(s==='minecraft:polished_basalt[axis=y]')vents++
  },clip)
  assert.equal(count,16*16*5)
  assert.ok(vents>0)
 }
})

test('automatic uses distinguish a shopfront, a single-storey home and the loading hall from its office',()=>{
 const house=building({facade:'frame',floors:1})
 assert.equal(shell(house).at(2,1,0),'minecraft:polished_deepslate')
 assert.equal(shell({...house,style:'shop'}).at(2,1,0),house.glass)
 const warehouse=building({style:'warehouse',facade:'frame',use:'auto'})
 const f=shell(warehouse),{partitionX}=buildingPlan(warehouse)
 assert.equal(f.at(2,2,0),warehouse.wall)
 assert.equal(f.at(partitionX+2,2,0),warehouse.glass)
 assert.equal(shell({...warehouse,floorPlans:{0:{use:'retail'}}}).at(2,2,0),warehouse.glass)
})
