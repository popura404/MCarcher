'use strict';

// Anvil stores terrain, entities and POI in separate files with the same
// sector layout. Never decode or re-encode retained chunks or their mod NBT.
const fs = require('node:fs/promises');
const path = require('node:path');
const {createHash} = require('node:crypto');
const {openRead, readAt, fail, identity} = require('./read.cjs');
const {maskFromHeader} = require('./region.cjs');
const SECTOR = 4096, HEADER = 2 * SECTOR;

function selection(rx, rz, slots) {
  if (![rx,rz].every(n => Number.isSafeInteger(n) && n >= -(2**22) && n < 2**22) ||
      !(slots instanceof Set) || slots.size > 1024) fail('COORD','区域坐标或区块选择无效。');
  const chosen = new Set();
  for (const i of slots) {
    if (!Number.isInteger(i) || i < 0 || i >= 1024) fail('COORD','区块索引超出区域。');
    chosen.add(i);
  }
  return chosen;
}

async function checkFile(file, version) {
  const stat = await fs.lstat(file,{bigint:true});
  if (!stat.isFile() || identity(stat) !== version) fail('FILE_CHANGED','区域数据已变更，请重新检查选区。');
}

function reportFor(size) {
  return {present:[],invalid:[],beforeBytes:size,afterBytes:size,external:[],stamp:''};
}

// Only five bytes per live slot identify an external payload. Bound
// outstanding seeks, and never allocate a buffer the size of an MCA file.
async function record(handle, entry, folder, rx, rz) {
  const b = await readAt(handle, entry.start * SECTOR, 5);
  const length = b.readUInt32BE(0), codec = b[4] & 127;
  if (codec < 1 || codec > 3) return '不支持的区块压缩格式。';
  if (!(b[4] & 128)) {
    if (length < 2 || length > entry.count * SECTOR - 4) return '区块长度与索引不匹配。';
    return;
  }
  if (length !== 1) return '外部区块引用格式无效。';
  const cx = rx * 32 + (entry.slot & 31), cz = rz * 32 + (entry.slot >> 5);
  const name = 'c.' + cx + '.' + cz + '.mcc';
  const stat = await fs.lstat(path.join(folder,name),{bigint:true}).catch(e => {
    if (e.code !== 'ENOENT') throw e;
  });
  if (!stat?.isFile() || !stat.size) return '外部区块文件损坏或缺失。';
  entry.external = name;
  entry.version = identity(stat);
}

async function plan(file, handle, rx, rz, slots, signal) {
  const folder = path.dirname(file);
  const stat = await handle.stat({bigint:true}), version = identity(stat);
  const size = Number(stat.size);
  const report = reportFor(size), kept = [], sidecars = [];
  const header = await readAt(handle,0,Math.min(size,HEADER));
  const hash = createHash('sha256').update(JSON.stringify([version,rx,rz,[...slots].sort((a,b)=>a-b)])).update(header);
  if (size < HEADER) {
    report.blocked = '区域文件缺少完整索引。';
    report.invalid = [...slots].sort((a,b)=>a-b);
  } else {
    const mask = maskFromHeader(header,size), entries = [];
    for (let slot=0; slot<1024; slot++) {
      if (mask[slot] === 2) {
        report.blocked = '区域索引无效或扇区重叠。';
      } else if (mask[slot] === 1) {
        entries.push({slot,start:header.readUIntBE(slot*4,3),count:header[slot*4+3]});
      }
    }
    entries.sort((a,b)=>a.start-b.start);
    const external = new Map();
    let sectors = 2;
    for (let i=0; i<entries.length; i+=16) {
      signal?.throwIfAborted();
      const group = entries.slice(i,i+16);
      const errors = await Promise.all(group.map(e=>record(handle,e,folder,rx,rz)));
      for (const [n,e] of group.entries()) {
        if (errors[n]) {
          mask[e.slot] = 2;
          report.blocked ??= errors[n];
          continue;
        }
        if (e.external) {
          hash.update(JSON.stringify([e.external,e.version]));
          sidecars.push(e);
          external.set(e.slot,e.external);
        }
        if (!slots.has(e.slot)) {
          kept.push(e);
          sectors += e.count;
        }
      }
    }
    for (let i=0; i<1024; i++) {
      if (!slots.has(i)) continue;
      if (mask[i] === 1) report.present.push(i);
      if (mask[i] === 2) report.invalid.push(i);
      if (external.has(i)) report.external.push(external.get(i));
    }
    if (!report.blocked) report.afterBytes = sectors * SECTOR;
  }
  report.stamp = hash.digest('hex');
  async function verify() {
    signal?.throwIfAborted();
    await checkFile(file,version);
    for (const e of sidecars) {
      signal?.throwIfAborted();
      await checkFile(path.join(folder,e.external),e.version);
    }
  }
  await verify();
  return {report,kept,header,verify};
}

async function inspectRegion(file, rx, rz, slots, signal) {
  signal?.throwIfAborted();
  const chosen = selection(rx,rz,slots);
  let source;
  try { source = await openRead(file); }
  catch (e) {
    if (e.code === 'ENOENT') return reportFor(0);
    throw e;
  }
  try { return (await plan(file,source.handle,rx,rz,chosen,signal)).report; }
  finally { await source.handle.close(); }
}

async function rewriteRegion(file, dest, rx, rz, slots, stamp, signal) {
  signal?.throwIfAborted();
  const chosen = selection(rx,rz,slots);
  const {handle} = await openRead(file);
  try {
    const {report,kept,header,verify} = await plan(file,handle,rx,rz,chosen,signal);
    if (report.blocked) fail('BAD_REGION',report.blocked);
    if (report.stamp !== stamp) fail('FILE_CHANGED','区域数据或选区已变更，请重新预览。');
    const next = Buffer.alloc(HEADER);
    let pos = 2;
    for (const {slot,count} of kept) {
      next.writeUIntBE(pos,slot*4,3);
      next[slot*4+3] = count;
      const time = SECTOR + slot*4;
      header.copy(next,time,time,time+4);
      pos += count;
    }
    signal?.throwIfAborted();
    const output = await fs.open(dest,'wx');
    let created;
    try {
      try {
        created = await output.stat({bigint:true});
        await output.writeFile(next);
        for (let i=0; i<kept.length;) {
          signal?.throwIfAborted();
          const {start} = kept[i];
          let end = start;
          while (i<kept.length && kept[i].start === end && end+kept[i].count-start <= 256) {
            end += kept[i++].count;
          }
          await output.writeFile(await readAt(handle,start*SECTOR,(end-start)*SECTOR));
        }
        await output.sync();
        await verify();
      } finally { await output.close(); }
    } catch (e) {
      const stat = await fs.lstat(dest,{bigint:true}).catch(()=>null);
      if (created && stat?.isFile() && stat.dev === created.dev && stat.ino === created.ino) {
        await fs.unlink(dest).catch(()=>{});
      }
      throw e;
    }
    return report;
  } finally { await handle.close(); }
}

module.exports = {inspectRegion,rewriteRegion};
