'use strict';

// Only read the central directory and selected, bounded resources.
// Never unpack files to disk or run Java code.
const {readAt, unpack, fail} = require('./read.cjs');
const {crc32} = require('./crc.cjs');
const MAX_DIRECTORY = 64 * 1024 * 1024;
const MAX_ENTRIES = 200000;

function requireZip(ok) {
  if (!ok) fail('BAD_ZIP', 'JAR 文件目录损坏或格式不受支持。');
}
function readU64(buffer, at) {
  requireZip(at + 8 <= buffer.length);
  const x = buffer.readBigUInt64LE(at);
  requireZip(x <= BigInt(Number.MAX_SAFE_INTEGER));
  return Number(x);
}

// An optional callback can select other safe resources by ZIP name. Its
// second argument is the default match for blockstates/lang, or null.
async function centralDir(handle, fileSize, select) {
  requireZip(fileSize >= 22);
  const tail = await readAt(handle, Math.max(fileSize - 65557, 0), Math.min(fileSize, 65557));
  let end = tail.length - 22;
  while (end >= 0) {
    if (tail.readUInt32LE(end) === 0x06054b50 && end + 22 + tail.readUInt16LE(end + 20) === tail.length) break;
    end--;
  }
  requireZip(end >= 0);
  const endPos = fileSize - tail.length + end;
  requireZip(tail.readUInt32LE(end + 4) === 0);
  let items = tail.readUInt16LE(end + 10);
  let size = tail.readUInt32LE(end + 12);
  let at = tail.readUInt32LE(end + 16);
  if (items === 65535 || size === 0xffffffff || at === 0xffffffff) {
    requireZip(endPos >= 20);
    const locator = await readAt(handle, endPos - 20, 20);
    requireZip(locator.readUInt32LE(0) === 0x07064b50 &&
      locator.readUInt32LE(4) === 0 && locator.readUInt32LE(16) === 1);
    const off = readU64(locator, 8);
    requireZip(off + 56 <= endPos - 20);
    const ext = await readAt(handle, off, 56);
    requireZip(ext.readUInt32LE(0) === 0x06064b50 && readU64(ext, 16) === 0);
    items = readU64(ext, 32);
    size = readU64(ext, 40);
    at = readU64(ext, 48);
  }
  requireZip(size <= MAX_DIRECTORY && items <= MAX_ENTRIES && at + size <= endPos && size >= 46 * items);
  const dir = await readAt(handle, at, size);
  const selected = [];
  let p = 0;
  for (let j = 0; j < items; ++j) {
    requireZip(p + 46 <= size && dir.readUInt32LE(p) === 0x02014b50);
    const nameSize = dir.readUInt16LE(p + 28), extraSize = dir.readUInt16LE(p + 30);
    const extra = p + 46 + nameSize;
    const next = extra + extraSize + dir.readUInt16LE(p + 32);
    requireZip(next <= size);
    if (nameSize <= 1024 && (select || dir[p + 46] === 97)) {
      const name = dir.toString('utf8', p + 46, extra);
      const match = /^assets\/([a-z0-9_.-]+)\/(?:blockstates\/([a-z0-9_./-]+)|lang\/(zh_cn|en_us))\.json$/.exec(name);
      if ((match || (select && /^[a-zA-Z0-9_./-]+$/.test(name))) &&
          !name.split('/').some(x => !x || x === '.' || x === '..') &&
          (!select || select(name, match))) {
        let len = dir.readUInt32LE(p + 24);
        let compressed = dir.readUInt32LE(p + 20);
        let offset = dir.readUInt32LE(p + 42);
        if ([len, compressed, offset].includes(0xffffffff)) {
          let a = extra;
          for (; a + 4 <= extra + extraSize; a += 4 + dir.readUInt16LE(a + 2)) {
            if (dir.readUInt16LE(a) === 1) break;
          }
          requireZip(a + 4 <= extra + extraSize);
          const bytes = dir.readUInt16LE(a + 2);
          requireZip(a + 4 + bytes <= extra + extraSize);
          const v = dir.subarray(a + 4, a + 4 + bytes);
          let i = 0;
          if (len === 0xffffffff) {len = readU64(v, i); i += 8;}
          if (compressed === 0xffffffff) {compressed = readU64(v, i); i += 8;}
          if (offset === 0xffffffff) offset = readU64(v, i);
        }
        requireZip(offset + 30 + compressed <= at);
        selected.push({
          name, offset, len, compressed, flags:dir.readUInt16LE(p + 8),
          method:dir.readUInt16LE(p + 10), hash:dir.readUInt32LE(p + 16),
          id:match?.[2] && match[1] + ':' + match[2], lang:match?.[3]
        });
      }
    }
    p = next;
  }
  return {selected, at};
}

async function readRaw(handle, entry, limit) {
  const {offset, compressed, method, flags, len, name} = entry;
  requireZip(!(flags & 1) && (method === 0 || method === 8));
  const header = await readAt(handle, offset, 30);
  requireZip(header.readUInt32LE(0) === 0x04034b50 && header.readUInt16LE(8) === method && !(header.readUInt16LE(6) & 1));
  const nameSize = header.readUInt16LE(26), extraSize = header.readUInt16LE(28);
  requireZip(nameSize === name.length && offset + 30 + nameSize + extraSize + compressed <= limit);
  const bytes = await readAt(handle, offset + 30, nameSize + extraSize + compressed);
  requireZip(bytes.toString('utf8', 0, nameSize) === name);
  const packed = bytes.subarray(nameSize + extraSize);
  const raw = method === 8 ? await unpack(8, packed, Math.max(1, len)) : packed;
  requireZip(raw.length === len && crc32(raw) === entry.hash);
  return raw;
}

async function readJson(handle, entry, limit) {
  const raw = await readRaw(handle, entry, limit);
  const data = JSON.parse(raw.toString('utf8').replace(/^\uFEFF/, ''));
  if (!data || typeof data !== 'object' || Array.isArray(data)) fail('JSON', '方块资源不是 JSON 对象。');
  return data;
}
module.exports = {centralDir, readJson, readRaw};
