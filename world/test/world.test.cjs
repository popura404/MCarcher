'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const {createReadStream} = require('node:fs');
const {createHash} = require('node:crypto');
const path = require('node:path');
const {openWorld, blockAt, WorldReadError, colorForBlock} = require('../index.cjs');
const {decodeChunk} = require('../chunk.cjs');
const {world, superflat, metadata, region, chunk, section} = require('./fixtures.cjs');

const air = 'minecraft:air', stone = 'minecraft:stone';

async function fixture(t, dimension, options) {
  const dir = await world(t);
  return {dir, folder:path.join(dir,'region'), open:async () => {
    const w = await openWorld(dir, dimension, options);
    t.after(() => w.close());
    return w;
  }};
}

test('negative coordinates, low Y, palette, top and entity locations', async t => {
  const f = await fixture(t);
  const palette = [air, 'minecraft:cave_air', {name:'city:street',props:{wet:'false',axis:'x'}}];
  const raw = chunk(-33, -1, [
    section(-4, [stone]), section(-3, palette, i => i === 2563 ? 2 : i & 1),
    section(-2, ['minecraft:void_air'])
  ], {entities:[[-526,-38,-16,'city:plate']]});
  await region(f.folder,-2,-1,[{cx:-33,cz:-1,raw}]);
  const w = await f.open();
  assert.equal(w.info.name, '城🏙️ · 大地图');
  assert.deepEqual(w.info.spawn, {x:-1,y:72,z:14});
  assert.deepEqual(w.regions(), [[-2,-1]]);
  assert.equal(w.info.minY,-64);
  const mask = await w.regionMask(-2,-1);
  assert.equal(mask[1023],1);
  mask[1023] = 0;
  assert.equal((await w.regionMask(-2,-1))[1023],1);
  assert.equal(await w.getChunk(-32,-1),null);
  assert.equal(await w.getChunk(-34,-1),null);
  const [basic, data, extra] = await Promise.all([w.getChunk(-33,-1),w.getChunk(-33,-1,true),w.getChunk(-33,-1,true)]);
  assert.equal(w.stats().decoded,1);
  assert.equal(data.timestamp,13005);
  assert.equal(data.partial,false);
  assert.deepEqual(data.blockEntities,[{x:-526,y:-38,z:-16,id:'city:plate'}]);
  assert.equal(basic.sections,undefined);
  assert.equal(data.heights[3],-38);
  assert.equal(data.heights[9],-49);
  assert.equal(data.palette[basic.top[3]],'city:street[axis=x,wet=false]');
  assert.equal(data.colors[3],colorForBlock(data.palette[basic.top[3]]));
  assert.equal(blockAt(data,-525,-38,-16),'city:street[axis=x,wet=false]');
  assert.equal(blockAt(data,-525,-62,-16),stone);
  assert.equal(blockAt(data,-525,-14,-16),air);
  assert.equal(blockAt(data,-525,-32,-16),'minecraft:void_air');
  assert.throws(() => blockAt(basic,-525,-32,-16),{code:'NO_DETAIL'});
  assert.throws(() => blockAt(data,-100,-32,-16),{code:'COORD_MISMATCH'});
  structuredClone(data,{transfer:[data.heights.buffer,data.sections[1].blocks.buffer]});
  assert.equal(extra.heights[3],-38);
  assert.equal(blockAt(await w.getChunk(-33,-1,true),-525,-38,-16),'city:street[axis=x,wet=false]');
  assert.equal(w.stats().hits,1);
  await w.close();
  await w.close();
  await assert.rejects(w.getChunk(-33,-1), {code:'CLOSED'});
});

test('mixed worlds retain complete mod states and entity positions without a mod registry',async t=>{
  const f=await fixture(t);
  const panel='orphan:panel[facing=east,material=paint:steel/blue+2]';
  const raw=chunk(-1,0,[section(4,[air,stone,
    {name:'orphan:panel',props:{material:'paint:steel/blue+2',facing:'east'}},
    {name:'machines:press',props:{setting:'+1.5'}}],i=>i<3?i+1:0)],
    {entities:[[-14,64,0,'machines:press']]});
  const file=await region(f.folder,-1,0,[{cx:-1,cz:0,raw}]);
  const before=await fs.readFile(file),w=await f.open();
  const preview=await w.getChunk(-1,0);
  assert.equal(preview.palette[preview.top[1]],panel);
  assert.equal(preview.colors[1],colorForBlock(panel));
  assert.notEqual(preview.colors[1],0);
  const c=await w.getChunk(-1,0,true);
  assert.equal(blockAt(c,-16,64,0),stone);
  assert.equal(blockAt(c,-15,64,0),panel);
  assert.equal(blockAt(c,-14,64,0),'machines:press[setting=+1.5]');
  assert.deepEqual(c.blockEntities,[{x:-14,y:64,z:0,id:'machines:press'}]);
  assert.deepEqual(await fs.readFile(file),before);
});

