'use strict';

const path = require('node:path');
const {openRead, readAt, readLimited, unpack, fail, WorldReadError} = require('./read.cjs');

const SECTOR = 4096;
const CHUNK_LIMIT = 32 * 1024 * 1024;

function maskFromHeader(header, size) {
  const mask = new Uint8Array(1024);
  const ranges = [];
  const sectors = Math.floor(size / SECTOR);
  for (let i = 0; i < 1024; ++i) {
    const start = header.readUIntBE(i * 4, 3), count = header[i * 4 + 3];
    if (!start && !count) continue;
    if (start < 2 || count === 0 || start + count > sectors) {
      mask[i] = 2;
      continue;
    }
    mask[i] = 1;
    ranges.push([start, start + count, i]);
  }
  // Two positions referencing the same sector are both unsafe to load.
  ranges.sort((a, b) => a[0] - b[0]);
  let end = 0, previous = -1;
  for (const [start, stop, i] of ranges) {
    if (start < end) mask[i] = mask[previous] = 2;
    if (stop > end) {
      end = stop;
      previous = i;
    }
  }
  return mask;
}

async function openRegion(file) {
  const {handle, stat} = await openRead(file);
  try {
    if (stat.size < 8192) fail('BAD_HEADER', '区域文件缺少完整索引。');
    const header = await readAt(handle, 0, 8192);
    const mask = maskFromHeader(header, stat.size);
    return {
      mask,
      close: () => handle.close(),
      async read(cx, cz) {
        const slot = (cz & 31) * 32 + (cx & 31);
        if (!mask[slot]) return null;
        if (mask[slot] !== 1) fail('BAD_SECTOR', '区域索引无效或扇区重叠。');
        const start = header.readUIntBE(slot * 4, 3);
        const data = await readAt(handle, start * SECTOR, header[slot * 4 + 3] * SECTOR);
        const length = data.readUInt32BE(0);
        if (length < 1 || length > data.length - 4) fail('BAD_LENGTH', '区块长度与索引不匹配。');
        const codec = data[4] & 0x7f;
        if (codec !== 1 && codec !== 2 && codec !== 3) fail('CODEC', '暂不支持区域压缩格式 ' + codec + '。');
        let body;
        if (data[4] & 0x80) {
          if (length !== 1) fail('BAD_EXTERNAL', '外部区块引用格式无效。');
          const fileName = path.join(path.dirname(file), 'c.' + cx + '.' + cz + '.mcc');
          try {
            body = await readLimited(fileName, 16 * 1024 * 1024);
          } catch (error) {
            if (error?.code === 'ENOENT') fail('MISSING_EXTERNAL', '缺少外部区块数据文件。', error);
            throw error;
          }
        } else {
          body = data.subarray(5, 4 + length);
        }
        const timestamp = header.readUInt32BE(SECTOR + slot * 4);
        const bytes = await unpack(codec, body, CHUNK_LIMIT);
        return {bytes, timestamp};
      }
    };
  } catch (error) {
    await handle.close();
    throw error;
  }
}

// In-flight readers pin an entry. Eviction can never close their file handles,
// even if many distant overview or prefetch requests overlap.
class RegionPool {
  constructor(limit, stats) {
    this.limit = limit;
    this.stats = stats;
    this.entries = new Map();
  }
  async withRegion(file, use) {
    let entry = this.entries.get(file);
    if (!entry) {
      ++this.stats.regionReads;
      entry = {pending:openRegion(file), refs:0};
    } else {
      this.entries.delete(file);
    }
    this.entries.set(file, entry);
    ++entry.refs;
    try {
      let region;
      try {
        region = await entry.pending;
      } catch (error) {
        if (this.entries.get(file) === entry) this.entries.delete(file);
        throw error;
      }
      return await use(region);
    } finally {
      --entry.refs;
      if (this.entries.size > this.limit) {
        const closing = [];
        for (const [key, idle] of this.entries) {
          if (idle.refs) continue;
          this.entries.delete(key);
          closing.push(idle.pending.then(value => value.close()));
          if (this.entries.size <= this.limit) break;
        }
        await Promise.all(closing);
      }
    }
  }
  async clear() {
    const entries = Array.from(this.entries.values());
    this.entries.clear();
    await Promise.all(entries.map(async e => (await e.pending).close()));
  }
}

class ReadPool {
  constructor(limit) {
    this.limit = limit;
    this.active = 0;
    this.queue = [];
    this.waiters = [];
    this.closed = false;
  }
  run(work) {
    if (this.closed) return Promise.reject(new WorldReadError('CLOSED', '存档已关闭。'));
    return new Promise((resolve, reject) => {
      const start = () => {
        ++this.active;
        Promise.resolve().then(work).then(resolve, reject).finally(() => {
          --this.active;
          if (this.queue.length) this.queue.shift().start();
          else if (!this.active) this.waiters.splice(0).forEach(fn => fn());
        });
      };
      if (this.active < this.limit) start();
      else this.queue.push({start, reject});
    });
  }
  idle() {
    return this.active ? new Promise(resolve => this.waiters.push(resolve)) : Promise.resolve();
  }
  stop() {
    this.closed = true;
    const reason = new WorldReadError('CLOSED', '存档已关闭。');
    this.queue.splice(0).forEach(item => item.reject(reason));
    return this.idle();
  }
}

module.exports = {RegionPool, ReadPool, maskFromHeader};
