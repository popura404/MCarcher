'use strict';

// node --expose-gc tools/cache-stress.cjs [existing sparse fixture] [--cache 32|48|128] [--passes 4]
// Reads only through the same world API used by the MCP session. No
// fixture generation, writes, invalidation, OS cache flush or synthetic GC
// inside a timed pass. The first pass fills the cache, later passes revisit
// the exact same coordinates after traversing more than one cache of data.
const path = require('node:path');
const assert = require('node:assert/strict');
const {performance} = require('node:perf_hooks');
const {setImmediate: tick} = require('node:timers/promises');
const {openWorld, blockAt} = require('../world/index.cjs');

const DEFAULT = process.env.STUDIO_STRESS;
const MiB = 1024 * 1024;
const round = n => Math.round(n * 100) / 100;
const clock = () => performance.now();
const memoryKeys = ['heapUsed', 'arrayBuffers', 'rss'];
const asMiB = mem => Object.fromEntries(memoryKeys.map(k => [k, round(mem[k] / MiB)]));
const gc = typeof global.gc === 'function';

function options(argv) {
  let dir, cacheMiB = 32, passes = 4;
  for (let i = 0; i < argv.length; ++i) {
    const arg = argv[i];
    if (arg === '--cache') cacheMiB = Number(argv[++i]);
    else if (arg === '--passes') passes = Number(argv[++i]);
    else if (!arg.startsWith('-') && !dir) dir = arg;
    else throw Error('用法：node --expose-gc tools/cache-stress.cjs [已有稀疏存档] [--cache 32|48|128] [--passes 4]');
  }
  assert.ok([32,48,128].includes(cacheMiB), '缓存须设为 32、48 或 128 MiB');
  assert.ok(Number.isInteger(passes) && passes >= 3 && passes <= 20, '往返次数须为 3 至 20');
  assert.ok(dir || DEFAULT, '请指定稀疏存档目录或设置 STUDIO_STRESS');
  return {dir:path.resolve(dir || DEFAULT), cacheMiB, passes};
}

function square(cx, cz, r) {
  const coords = [];
  for (let z = cz-r; z <= cz+r; z++) for (let x = cx-r; x <= cx+r; x++) coords.push([x,z]);
  return coords;
}

function route(world) {
  assert.equal(world.info.name, '方域 · 稀疏河谷测试', '请选择 tools/sparse.cjs 已生成的测试存档');
  // Jump to (-10003, 20481) in both block and chunk coordinate units.
  const centers = [[0,0],[Math.floor(-10003/16),Math.floor(20481/16)],[-10003,20481]];
  const dense = new Set(), views = [];
  for (const [cx,cz] of centers) {
    for (const [x,z] of square(cx,cz,12)) dense.add((x>>5)+','+(z>>5));
    for (const dz of [-8,0,8]) for (const dx of [-8,0,8]) views.push(square(cx+dx,cz+dz,4));
  }
  const far = world.regions().filter(([rx,rz]) => !dense.has(rx+','+rz))
    .sort(([a,b],[c,d]) => a-c || b-d);
  assert.ok(far.length >= 2000 && far.length <= 4096, '稀疏区域数量与测试存档不符');
  return {views, far, unique:centers.length*625 + far.length};
}