test('malformed mod values cannot inject properties or NBT into a palette entry',()=>{
  for(const value of ['','north,east=true','north]','x=y','x{tag:1}','x\n','a b','x|y']){
    const bad=chunk(0,0,[section(0,[{name:'demo:panel',props:{skin:value}}])]);
    assert.throws(()=>decodeChunk(bad,0,0,0,-64,true),{code:'BLOCK_STATE'});
  }
});

test('all 4–12 bit packed widths, including non-aligned long words', () => {
  for (const count of [2,16,17,33,65,129,257,513,1025,2049,4096]) {
    const palette = Array.from({length:count},(_,i)=>i?'test:block_'+i:air);
    const fn = i => (i*167+Math.floor(i/7))%count;
    const c = decodeChunk(chunk(0,0,[section(1,palette,fn)]),0,0,0,-64,true);
    assert.equal(c.sections.length,1);
    const blocks = c.sections[0].blocks;
    for (let p=0;p<4096;p++) assert.equal(c.palette[blocks[p]],palette[fn(p)]);
    for (let i=0;i<256;i++) {
      let y = 15;
      while(y>=0&&!fn(i+y*256)) --y;
      assert.equal(c.heights[i], y<0?-65:y+16);
      assert.equal(c.palette[c.top[i]], y<0?air:palette[fn(i+y*256)]);
    }
  }
});

test('surface preview and full detail agree across repeated and buried palettes', () => {
  const paint=[air,'minecraft:gold_block',stone];
  const raw=chunk(0,0,[
    section(-3,['minecraft:clay']),
    section(-2,paint,i=>1+(i&1)),
    section(-1,paint,i=>i%5===0?0:1),
    section(0,[air]),section(1,[air])
  ]);
  const full=decodeChunk(raw,0,0,0,-64,true);
  const peek=decodeChunk(raw,0,0,0,-64,false);
  assert.deepEqual(full.heights,peek.heights);
  assert.deepEqual(full.top,peek.top);
  assert.deepEqual(full.colors,peek.colors);
  assert.equal(blockAt(full,0,-48,0),'minecraft:clay');
  assert.ok(peek.palette.length<full.palette.length);
  const hidden=chunk(0,0,[section(-3,paint,()=>15),section(1,[stone])]);
  assert.equal(decodeChunk(hidden,0,0,0,-64,false).heights[0],31);
  assert.throws(()=>decodeChunk(hidden,0,0,0,-64,true),{code:'BLOCK_INDEX'});
});

test('custom dimensions and storage methods, including external .mcc', async t => {
  const f = await fixture(t,'atlas:floating/valley');
  const custom = path.join(f.dir,'dimensions','atlas','floating','valley','region');
  const cases = [1,2,3,2].map((codec,i)=>({
    cx:i,cz:0,raw:chunk(i,0,[section(-8,[stone])],{status:i===3?'biomes':'full'}),codec,external:i===3
  }));
  await region(custom,0,0,cases);
  await region(path.join(f.dir,'dimensions','mod','elsewhere','region'),0,0,[]);
  const w = await f.open();
  assert.equal(w.info.minY,-128);
  assert.equal(w.info.maxY,383);
  assert.equal(w.info.assumedHeight,false);
  assert.ok(w.info.dimensions.includes('mod:elsewhere'));
  const data=await w.getChunks([[3,0],[0,0],[1,0],[2,0]],false);
  assert.equal(data[0].partial,true);
  assert.equal(data[1].status,'minecraft:full');
  assert.deepEqual(data.map(c=>c.heights[0]),[-113,-113,-113,-113]);
  const nether = await openWorld(f.dir,'minecraft:the_nether');
  assert.equal(nether.info.minY,0);
  assert.equal(nether.info.maxY,255);
  assert.deepEqual(nether.regions(),[]);
  await nether.close();
  await assert.rejects(openWorld(f.dir,'../world'),{code:'DIMENSION'});
});

test('large jumps, bounded LRU, refresh and close', async t => {
  const f = await fixture(t,undefined,{concurrency:3,regionLimit:1,cacheMiB:1});
  const secs = Array.from({length:24},(_,i)=>section(i-4,[stone]));
  const coords = [];
  for(let k=0;k<14;k++) {
    const rx=(k-7)*2400;
    const cx=rx*32+29;
    await region(f.folder,rx,0,[{cx,cz:0,raw:chunk(cx,0,secs)}]);
    coords.push([cx,0]);
  }
  const w=await f.open();
  assert.equal(w.info.regionCount,14);
  assert.equal(w.stats().regionReads,0);
  const all=await w.getChunks(coords,true);
  assert.equal(all[0].heights[0],319);
  assert.ok(w.stats().regions<=1);
  assert.ok(w.stats().bytes<=1048576);
  assert.ok(w.stats().cached<=5);
  const [lastX]=coords.at(-1);
  await region(f.folder,Math.floor(lastX/32),0,[{cx:lastX,cz:0,raw:chunk(lastX,0,[section(0,[stone])])}]);
  assert.equal((await w.getChunk(lastX,0,true)).heights[0],319);
  await region(f.folder,1,0,[{cx:32,cz:0,raw:chunk(32,0,[section(1,[stone])])}]);
  await w.invalidate([[lastX,0]]);
  assert.equal(w.info.regionCount,15);
  assert.equal((await w.getChunk(lastX,0,true)).heights[0],15);
  assert.equal((await w.getChunk(32,0,true)).heights[0],31);
  await Promise.all([w.invalidate(),w.invalidate(),w.getChunk(32,0)]);
  const calls=Promise.allSettled(coords.map(([x,z])=>w.getChunk(x,z,true)));
  await w.close();
  const finished=await calls;
  assert.ok(finished.every(v=>v.status==='fulfilled'||v.reason.code==='CLOSED'));
  assert.equal(w.stats().cached,0);
  assert.equal(w.stats().regions,0);
});

