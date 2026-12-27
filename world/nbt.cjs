'use strict';

const { fail } = require('./read.cjs');

// A selector is either a list of compound keys to keep or TRUE for a scalar.
// Arrays of longs are returned as big-endian Buffer views and never converted
// into one JS number or BigInt per word. Unrequested large NBT fields (lighting,
// structures, command text, inventories, entities) are skipped in-place.
const ANY = Symbol('any-key');
const LONG_ARRAY = Symbol('long-array');
const palette = { Name: true, Properties: {[ANY]: true} };
const sections = {Y: true, block_states: {palette, data: LONG_ARRAY},
  biomes: {palette: true, data: LONG_ARRAY}};
const chunkSelector = {
  DataVersion: true, Status: true, xPos: true, zPos: true, sections,
  block_entities: {id: true, x: true, y: true, z: true}
};
const levelSelector = {
  Data: {
    LevelName: true, DataVersion: true, Version: {Name: true, Id: true},
    SpawnX: true, SpawnY: true, SpawnZ: true,
    WorldGenSettings: { dimensions: { [ANY]: {
      type: {min_y: true, height: true},
      generator: {settings: {noise: {min_y: true, height: true}}}
    }}}
  }
};
const fixed = [0, 1, 2, 4, 8, 4, 8];
const MAX_DEPTH = 128;
const MAX_ITEMS = 800_000;

// Java's DataOutput encodes NUL as C0 80 and supplementary characters as
// two UTF-8 encoded surrogates. Almost all NBT keys and IDs are plain ASCII.
function modifiedUTF8(b, pos, length) {
  const end = pos + length;
  let start = pos, out = '';
  for (let i = pos; i < end; ++i) {
    if (b[i] < 192) continue;
    if (b[i] === 0xc0 && i + 1 < end && b[i + 1] === 0x80) {
      out += b.toString('utf8', start, i) + '\0';
      start = i + 2;
      i++;
    } else if (b[i] === 0xed && i + 2 < end && (b[i + 1] & 0xe0) === 0xa0 && (b[i + 2] & 0xc0) === 0x80) {
      out += b.toString('utf8', start, i) +
        String.fromCharCode(0xd000 | ((b[i + 1] & 63) << 6) | (b[i + 2] & 63));
      start = i + 3;
      i += 2;
    }
  }
  return out + b.toString('utf8', start, end);
}

function readNBT(buffer, selector) {
  let cursor = 0, left = MAX_ITEMS;
  let previousPalette;
  const end = buffer.length;
  function take(n) {
    const at = cursor;
    if (n < 0 || at + n > end) fail('NBT_BOUNDS', 'NBT 字段越界或文件已截断。');
    cursor = at + n;
    return at;
  }
  function byte() {
    if (cursor >= end) fail('NBT_BOUNDS', 'NBT 数据意外结束。');
    return buffer[cursor++];
  }
  function str(read) {
    const n = buffer.readUInt16BE(take(2));
    const offset = take(n);
    if (read) return modifiedUTF8(buffer, offset, n);
  }
  function count() {
    const value = buffer.readInt32BE(take(4));
    if (value < 0) fail('NBT_LENGTH', 'NBT 长度为负数。');
    return value;
  }
  function tag(type, keep, depth) {
    if (--left < 0 || depth > MAX_DEPTH) fail('NBT_LIMIT', 'NBT 嵌套层级或标签数量过多。');
    if (keep === LONG_ARRAY && type !== 12) fail('NBT_TYPE', '区段索引必须采用 NBT 长整数数组。');
    if (type >= 1 && type <= 6) {
      const at = take(fixed[type]);
      if (!keep) return;
      switch (type) {
        case 1: return buffer.readInt8(at);
        case 2: return buffer.readInt16BE(at);
        case 3: return buffer.readInt32BE(at);
        case 4: return buffer.readBigInt64BE(at);
        case 5: return buffer.readFloatBE(at);
        case 6: return buffer.readDoubleBE(at);
      }
    }
    if (type === 8) return str(keep);
    if (type === 7 || type === 11 || type === 12) {
      const n = count() * (type === 12 ? 8 : type === 11 ? 4 : 1);
      const at = take(n);
      if (keep) return buffer.subarray(at, at + n);
      return;
    }
    if (type === 9) {
      const listStart = cursor;
      // Adjacent vertical sections frequently repeat the same air, stone,
      // wall or foliage palette. Equal encoded bytes mean equal list length
      // and contents. Reuse the already validated result for this chunk only.
      if (keep === palette && previousPalette && previousPalette.bytes.length <= end - cursor &&
          buffer.compare(previousPalette.bytes, 0, previousPalette.bytes.length, cursor, cursor + previousPalette.bytes.length) === 0) {
        cursor += previousPalette.bytes.length;
        return previousPalette.data;
      }
      const item = byte(), n = count();
      if (item > 12 || (!item && n)) fail('NBT_TYPE', 'NBT 列表元素类型无效。');
      if (!keep && fixed[item]) {
        take(fixed[item] * n);
        return;
      }
      if (n > left || n > end - cursor) fail('NBT_LIMIT', 'NBT 列表长度超出限制。');
      const arr = keep ? [] : undefined;
      for (let i = 0; i < n; ++i) {
        const v = tag(item, keep, depth + 1);
        if (keep) arr.push(v);
      }
      if (keep === palette) previousPalette = {bytes:buffer.subarray(listStart,cursor), data:arr};
      return arr;
    }
    if (type === 10) {
      const table = keep && typeof keep === 'object' ? keep : null;
      const obj = table ? Object.create(null) : undefined;
      for (let child = byte(); child; child = byte()) {
        const key = str(table);
        let sub;
        if (table) sub = Object.hasOwn(table, key) ? table[key] : table[ANY];
        const v = tag(child, sub, depth + 1);
        if (sub) obj[key] = v;
      }
      return obj;
    }
    fail('NBT_TYPE', '未知 NBT 标签 ' + type + '。');
  }
  if (byte() !== 10) fail('NBT_ROOT', '存档的 NBT 根标签无效。');
  str(false);
  return tag(10, selector, 0);
}

module.exports = {
  parseChunk: buffer => readNBT(buffer, chunkSelector),
  parseLevel: buffer => readNBT(buffer, levelSelector).Data,
  modifiedUTF8
};
