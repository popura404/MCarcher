import test from 'node:test'
import assert from 'node:assert/strict'
import {bundle} from './bundle.mjs'

const {sampleHeight,validateHeightfield}=bundle("export * from './src/heightfield.ts'")
const field=(values,width,depth,options={})=>({
  x:-3,z:-2,min:0,max:10,width,depth,invert:false,heights:Uint16Array.from(values),...options
})
const grid=o=>Array.from({length:o.depth},(_,v)=>
  Array.from({length:o.width},(_,u)=>sampleHeight(o,o.x+u,o.z+v)))

test('old 1:1 heightmaps retain every 8-bit intensity and low 16-bit differences',()=>{
  const values=Array.from({length:256},(_,n)=>n*257)
  for(const invert of [false,true]){
    const o=field(values,16,16,{min:-24,max:231,invert})
    validateHeightfield(o)
    assert.deepEqual(grid(o).flat(),values.map(v=>-24+(invert?255-v/257:v/257)))
  }
  const precise=field([0,32767,32768,65535],4,1,{min:-2048,max:2047})
  assert.deepEqual(grid(precise),[[-2048,-1,0,2047]])
  assert.deepEqual(grid({...precise,invert:true}),[[2047,0,-1,-2048]])
  assert.deepEqual(grid({...precise,min:34,max:34}),[[34,34,34,34]])
})

test('negative world coordinates floor to the containing block and clamp outside each edge',()=>{
  const o=field([0,65535,13107,39321],2,2)
  assert.equal(sampleHeight(o,-2.001,-1.01),0)
  assert.equal(sampleHeight(o,-2,-1.01),10)
  assert.equal(sampleHeight(o,-2.999,-1),2)
  assert.equal(sampleHeight(o,-1.001,-0.2),6)
  assert.equal(sampleHeight(o,-4,-1),2)
  assert.equal(sampleHeight(o,-1,-2),10)
  assert.equal(sampleHeight(o,1000,-1000),10)
  assert.equal(sampleHeight(o,-1000,1000),2)
  assert.throws(()=>sampleHeight(o,NaN,0))
  assert.throws(()=>sampleHeight(o,0,Infinity))
})

test('bilinear sampling aligns centers, extends border pixels and rounds Y only once',()=>{
  const o=field([0,65535,65535,0],4,4,{sourceWidth:2,sourceDepth:2,max:8})
  validateHeightfield(o)
  const expected=[[0,2,6,8],[2,3,5,6],[6,5,3,2],[8,6,2,0]]
  assert.deepEqual(grid(o),expected)
  assert.deepEqual(grid({...o,sampling:'linear'}),expected)
  assert.deepEqual(grid({...o,invert:true}),expected.map(row=>row.map(y=>8-y)))
  // At the middle pixel, 16383.5 is just below 65535 / 4.
  assert.equal(grid(field([16383,16384],3,1,{sourceWidth:2,max:2}))[0][1],0)
  // The exact tenth and nine-tenths of this ramp land on half-block ties.
  assert.deepEqual(grid(field([0,65535],5,1,{sourceWidth:2,max:5})),[[0,1,3,5,5]])
})

test('nearest and linear downsampling use the center of each destination cell',()=>{
  const o=field([0,13107,39321,65535],2,1,{sourceWidth:4})
  assert.deepEqual(grid(o),[[1,8]])
  assert.deepEqual(grid({...o,sampling:'nearest'}),[[2,10]])
  assert.deepEqual(grid({...o,width:1}),[[4]])
  assert.deepEqual(grid({...o,width:1,sampling:'nearest'}),[[6]])
  const col=field([0,32768,65535],1,5,{sourceDepth:3})
  validateHeightfield(col)
  assert.deepEqual(grid(col).flat(),[0,2,5,8,10])
  assert.deepEqual(grid({...col,flipZ:true}).flat(),[10,8,5,2,0])
})

