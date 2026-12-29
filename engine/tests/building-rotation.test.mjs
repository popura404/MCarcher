import test from 'node:test'
import assert from 'node:assert/strict'
import {AIR,buildingEntrances,buildingGeometry,buildingPlan,FLOOR_HEIGHT as H,generate,
  makeBuilding,makePrefab,normalizeBuildingRotation,objectBounds,quarter} from '../index.ts'
import {baked,key,read,verifyClipped,verifySingle} from './util.mjs'

const house=(rotation,options={})=>makeBuilding('sample',-306,65,49,{
  style:'residential',width:12,depth:15,floors:3,rotation,...options
})
const directions=[[0,-1],[1,0],[0,1],[-1,0]]
const compass=['north','east','south','west']

test('fractional clockwise degrees wrap for buildings without changing prefab turns',()=>{
  for(const [rotation,expected] of [[-25.5,334.5],[382.25,22.25],[-720,0],[45,45],[NaN,0],[Infinity,0]]){
    assert.equal(normalizeBuildingRotation(rotation),expected)
    assert.equal(house(rotation).rotation,expected)
  }
  const template={name:'block',width:1,height:1,depth:1,palette:['minecraft:stone'],blocks:[0,0],offset:{x:0,y:0,z:0}}
  assert.equal(makePrefab('p',0,0,0,template,{rotation:51.5}).rotation,90)
  assert.deepEqual(baked([house(-25.5)]),baked([house(334.5)]))
})

test('the four walls rotate together, with a tight occupied anchor and no writes in empty corners',()=>{
  for(const rotation of [1,13,30,38.8,45,87.25,113,135,179,217,225,271,315,359.8]){
    const b=house(rotation),g=buildingGeometry(b),bounds=objectBounds(b)
    const [x0,z0]=g.project(0,0),[x1,z1]=g.project(b.width-1,0),[x2,z2]=g.project(0,b.depth-1)
    assert.ok(Math.abs((x1-x0)*(x2-x0)+(z1-z0)*(z2-z0))<1e-8)
    assert.ok(Math.abs(Math.hypot(x2-x0,z2-z0)-(b.depth-1))<1e-8)
    const rad=rotation*Math.PI/180
    assert.ok(Math.abs((x1-x0)/(b.width-1)-Math.cos(rad))<1e-8)
    assert.ok(Math.abs((z1-z0)/(b.width-1)-Math.sin(rad))<1e-8)
    const m=verifySingle(b)
    const xs=new Set(),zs=new Set()
    for(let z=-1;z<=g.depth;z++)for(let x=-1;x<=g.width;x++){
      const u=Math.floor((x-x0)*Math.cos(rad)+(z-z0)*Math.sin(rad)+.5+1e-10)
      const v=Math.floor((z-z0)*Math.cos(rad)-(x-x0)*Math.sin(rad)+.5+1e-10)
      const inside=u>=0&&v>=0&&u<b.width&&v<b.depth
      assert.deepEqual(g.toLocal(x,z),[u,v])
      assert.equal(g.contains(x,z),inside)
      const ground=read(m,x+b.x,b.y,z+b.z),ceiling=read(m,x+b.x,b.y+H*b.floors,z+b.z)
      if(inside){
        xs.add(x);zs.add(z)
        assert.equal(ground,b.floor)
        assert.ok(ceiling&&ceiling!==AIR)
      }else {
        assert.equal(ground,undefined)
        assert.equal(ceiling,undefined)
      }
    }
    assert.equal(Math.min(...xs),0);assert.equal(Math.min(...zs),0)
    assert.equal(Math.max(...xs),bounds.maxX-b.x);assert.equal(Math.max(...zs),bounds.maxZ-b.z)
    assert.equal(xs.size,g.width);assert.equal(zs.size,g.depth)
  }
})