test('malformed sectors, external data, codecs and IDs do not become air', async t => {
  const f = await fixture(t);
  const file=await region(f.folder,0,0,[
    {cx:0,cz:0,raw:chunk(0,0,[])},
    {cx:1,cz:0,raw:chunk(1,0,[])},
    {cx:2,cz:0,raw:chunk(2,0,[]),external:true},
    {cx:3,cz:0,raw:chunk(3,0,[]),codec:4},
    {cx:4,cz:0,raw:chunk(4,0,[],{version:2724})},
    {cx:5,cz:0,raw:chunk(55,0,[])},
    {cx:6,cz:0,raw:Buffer.from([10,0,0,9,0,0,1,255,255,255,255])},
    {cx:7,cz:0,raw:chunk(7,0,[section(3,[air,stone],()=>13)])},
    {cx:8,cz:0,raw:chunk(8,0,[section(16,['bad id'])])},
    {cx:9,cz:0,raw:chunk(9,0,[section(16,[air,stone])])}
  ]);
  const b=await fs.readFile(file);
  b.copy(b,4,0,4);
  await fs.writeFile(file,b);
  await fs.unlink(path.join(f.folder,'c.2.0.mcc'));
  const w=await f.open();
  const mask=await w.regionMask(0,0);
  assert.deepEqual([...mask.subarray(0,4)],[2,2,1,1]);
  const failures=['BAD_SECTOR','BAD_SECTOR','MISSING_EXTERNAL','CODEC','LEGACY_CHUNK','COORD_MISMATCH',
    'NBT_LENGTH','BLOCK_INDEX','BLOCK_ID','BLOCK_COUNT'];
  for(const [i,code] of failures.entries()){
    await assert.rejects(w.getChunk(i,0),e=>e instanceof WorldReadError&&e.code===code);
  }
  await assert.rejects(w.getChunk(0.5,0),{code:'COORD'});
  assert.equal(w.stats().cached,0);
  await fs.writeFile(path.join(f.dir,'level.dat'),metadata('old',2000));
  await assert.rejects(openWorld(f.dir),{code:'LEGACY'});
});

async function snapshot(source) {
  const files=(await fs.readdir(path.join(source,'region'))).filter(s=>s.endsWith('.mca')||s.endsWith('.mcc')).sort();
  const hashes=[];
  for (const file of ['level.dat',...files.map(n=>path.join('region',n))]) {
    const hash=createHash('sha256');
    for await (const bytes of createReadStream(path.join(source,file))) hash.update(bytes);
    hashes.push([file,hash.digest('hex')]);
  }
  return hashes;
}

async function checkSuperflat(source) {
  const before=await snapshot(source);
  const w=await openWorld(source);
  let complete=0;
  try {
    for(const [rx,rz] of w.regions()){
      const coords=[];
      const mask=await w.regionMask(rx,rz);
      for(let i=0;i<1024;i++)if(mask[i]===1)coords.push([rx*32+i%32,rz*32+(i>>5)]);
      for(let i=0;i<coords.length;i+=32){
        const batch=await w.getChunks(coords.slice(i,i+32),true);
        complete+=batch.filter(c=>c&&!c.partial).length;
      }
    }
    assert.ok(complete>0);
    const c=await w.getChunk(0,0,true);
    assert.ok(c,'expected a superflat fixture containing chunk 0,0');
    assert.equal(c.dataVersion,3465);
    assert.equal(blockAt(c,0,c.heights[0],0),c.palette[c.top[0]]);
    assert.equal(c.heights[0],-61);
    assert.equal(c.palette[c.top[0]],'minecraft:grass_block[snowy=false]');
  } finally {await w.close();}
  assert.deepEqual(await snapshot(source),before);
  return complete;
}

test('synthetic 1.20.1 superflat fixture reads 81 complete chunks without changing disk contents', async t => {
  const {dir,cleanup}=await superflat();
  t.after(cleanup);
  assert.equal(await checkSuperflat(dir),81);
});

test('real Forge fixture read-only smoke test (when available)', async t => {
  if(!process.env.MCARCHER_FORGE_WORLD)return t.skip('set MCARCHER_FORGE_WORLD to an offline 1.20.1 superflat test world copy');
  await checkSuperflat(path.resolve(process.env.MCARCHER_FORGE_WORLD));
});
