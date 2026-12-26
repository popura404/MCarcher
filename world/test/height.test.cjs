'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const zlib = require('node:zlib');
const {readHeight} = require('../height.cjs');
const {crc32} = require('../crc.cjs');

function u32(v) {
  const b=Buffer.alloc(4);
  b.writeUInt32BE(v);
  return b;
}
function tag(type,b=Buffer.alloc(0)) {
  const chunk=Buffer.concat([Buffer.from(type),b]);
  return Buffer.concat([u32(b.length),chunk,u32(crc32(chunk))]);
}
function png(width,height,bits,type,pixelBytes,interlace=0,extra=[]) {
  const head=Buffer.concat([u32(width),u32(height),Buffer.from([bits,type,0,0,interlace])]);
  const stream=zlib.deflateSync(pixelBytes);
  return Buffer.concat([
    Buffer.from([137,80,78,71,13,10,26,10]),tag('IHDR',head),
    tag('gAMA',u32(45455)),...extra,tag('IDAT',stream.subarray(0,3)),
    tag('IDAT',stream.subarray(3)),tag('IEND')
  ]);
}

test('8 and 16 bit samples, low-byte precision and no gamma correction',()=>{
  const eight=png(3,2,8,0,Buffer.from([0,0,128,255,0,64,32,17]));
  const h=readHeight(new Uint8Array(eight));
  assert.equal(h.width,3);
  assert.equal(h.depth,2);
  assert.deepEqual([...h.heights],[0,128*257,65535,64*257,32*257,17*257]);
  const sixteen=png(4,1,16,0,Buffer.from([0,0,0,128,2,128,3,255,255]));
  assert.deepEqual([...readHeight(sixteen).heights],[0,32770,32771,65535]);
});

test('all five PNG filters decoded exactly',()=>{
  // Each row reconstructs [10,20,30] regardless of the prediction filter.
  const bytes=Buffer.from([0,10,20,30, 1,10,10,10, 2,0,0,0, 3,5,5,5, 4,0,0,0]);
  const h=readHeight(png(3,5,8,0,bytes));
  for(let i=0;i<h.heights.length;i++)assert.equal(h.heights[i],(i%3+1)*2570);
});

test('Adam7 interlaced samples and sub-byte samples',()=>{
  const passes=[[0,0,8,8],[4,0,8,8],[0,4,4,8],[2,0,4,4],[0,2,2,4],[1,0,2,2],[0,1,1,2]];
  for(const [w,h] of [[9,11],[1,8],[3,2],[4,1]]){
    const data=[];
    for(const [x0,z0,sx,sz] of passes)for(let z=z0;z<h&&x0<w;z+=sz){
      data.push(0);
      for(let x=x0;x<w;x+=sx)data.push(z*w+x);
    }
    const image=readHeight(png(w,h,8,0,Buffer.from(data),1));
    for(let i=0;i<w*h;i++)assert.equal(image.heights[i],i*257);
  }
  assert.deepEqual([...readHeight(png(5,1,1,0,Buffer.from([0,0b01100000]))).heights],[0,65535,65535,0,0]);
  assert.deepEqual([...readHeight(png(4,1,2,0,Buffer.from([0,0b00011011]))).heights],[0,21845,43690,65535]);
  assert.deepEqual([...readHeight(png(2,1,4,0,Buffer.from([0,0xaf]))).heights],[43690,65535]);
});

test('grayscale RGB and palette accepted, ambiguous color and alpha rejected',()=>{
  const h=readHeight(png(1,1,8,6,Buffer.from([0,128,128,128,255])));
  assert.equal(h.heights[0],128*257);
  assert.throws(()=>readHeight(png(1,1,8,6,Buffer.from([0,128,128,128,254]))),{code:'PNG_ALPHA'});
  assert.throws(()=>readHeight(png(1,1,8,2,Buffer.from([0,128,127,128]))),{code:'PNG_COLOR'});
  assert.throws(()=>readHeight(png(1,1,8,0,Buffer.from([0,10]),0,[tag('tRNS',Buffer.from([0,10]))])),{code:'PNG_ALPHA'});
  const p=readHeight(png(2,1,1,3,Buffer.from([0,128]),0,[tag('PLTE',Buffer.from([3,3,3,239,239,239]))]));
  assert.deepEqual([...p.heights],[239*257,3*257]);
});

test('CRC, header, size and decode budgets enforced before import',()=>{
  const valid=png(1,1,8,0,Buffer.from([0,70]));
  const wrong=Buffer.from(valid);wrong[24]^=7;
  for(const data of [Buffer.from('invalid'),wrong,valid.subarray(0,valid.length-1),
    png(65536,65536,16,0,Buffer.from([0])),png(1,1,16,0,Buffer.alloc(100000))]){
    assert.throws(()=>readHeight(data),{code:'PNG'});
  }
});