test('exterior doors stay paired, loading bays open to the street, and both stair lanes stay cardinal',()=>{
  for(const style of ['shop','residential','warehouse'])for(const rotation of [7,37,38.8,45,52,131,225,315]){
    for(const [width,depth,doorOffset] of [[11,11,-99],[17,15,99],[31,21,0]]){
      const b=house(rotation,{style,width,depth,doorOffset}),g=buildingGeometry(b)
      const p=buildingPlan(b),entries=buildingEntrances(b),turn=quarter(rotation)
      const m=baked([b])
      assert.equal(entries.length,p.doorWidth)
      for(const {x,z,dx,dz} of entries){
        assert.equal(read(m,x+dx,b.y,z+dz),undefined)
        for(let h=1;h<=2;h++){
          assert.equal(read(m,x-dx,b.y+h,z-dz),AIR)
          const state=read(m,x,b.y+h,z)
          if(style==='warehouse')assert.equal(state,AIR)
          else{
            assert.ok(state.startsWith('minecraft:oak_door['))
            assert.ok(state.includes('facing='+compass[(turn+2)%4]))
            assert.ok(state.includes(h===1?'half=lower':'half=upper'))
          }
        }
      }
      for(let z=0;z<g.depth;z++)for(let x=0;x<g.width;x++){
        if(!g.contains(x,z)||directions.every(([a,c])=>g.contains(x+a,z+c)))continue
        const portal=style==='warehouse'&&entries.some(e=>e.x===b.x+x&&e.z===b.z+z)
        for(let f=0;f<b.floors;f++){
          const y=b.y+f*H+1
          if(!portal||f>1)assert.notEqual(read(m,b.x+x,y,b.z+z),AIR,'gap at '+[x,y,z,style,rotation])
        }
      }
      for(let lane=0;lane<2;lane++){
        let [x,z]=g.stair(p.stairX+lane,p.stairZ+5)
        const [dx,dz]=directions[turn]
        for(let step=1;step<=H;step++){
          x+=dx;z+=dz
          assert.deepEqual(g.stair(p.stairX+lane,p.stairZ+5-step),[x,z])
          for(let f=0;f<b.floors-1;f++){
            const y=b.y+H*f+step
            assert.ok(read(m,b.x+x,y,b.z+z).startsWith('minecraft:oak_stairs[facing='+compass[turn]+','))
            for(const h of [1,2])assert.equal(read(m,b.x+x,y+h,b.z+z),AIR)
          }
        }
      }
    }
  }
})

test('oblique clipped generation preserves authored singleton details, stair transitions and layer boundaries',()=>{
  const boxes=[[2,1,3,2,2,3,'minecraft:gold_block'],[2,1,4,2,1,4,'minecraft:emerald_block'],
    [6,1,6,9,2,9,'minecraft:lapis_block']]
  for(const rotation of [18,38.8,45,128,225,315]){
    const b=house(rotation,{width:19,depth:21,crown:'garden',facade:'frame',
      floorPlans:{0:{details:boxes,split:false},1:{partitionOffset:-3,doorOffset:2}}})
    const bounds=objectBounds(b),whole=baked([b]),tiled=new Map()
    assert.equal([...whole.values()].filter(s=>s==='minecraft:gold_block').length,2)
    assert.equal([...whole.values()].filter(s=>s==='minecraft:emerald_block').length,1)
    for(let x=b.x;x<=bounds.maxX;x+=11)for(let z=b.z;z<=bounds.maxZ;z+=13)for(let y=b.y;y<=bounds.maxY;y+=4){
      generate([b],(x,y,z,s)=>tiled.set(key(x,y,z),s),{minX:x,maxX:x+10,minZ:z,maxZ:z+12,minY:y,maxY:y+3})
    }
    assert.deepEqual(tiled,whole)
    const [x,z]=buildingGeometry(b).toWorld(2,3)
    verifyClipped([b],[{minX:x+b.x,maxX:x+b.x,minZ:z+b.z,maxZ:z+b.z,minY:b.y+1,maxY:b.y+1},
      {...bounds,minY:b.y+H,maxY:b.y+H},{...bounds,minY:b.y+H*3}])
  }
})
