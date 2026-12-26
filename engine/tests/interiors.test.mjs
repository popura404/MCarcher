// node --experimental-strip-types --test engine/tests/interiors.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {AIR,FLOOR_HEIGHT,FLOOR_USES,FINISHES,makeBuilding,buildingPlan,
  generate,objectBounds,makePrefab,captureTemplate} from '../index.ts'
import {floorLayout} from '../buildings.ts'
import {makeInterior} from '../interiors.ts'
import {inverseXZ,transformState} from '../states.ts'
import {baked,read,verifyClipped} from './util.mjs'

const uses=FLOOR_USES.slice(1),schemes=FINISHES.slice(1)
const registry=new Map(JSON.parse(readFileSync(new URL('../../data/blocks-1.20.1.json',import.meta.url),'utf8')).blocks.map(b=>[b.id,b]))
const door=s=>s?.startsWith('minecraft:oak_door[')
const stair=s=>s?.startsWith('minecraft:oak_stairs[')
const walkable=s=>s===AIR||door(s)
const room=(b,i,use,finish)=>makeInterior(b,buildingPlan(b),floorLayout(b,i),i,use,finish)
const blockId=s=>s.split('[')[0]
const directions={north:[0,-1],south:[0,1],east:[1,0],west:[-1,0]}

function verifyMaterial(state){
  const block=registry.get(blockId(state))
  assert.ok(block,state)
  assert.equal(block.blockEntity,false,state)
  assert.equal(transformState(state),state)
  const props=state.includes('[')?state.slice(state.indexOf('[')+1,-1).split(','):[]
  assert.equal(props.length,Object.keys(block.properties).length,'incomplete state '+state)
  for(const prop of props){
    const [key,value]=prop.split('=')
    assert.ok(block.properties[key]?.includes(value),state)
  }
}

// Reconstruct local coordinates from the actual rotated generator output.
// This checks every stair step and actual two-block clearance, not just
// whether a plan promised a passage.
function inspect(b){
  const {width:w,depth:d,rotation}=b
  const {stairX:sx,stairZ:sz,doorX,doorOfficeX,westDoorZ,partitionX}=buildingPlan(b)
  const cells=[]
  const key=(x,y,z)=>(y*d+z)*w+x
  const get=(x,y,z)=>cells[key(x,y,z)]
  generate([b],(x,y,z,s)=>{
    const [u,v]=inverseXZ(x-b.x,z-b.z,w,d,rotation/90,false)
    cells[key(u,y-b.y,v)]=s
  })
  const debug=()=>JSON.stringify([b.style,w,d,b.rotation,b.doorOffset,b.floorPlans])
  for(let i=0;i<b.floors;i++){
    const y=i*FLOOR_HEIGHT,layout=floorLayout(b,i)
    if(i<b.floors-1)for(const x of [sx,sx+1])for(let j=1;j<=5;j++){
      const z=sz+5-j
      assert.ok(stair(get(x,y+j,z)))
      assert.equal(get(x,y+j+1,z),AIR)
      assert.equal(get(x,y+j+2,z),AIR)
    }
    const mask=new Uint8Array(w*d)
    for(let z=0;z<d;z++)for(let x=0;x<w;x++){
      const floor=get(x,y,z)
      if(i&&x<partitionX)continue
      if(floor!==AIR&&!stair(floor)&&walkable(get(x,y+1,z))&&walkable(get(x,y+2,z)))mask[x+w*z]=1
    }
    const start=i?sx+w*(sz-1):doorX+w*(d-1)
    if(!mask[start])assert.fail('entry or stair landing blocked '+i+' '+debug())
    const open=[start]
    mask[start]=2
    for(let j=0;j<open.length;j++){
      const q=open[j],x=q%w,z=Math.floor(q/w)
      for(const p of [x>0?q-1:-1,x<w-1?q+1:-1,z>0?q-w:-1,z<d-1?q+w:-1]){
        if(mask[p]===1){mask[p]=2;open.push(p)}
      }
    }
    const at=(x,z)=>{
      if(mask[x+w*z]!==2)assert.fail('unreachable '+[x,y,z]+' '+debug())
    }
    if(!i&&partitionX){at(0,westDoorZ);at(doorOfficeX,d-1)}
    if(i){at(sx,sz-1);at(sx+1,sz-1)}
    if(i<b.floors-1){at(sx,sz+5);at(sx+1,sz+5)}
    function doorway(x,z,dx,dz){
      assert.ok(door(get(x,y+1,z)))
      at(x,z);at(x-dx,z-dz);at(x+dx,z+dz)
    }
    if(layout.split){
      doorway(layout.doorX,layout.frontZ,0,1)
      if(layout.kind==='office'){
        doorway(layout.doorX,layout.backZ,0,1)
        doorway(layout.sideX,layout.doorZ,1,0)
      }
    }
    for(let z=1;z<d-1;z++)for(let x=partitionX+1;x<w-1;x++){
      if(mask[x+w*z]===1)assert.fail('isolated standing cell '+[x,y,z]+' '+debug())
    }
  }
  return get
}