async function run({dir, cacheMiB, passes}) {
  const config = {cacheMiB, concurrency:5, regionLimit:48};
  const peak = {heapUsed:0, arrayBuffers:0, rss:0};
  const high = {bytes:0, cached:0, regions:0};
  function sample() {
    const m = process.memoryUsage();
    for (const k of memoryKeys) peak[k] = Math.max(peak[k], m[k]);
    return m;
  }
  async function settled() {
    // Allow native buffer finalizers and completed promise chains to drain.
    for (let i = 0; i < 2; i++) { await tick(); if (gc) global.gc(); }
    await tick();
    return asMiB(sample());
  }
  const result = {node:process.version, dir, config, forcedGc:gc, baselineMiB:await settled()};
  const start = clock();
  const w = await openWorld(dir, 'minecraft:overworld', config);
  result.openMs = round(clock()-start);
  function check() {
    const s = w.stats();
    for (const k of Object.keys(high)) high[k] = Math.max(high[k], s[k]);
    assert.ok(s.bytes >= 0 && s.bytes <= cacheMiB*MiB, '解码缓存超过预算');
    assert.ok(s.regions <= config.regionLimit, '区域句柄超过限制');
    return s;
  }
  try {
    const {views, far, unique} = route(w);
    result.regions = w.info.regionCount;
    result.fullChunks = unique;
    // The decoder skips completely empty sections. Count the actual block
    // arrays once per distinct coordinate, retaining no references to them.
    let seen = new Set(), sectionBytes = 0;
    result.atOpen = check();
    assert.equal(result.atOpen.regionReads + result.atOpen.decoded, 0, '建立索引时意外读取区域');
    result.indexedMiB = await settled();
    result.passes = [];
    let valid = 0, empty = 0, warmMs = 0, checksum = 0;
    async function visit(coords, detail, expected) {
      const chunks = await w.getChunks(coords, detail);
      sample(); // Includes caller-owned buffers before this batch is dropped.
      let count = 0;
      for (let i = 0; i < chunks.length; i++) {
        const c = chunks[i];
        if (!c) continue;
        const [x,z] = coords[i];
        assert.ok(c.cx === x && c.cz === z && !c.partial, '坐标或区块生成状态异常');
        const p = (x^z)&255;
        if (detail) {
          assert.ok(c.sections.length && c.sections.length <= 24);
          if (seen && !seen.has(x+','+z)) {
            seen.add(x+','+z);
            for (const section of c.sections) sectionBytes += section.blocks.byteLength;
          }
          assert.equal(blockAt(c,x*16+(p&15),c.heights[p],z*16+(p>>4)), c.palette[c.top[p]]);
        }
        checksum = (Math.imul(checksum,31) + c.heights[p] + c.colors[p]) >>> 0;
        ++count;
      }
      assert.equal(count, expected, '可用区块数量异常');
      valid += count;
      empty += coords.length-count;
      check();
    }
    for (let pass = 1; pass <= passes; pass++) {
      valid = empty = warmMs = checksum = 0;
      const prev = check(), t = clock();
      for (const coords of views) {
        await visit(coords,true,81);
        const cached = check(), warm = clock();
        await visit(coords,false,81); // Overview can reuse the detailed entry.
        warmMs += clock()-warm;
        assert.equal(check().hits - cached.hits, 81, '回访刚读取的视口时发生缓存未命中');
      }
      const denseMs = clock()-t;
      // Each remote file has one real chunk. Request its full 3x3 viewport
      // including holes. Keep only eight masks and one bounded batch alive.
      for (let i = 0; i < far.length; i += 8) {
        const batch = far.slice(i,i+8);
        const masks = await Promise.all(batch.map(([x,z]) => w.regionMask(x,z)));
        const coords = [];
        for (let j = 0; j < batch.length; j++) {
          const [rx,rz] = batch[j], m = masks[j], k = m.indexOf(1);
          assert.ok(k >= 0 && k === m.lastIndexOf(1) && !m.includes(2), '远处区域索引异常');
          coords.push(...square(rx*32+(k&31), rz*32+(k>>5), 1));
        }
        await visit(coords,true,batch.length);
      }
      const ms = clock()-t, s = check();
      assert.ok(s.decoded - prev.decoded >= unique && s.cached < unique, '未覆盖完整的缓存轮换');
      if (seen) {
        assert.equal(seen.size, unique);
        result.allSectionArraysMiB = round(sectionBytes/MiB);
        seen = null;
      } else assert.equal(checksum,result.passes[0].checksum,'远距离回访时方块内容改变');
      result.passes.push({pass, ms:round(ms), denseMs:round(denseMs), warm81MeanMs:round(warmMs/views.length),
        sparseMs:round(ms-denseMs), views:views.length*2+far.length, valid, empty, checksum,
        decoded:s.decoded-prev.decoded, hits:s.hits-prev.hits, cached:s.cached, cacheMiB:round(s.bytes/MiB),
        beforeGcMiB:asMiB(sample()), settledMiB:await settled()});
    }
    const s = check();
    // All admissions are full chunks. No overview upgrades, invalidation or
    // oversize entries occur, so decoded-cached counts exact LRU evictions.
    result.cache = {...s, evictions:s.decoded-s.cached, regionEvictions:s.regionReads-s.regions, high};
    // tools/sparse.cjs writes exactly one 4096-byte sector per chunk. The
    // reader consumes it in full, plus 8192 bytes on each region open. These
    // are logical reads, excluding level.dat, not physical disk traffic.
    result.logicalReadBytes = {chunkSectors:s.decoded*4096, regionHeaders:s.regionReads*8192};
  } finally {
    await w.close();
  }
  const closed = check();
  assert.equal(closed.cached + closed.bytes + closed.regions, 0, '关闭后缓存或区域句柄未清空');
  result.closed = {cached:closed.cached, bytes:closed.bytes, regions:closed.regions, settledMiB:await settled()};
  result.sampledPeakMiB = asMiB(peak);
  result.processPeakRssMiB = round(process.resourceUsage().maxRSS/1024);
  if (gc) {
    const retained = m => m.heapUsed + m.arrayBuffers;
    const live = result.passes.map(p => retained(p.settledMiB));
    result.retainedSpreadMiB = round(Math.max(...live)-Math.min(...live));
    // RSS also includes allocator pages which can remain mapped after GC.
    // Check live JS and typed arrays separately from that high-water mark.
    assert.ok(result.retainedSpreadMiB < 12, '重复行程后存活内存波动超过 12 MiB');
    assert.ok(retained(result.closed.settledMiB) < retained(result.baselineMiB)+12, '关闭后仍持有大量区块数据');
  }
  return result;
}

if (require.main === module) {
  Promise.resolve().then(() => run(options(process.argv.slice(2))))
    .then(result => console.log(JSON.stringify(result,null,2)))
    .catch(e => { console.error(e); process.exitCode = 1; });
}
