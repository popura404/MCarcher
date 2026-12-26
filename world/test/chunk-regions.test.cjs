'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const {world,region,chunk,section} = require('./fixtures.cjs');
const {openWorld} = require('../index.cjs');
const {inspectRegion,rewriteRegion} = require('../chunk-regions.cjs');

const S = 4096;
const bytes = async file=>fs.readFile(file);

test('negative slots, external payloads and holes compact without changing neighbours or source',async t=>{
  const dir = await world(t), source = path.join(dir,'source'), target = path.join(dir,'region');
  await fs.mkdir(target);
  const file = await region(source,-2,-1,[
    {cx:-33,cz:-1,raw:chunk(-33,-1,[]),external:true},
    {cx:-63,cz:-32,raw:chunk(-63,-32,[section(4,['minecraft:stone'])]),codec:1,timestamp:0xf0000000},
    {cx:-62,cz:-32,raw:chunk(-62,-32,[]),timestamp:99},
    {cx:-64,cz:-32,raw:chunk(-64,-32,[]),external:true,timestamp:12},
    {cx:-61,cz:-32,raw:chunk(-61,-32,[section(1,['minecraft:air','minecraft:dirt'],i=>i%2),
      section(2,['minecraft:air','minecraft:dirt'],i=>i%2)]),codec:3,timestamp:89}
  ]);
  const dest = path.join(target,path.basename(file));
  await fs.appendFile(file,Buffer.alloc(S*2,45));
  const before = await bytes(file), deleted = path.join(source,'c.-33.-1.mcc');
  const external = await bytes(deleted);
  const slots = new Set([1023,2,40]);
  const plan = await inspectRegion(file,-2,-1,slots);
  assert.deepEqual(plan.present,[2,1023]);
  assert.deepEqual(plan.invalid,[]);
  assert.deepEqual(plan.external,['c.-33.-1.mcc']);
  assert.equal(plan.beforeBytes,before.length);
  assert.equal(plan.afterBytes,before.length-4*S);
  assert.equal(plan.blocked,undefined);
  assert.equal(plan.stamp,(await inspectRegion(file,-2,-1,new Set([40,2,1023]))).stamp);
  await rewriteRegion(file,dest,-2,-1,slots,plan.stamp);
  assert.deepEqual(await bytes(file),before);
  assert.deepEqual(await bytes(deleted),external);
  const result = await bytes(dest);
  assert.equal(result.length,plan.afterBytes);
  for (const i of [2,1023]) {
    assert.equal(result.readUInt32BE(4*i),0);
    assert.equal(result.readUInt32BE(S+4*i),0);
  }
  for (const i of [0,1,3]) {
    const offset = before.readUIntBE(4*i,3)*S, size = before[4*i+3]*S;
    const start = result.readUIntBE(4*i,3)*S;
    assert.equal(before.readUInt32BE(S+4*i),result.readUInt32BE(S+4*i));
    assert.deepEqual(result.subarray(start,start+size),before.subarray(offset,offset+size));
  }
  await fs.copyFile(path.join(source,'c.-64.-32.mcc'),path.join(target,'c.-64.-32.mcc'));
  const reopened = await openWorld(dir);
  try {
    assert.equal(await reopened.getChunk(-33,-1),null);
    assert.equal(await reopened.getChunk(-62,-32),null);
    assert.equal((await reopened.getChunk(-63,-32)).timestamp,0xf0000000);
    assert.equal((await reopened.getChunk(-64,-32)).timestamp,12);
    assert.equal((await reopened.getChunk(-61,-32,true)).timestamp,89);
  } finally { await reopened.close(); }
});

test('missing tables, empty output, invalid selections, cancellation and exclusive creation',async t=>{
  const dir = await world(t), folder = path.join(dir,'entities'), slots = new Set([0]);
  const dest = path.join(dir,'out.mca');
  assert.deepEqual(await inspectRegion(dest,0,0,slots),
    {present:[],invalid:[],beforeBytes:0,afterBytes:0,external:[],stamp:''});
  await assert.rejects(inspectRegion(dest,0,0,new Set([-1])),{code:'COORD'});
  await assert.rejects(inspectRegion(dest,0,0,new Set([1024])),{code:'COORD'});
  const file = await region(folder,0,0,[{cx:0,cz:0,raw:Buffer.from('opaque entities')}]);
  const {stamp,afterBytes} = await inspectRegion(file,0,0,slots);
  assert.equal(afterBytes,8192);
  const aborted = AbortSignal.abort();
  await assert.rejects(inspectRegion(file,0,0,slots,aborted),{name:'AbortError'});
  await assert.rejects(rewriteRegion(file,dest,0,0,slots,stamp,aborted),{name:'AbortError'});
  await assert.rejects(rewriteRegion(file,dest,0,0,new Set([1]),stamp),{code:'FILE_CHANGED'});
  await rewriteRegion(file,dest,0,0,slots,stamp);
  await assert.rejects(rewriteRegion(file,dest,0,0,slots,stamp),{code:'EEXIST'});
  assert.deepEqual(await bytes(dest),Buffer.alloc(8192));
});

test('stale plans are rejected when either the region or its external file changes',async t=>{
  const dir = await world(t), folder = path.join(dir,'poi'), slots = new Set([0]);
  const file = await region(folder,0,0,[{cx:0,cz:0,raw:Buffer.from('opaque POI'),external:true}]);
  const dest = path.join(dir,'out.mca');
  for (const changed of [path.join(folder,'c.0.0.mcc'),file]) {
    const {stamp} = await inspectRegion(file,0,0,slots);
    await fs.appendFile(changed,Buffer.alloc(S));
    await assert.rejects(rewriteRegion(file,dest,0,0,slots,stamp),{code:'FILE_CHANGED'});
    await assert.rejects(fs.stat(dest),{code:'ENOENT'});
  }
});

test('overlaps and corrupt records anywhere block rewriting, but only selected slots appear in counts',async t=>{
  const dir = await world(t), folder = path.join(dir,'region'), slots = new Set([0]);
  const file = await region(folder,0,0,[
    {cx:0,cz:0,raw:chunk(0,0,[])},{cx:1,cz:0,raw:chunk(1,0,[])},
    {cx:2,cz:0,raw:chunk(2,0,[]),external:true}
  ]);
  const dest = path.join(dir,'out.mca');
  const original = await bytes(file);
  const check = async (data,invalid)=>{
    await fs.writeFile(file,data);
    const report = await inspectRegion(file,0,0,slots);
    assert.ok(report.blocked);
    assert.deepEqual(report.invalid,invalid);
    assert.deepEqual(report.present,invalid.length?[]:[0]);
    await assert.rejects(rewriteRegion(file,dest,0,0,slots,report.stamp),{code:'BAD_REGION'});
    await assert.rejects(fs.stat(dest),{code:'ENOENT'});
    assert.deepEqual(await bytes(file),data);
  };
  const overlap = Buffer.from(original);
  overlap.copy(overlap,4,0,4);
  await check(overlap,[0]);
  await check(original.subarray(0,8191),[0]);
  const beyond = Buffer.from(original);
  beyond.writeUIntBE(65535,4,3);
  await check(beyond,[]);
  const badLength = Buffer.from(original);
  badLength.writeUInt32BE(S,2*S);
  await check(badLength,[0]);
  await fs.unlink(path.join(folder,'c.2.0.mcc'));
  await check(original,[]);
  const missing = await inspectRegion(file,0,0,new Set([2]));
  assert.deepEqual(missing.invalid,[2]);
  assert.deepEqual(missing.external,[]);
});