test('every function has its own layout, valid ordinary materials and unobstructed exterior',()=>{
  const b=makeBuilding('use',0,0,0,{style:'shop',width:37,depth:27,floors:1,split:false})
  const states=new Set()
  for(const finish of schemes){
    const shapes=new Set()
    for(const use of uses){
      const {at,partition}=room(b,0,use,finish)
      states.add(partition)
      let shape='',occupied=0,lights=0
      for(let z=0;z<b.depth;z++)for(let x=0;x<b.width;x++){
        for(let sy=0;sy<=5;sy++){
          const s=at(x,z,sy)
          if(x<2||x>=b.width-2||z<2||z>=b.depth-2||sy<1||sy>4)assert.equal(s,AIR)
          if(sy===1)shape+=s===AIR?' ':'#'
          if(s===AIR)continue
          states.add(s)
          if(sy===1)occupied++
          if(sy===4)lights++
          if(sy===2||sy===3)assert.notEqual(at(x,z,sy-1),AIR,'floating shelf')
        }
      }
      assert.ok(occupied>90&&occupied<500,use+' '+occupied)
      assert.ok(lights>0,use)
      shapes.add(shape)
    }
    assert.equal(shapes.size,uses.length)
  }
  for(const state of states)verifyMaterial(state)
  assert.ok(states.has('minecraft:bookshelf')&&states.has('minecraft:white_wool')&&states.has('minecraft:black_concrete'))
})

test('room approaches, atrium, landings and all walkable floor cells remain connected',()=>{
  let n=0
  for(const style of ['warehouse','residential','shop']){
    for(const [width,depth] of [[11,11],[12,13],[13,15],[15,17],[17,19],[24,18],[31,21],[37,27]]){
      for(let j=0;j<uses.length;j++){
        const floorPlans={}
        for(let f=0;f<4;f++)floorPlans[f]={
          use:uses[(j+f)%uses.length],finish:schemes[(j+2*f)%schemes.length],
          split:j!==2&&(f>0||j%2===1),
          partitionOffset:[0,-512,512,-1][(j+f)%4],doorOffset:[0,512,-512,1][(j+2*f)%4]
        }
        inspect(makeBuilding('walk',-41,43,-22,{style,width,depth,floors:4,floorPlans,
          doorOffset:[0,-512,512][j%3],rotation:90*(n++%4)}))
      }
    }
  }
})

test('rotated desk chairs face actual monitors, both along and across the entrance aisle',()=>{
  for(const rotation of [0,90,180,270]){
    const b=makeBuilding('office',-80,71,12,{style:'shop',width:29,depth:23,floors:3,
      use:'office',finish:'warm',rotation,floorPlans:{1:{partitionOffset:-1,doorOffset:1}}})
    const m=baked([b]),facings=new Set()
    let checks=0
    for(const [key,state] of m){
      if(!state.startsWith('minecraft:spruce_stairs['))continue
      const [x,y,z]=key.split(',').map(Number)
      const facing=/facing=(\w+)/.exec(state)[1],[dx,dz]=directions[facing]
      assert.equal(read(m,x-dx,y+1,z-dz),'minecraft:black_concrete','missing screen at '+key)
      facings.add(facing)
      checks++
    }
    assert.ok(checks>10)
    assert.ok(facings.size>=3)
  }
})

test('mixed uses in irregular rooms preserve connectivity with doors at their limits',()=>{
  let seed=919
  const random=n=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return (seed>>>8)%n}
  for(let i=0;i<240;i++){
    const floors=1+random(4),floorPlans={}
    for(let f=0;f<floors;f++)floorPlans[f]={
      split:random(4)>0,use:uses[random(uses.length)],finish:schemes[random(3)],
      doorOffset:random(33)-16,partitionOffset:random(33)-16
    }
    const b=makeBuilding('random',-252,46,726,{floorPlans,floors,style:['warehouse','shop','residential'][random(3)],
      width:11+random(35),depth:11+random(28),rotation:random(4)*90,doorOffset:random(40)-20})
    inspect(b)
  }
})

test('warehouse cargo, stairs, exterior and other floors survive furnishing one office wing',()=>{
  const base=makeBuilding('atrium',0,0,0,{floors:4})
  const b={...base,floorPlans:{1:{use:'office',finish:'industrial'}}}
  const before=baked([base]),after=baked([b]),plan=buildingPlan(base)
  let chairs=0,screens=0
  for(const [k,s] of before){
    const [x,y,z]=k.split(',').map(Number)
    if(x<=plan.partitionX||x>=b.width-1||z===0||z>=b.depth-1||y<6||y>9||
      x>=plan.stairX-1&&z>=plan.stairZ&&z<=plan.stairZ+5)assert.equal(after.get(k),s,k)
    else {
      if(after.get(k).startsWith('minecraft:polished_deepslate_stairs['))chairs++
      if(after.get(k)==='minecraft:black_concrete')screens++
    }
  }
  assert.ok(chairs>=3&&screens>=chairs)
  assert.equal(read(after,21,6,5),'minecraft:polished_andesite')
  const ground=baked([{...base,floorPlans:{0:{use:'retail',finish:'warm'}}}])
  for(const [k,s] of before){
    const [x,y]=k.split(',').map(Number)
    if(x<=plan.partitionX||y>=5)assert.equal(ground.get(k),s,k)
  }
  const tiny=makeBuilding('tiny',0,0,0,{width:11,depth:11,use:'office',finish:'industrial'})
  const floor=inspect(tiny)
  assert.equal(floor(5,9,5),'minecraft:pearlescent_froglight[axis=y]')
})