test('flips mirror the sampled block grid even at nearest-neighbor ties',()=>{
  const base=field([0,65535,13107,39321],3,5,{sourceWidth:2,sourceDepth:2})
  for(const sampling of ['nearest','linear']){
    const o={...base,sampling}
    const expected=grid(o)
    if(sampling==='nearest')assert.deepEqual(expected[0],[0,10,10])
    const mirrored=expected.map(row=>row.toReversed())
    assert.deepEqual(grid({...o,flipX:true}),mirrored)
    assert.deepEqual(grid({...o,flipZ:true}),expected.toReversed())
    assert.deepEqual(grid({...o,flipX:true,flipZ:true}),mirrored.toReversed())
  }
})

test('1 × 1 and very large destinations reuse the source buffer without allocating a target',()=>{
  const data=new Uint16Array([0,65535,0])
  const o=Object.freeze(field([],2**20,2**20,{heights:data.subarray(1,2),sourceWidth:1,sourceDepth:1,
    x:-18000000,z:21000000,min:3,max:113,flipX:true,flipZ:true}))
  validateHeightfield(o)
  for(const sampling of ['nearest','linear']){
    const p={...o,sampling}
    assert.equal(sampleHeight(p,p.x,p.z),113)
    assert.equal(sampleHeight(p,p.x+p.width-1,p.z+p.depth-1),113)
  }
  assert.equal(o.heights.buffer,data.buffer)
  data[1]=0
  assert.equal(sampleHeight(o,o.x+7,o.z+19),3)
  const single=field([65535],1,1,{invert:true})
  validateHeightfield(single)
  assert.deepEqual(grid(single),[[0]])
})

// Independent exact area weights for a 2 × 2 source. Probe isolated cells
// of a trillion-block target without iterating through the rest of the map.
test('clipped samples on large targets agree with exact rational Y values',()=>{
  const values=[0n,50000n,15535n,65535n]
  for(const [w,d] of [[1048575,1048573],[1048576,999991],[17,23]]){
    const o=field(values.map(Number),w,d,{sourceWidth:2,sourceDepth:2,min:-2048,max:2047})
    validateHeightfield(o)
    const weights=(i,n)=>{
      const b=BigInt(Math.max(0,Math.min(2*n,4*i+2-n)))
      return [2n*BigInt(n)-b,b]
    }
    const xs=[0,1,Math.floor(w/3),Math.floor(w/2),Math.floor(w*2/3),w-1]
    const zs=[0,1,Math.floor(d/3),Math.floor(d/2),Math.floor(d*2/3),d-1]
    for(const x of xs)for(const z of zs){
      const wx=weights(x,w),wz=weights(z,d)
      const sum=values.reduce((s,h,i)=>s+h*wx[i%2]*wz[i>>1],0n)
      const scale=4n*65535n*BigInt(w)*BigInt(d)
      const expected=-2048+Number((sum*4095n+scale/2n)/scale)
      assert.equal(sampleHeight(o,o.x+x,o.z+z),expected)
    }
  }
})

test('validation rejects bad dimensions, mismatched buffers and invalid options before sampling',()=>{
  const o=field([1,2,3,4],2,2)
  validateHeightfield(o)
  for(const patch of [
    {width:0},{depth:1.25},{width:1048577,sourceWidth:2},{depth:1048577,sourceDepth:2},
    {sourceWidth:0},{sourceDepth:-2},{sourceWidth:2.5},{sourceDepth:null},{sourceWidth:1},
    {heights:[1,2,3,4]},{heights:new Uint8Array(4)},{heights:new Uint16Array(3)},
    {min:-2049},{max:2048},{min:3,max:2},{max:NaN},{min:0.5},
    {invert:0},{flipX:1},{flipZ:null},{sampling:'cubic'},{sampling:null},
    {x:Infinity},{z:-1.5},{x:Number.MAX_SAFE_INTEGER}
  ])assert.throws(()=>validateHeightfield({...o,...patch}),JSON.stringify(patch))
  assert.throws(()=>validateHeightfield({...o,sourceWidth:8192,sourceDepth:4097}),/33554432/)
  assert.throws(()=>validateHeightfield({...o,sourceWidth:8192,sourceDepth:4096}),/长度/)
})