test('compact rooms share one service counter, kitchen or presentation wall per floor',()=>{
  const b=makeBuilding('rooms',0,0,0,{style:'residential',floors:2})
  function count(use){
    const {at}=room(b,1,use,'warm')
    const states={}
    for(let z=0;z<b.depth;z++)for(let x=0;x<b.width;x++)for(let y=1;y<5;y++){
      const id=blockId(at(x,z,y)).slice(10)
      states[id]=(states[id]||0)+1
    }
    return states
  }
  const apartment=count('apartment')
  assert.equal(apartment.cauldron,1)
  assert.ok(apartment.white_wool>=2&&apartment.orange_wool>=2)
  assert.ok(count('lobby').spruce_stairs>0)
  assert.equal(count('retail').cartography_table,1)
  assert.equal(count('cafe').cauldron,1)
  assert.equal(count('meeting').white_concrete,6)
})

test('automatic uses, floor overrides, explicit partition materials and furniture toggles are independent',()=>{
  for(const [style,program] of [['warehouse',['office','office']],['shop',['retail','office']],
      ['residential',['lobby','apartment']]]){
    const b=makeBuilding('auto',0,0,0,{style,floors:2,finish:'warm'})
    assert.deepEqual(baked([b]),baked([{...b,floorPlans:{0:{use:program[0]},1:{use:program[1]}}}]))
    const off={...b,floorPlans:{1:{furnished:false,use:'meeting',finish:'cool'}}}
    const disabled=room(off,1,'meeting','cool')
    for(let z=0;z<b.depth;z++)for(let x=0;x<b.width;x++)for(let sy=1;sy<=4;sy++)assert.equal(disabled.at(x,z,sy),AIR)
    const {frontZ}=floorLayout(off,1),x=buildingPlan(off).partitionX+1
    assert.equal(read(baked([off]),x,6,frontZ),disabled.partition)
    const custom={...b,floorPlans:{1:{...off.floorPlans[1],partition:'minecraft:bricks'}}}
    assert.equal(read(baked([custom]),x,6,frontZ),'minecraft:bricks')
    const backOn={...b,furnished:false,use:'office',floorPlans:{1:{furnished:true,use:'library'}}}
    const result=baked([backOn])
    assert.ok([...result].some(([k,s])=>Number(k.split(',')[1])>5&&s==='minecraft:bookshelf'))
    inspect(backOn)
  }
})

test('tiled clips match full generation and rotated reusable templates for all seven uses',()=>{
  const floorPlans=Object.fromEntries(uses.map((use,i)=>[i,{use,finish:schemes[i%3],split:!!(i%2),
    partitionOffset:i-3,doorOffset:3-i}]))
  const b=makeBuilding('source',-22,54,-19,{style:'residential',width:25,depth:23,floors:uses.length,floorPlans})
  const raw=baked([b]),template=captureTemplate('suites',objectBounds(b),(x,y,z)=>read(raw,x,y,z))
  for(const rotation of [0,90,180,270]){
    const next={...b,rotation}
    const placed=makePrefab('copy',b.x,b.y,b.z,template,{rotation,includeAir:true})
    assert.deepEqual(baked([next]),baked([placed]))
    verifyClipped([next],[
      {minX:-16,maxX:-1,minZ:-16,maxZ:-1,minY:62,maxY:77},
      {minX:-23,maxX:-19,minZ:-10,maxZ:5,minY:54,maxY:68},
      {minX:-18,maxX:5,minZ:-20,maxZ:6,minY:88,maxY:88}
    ])
  }
})

test('512 × 512 × 48 buildings stream individual sections without a dense interior cache',t=>{
  const b=makeBuilding('large',-16,51,-64,{style:'shop',width:512,depth:512,floors:48,
    finish:'industrial',use:'library',floorPlans:{47:{use:'office',finish:'cool'}}})
  const box={minX:169,maxX:184,minZ:97,maxZ:112,minY:286,maxY:290}
  const first=baked([b],box,true)
  assert.equal(first.size,16*16*5)
  assert.ok([...first.values()].some(s=>s==='minecraft:black_concrete'))
  const start=performance.now()
  let cells=0
  const emit=()=>cells++
  for(let i=0;i<100;i++)generate([b],emit,{...box,minX:64+i,maxX:79+i})
  const elapsed=performance.now()-start
  assert.equal(cells,100*16*16*5)
  t.diagnostic('100 clipped floors on a 512-square building: '+elapsed.toFixed(2)+' ms')
  assert.ok(elapsed<3000)
})
