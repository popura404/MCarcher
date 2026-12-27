'use strict';

const {parseChunk} = require('./nbt.cjs');
const {colorForBlock} = require('./colors.cjs');
const {fail} = require('./read.cjs');
const {validValue} = require('./state-properties.cjs');

const AIR = 'minecraft:air';
const EMPTY = new Set([AIR, 'minecraft:cave_air', 'minecraft:void_air']);
const ID = /^[a-z0-9_.-]+:[a-z0-9_./-]+$/;
const PROPERTY = /^[a-z0-9_.-]+$/;

function stateName(entry) {
  const id = entry?.Name;
  if (typeof id !== 'string' || !ID.test(id)) fail('BLOCK_ID', '无法识别方块注册名。');
  const props = entry.Properties;
  if (props === undefined) return id;
  if (props === null || Object.getPrototypeOf(props) !== null) fail('BLOCK_STATE', '方块属性格式无效。');
  const keys = Object.keys(props).sort();
  if (!keys.length) return id;
  const list = [];
  for (const key of keys) {
    const v = props[key];
    if (!PROPERTY.test(key) || !validValue(v)) {
      fail('BLOCK_STATE', '方块属性无效：' + id);
    }
    list.push(key + '=' + v);
  }
  return id + '[' + list.join(',') + ']';
}

// MC 1.18+ stores each palette index entirely inside ONE 64-bit word. The
// words are big-endian on disk. Their first logical value occupies low bits.
// Use 32-bit halves to keep the inner loop free of BigInt allocations.
function packedWidth(packed, paletteSize) {
  const bits = Math.max(4, Math.ceil(Math.log2(paletteSize)));
  const perWord = Math.floor(64 / bits);
  if (!Buffer.isBuffer(packed) || packed.length !== 8 * Math.ceil(4096 / perWord)) {
    fail('BLOCK_COUNT', '区段的方块索引长度与状态表不匹配。');
  }
  return bits;
}
function unpackBlocks(packed, local, dst) {
  const bits = packedWidth(packed, local.length);
  const perWord = Math.floor(64 / bits);
  const mask = (1 << bits) - 1;
  let i = 0;
  for (let pos = 0; pos < packed.length; pos += 8) {
    let hi = packed.readUInt32BE(pos);
    let lo = packed.readUInt32BE(pos + 4);
    const end = Math.min(i + perWord, 4096);
    for (; i < end; ++i) {
      const code = lo & mask;
      if (code >= local.length) fail('BLOCK_INDEX', '区段引用了不存在的方块状态。');
      dst[i] = local[code];
      lo = (lo >>> bits) | (hi << (32 - bits));
      hi >>>= bits;
    }
  }
}

// Biome sections use one to six bits per entry, with no cross-word entries.
// A single-value palette normally has no data array. Treat absent palettes
// as unknown, never as a default area that is safe for construction.
function decodeBiomes(y, data) {
  const palette = data?.palette, packed = data?.data;
  if (!Array.isArray(palette) || !palette.length || palette.length > 64 ||
      palette.some(id => typeof id !== 'string' || !ID.test(id) || id.length > 2048)) {
    fail('BIOME_PALETTE', '区段缺少有效的群系调色板。');
  }
  const cells = new Uint8Array(64);
  if (palette.length > 1 || packed?.length) {
    const bits = Math.max(1, Math.ceil(Math.log2(palette.length)));
    const per = Math.floor(64 / bits), mask = (1 << bits) - 1;
    if (!Buffer.isBuffer(packed) || packed.length !== 8 * Math.ceil(64 / per)) {
      fail('BIOME_COUNT', '区段群系索引长度与调色板不符。');
    }
    for (let i = 0, p = 0; p < packed.length; p += 8) {
      let hi = packed.readUInt32BE(p), lo = packed.readUInt32BE(p + 4);
      const end = Math.min(64, i + per);
      for (; i < end; ++i) {
        const index = lo & mask;
        if (index >= palette.length) fail('BIOME_INDEX', '区段引用了不存在的群系索引。');
        cells[i] = index;
        lo = (lo >>> bits) | (hi << (32 - bits));
        hi >>>= bits;
      }
    }
  }
  return {y, palette, cells};
}

function decodeChunk(buffer, cx, cz, timestamp, minY, detail = false, compact = false) {
  const nbt = parseChunk(buffer);
  const dataVersion = nbt.DataVersion;
  if (!Number.isInteger(dataVersion) || dataVersion < 2860) {
    fail('LEGACY_CHUNK', '区块格式早于 1.18 或缺少版本。请先在游戏副本中转换。');
  }
  if (nbt.xPos !== cx || nbt.zPos !== cz) fail('COORD_MISMATCH', '区块坐标与区域索引不一致。');
  if (typeof nbt.Status !== 'string' || !nbt.Status) fail('CHUNK_STATUS', '区块缺少生成状态。');
  const status = nbt.Status.includes(':') ? nbt.Status : 'minecraft:' + nbt.Status;
  const partial = status !== 'minecraft:full';
  if ((!partial || nbt.sections !== undefined) && !Array.isArray(nbt.sections)) {
    fail('SECTIONS', '区块缺少区段数据。');
  }
  const heights = new Int16Array(256);
  heights.fill(minY - 1);
  const top = new Uint16Array(256);
  const colors = new Uint32Array(256);
  const palette = [AIR], colorLut = [0], airLut = [true];
  const index = new Map([[AIR, 0]]);
  const blockEntities = [];
  if (nbt.block_entities !== undefined) {
    if (!Array.isArray(nbt.block_entities)) fail('BLOCK_ENTITIES', '方块实体列表无效。');
    for (const entity of nbt.block_entities) {
      if (!entity || typeof entity.id !== 'string' || !Number.isInteger(entity.x) ||
          !Number.isInteger(entity.y) || !Number.isInteger(entity.z)) {
        fail('BLOCK_ENTITIES', '方块实体缺少位置或类型。');
      }
      const {x, y, z, id} = entity;
      blockEntities.push({x, y, z, id});
    }
  }
  const chunk = {cx, cz, dataVersion, timestamp, status, partial, heights, top, colors, palette, blockEntities};
  if (detail) {
    chunk.sections = [];
    chunk.biomes = [];
  }

  const sorted = [];
  const ys = new Set();
  for (const sec of nbt.sections || []) {
    const y = sec?.Y;
    if (!Number.isInteger(y) || y < -128 || y > 127 || ys.has(y)) fail('SECTION_Y', '区段高度无效或重复。');
    ys.add(y);
    if (detail && sec.biomes !== undefined) chunk.biomes.push(decodeBiomes(y, sec.biomes));
    // Extra light-only sections exist above and below the buildable range.
    if (sec.block_states !== undefined) sorted.push(sec);
  }
  sorted.sort((s, t) => t.Y - s.Y);
  if (detail) chunk.biomes.sort((s, t) => s.y - t.y);
  let remaining = 256;
  let scratch, previousPalette, previousLocal;
  for (const sec of sorted) {
    const states = sec.block_states;
    if (!Array.isArray(states?.palette) || states.palette.length < 1 || states.palette.length > 4096) {
      fail('PALETTE', '区段缺少有效的方块状态表。');
    }
    // A top-only preview does not need to unpack 4,096 values per buried
    // section. Check the encoded size even when occluded. Detail/patch reads
    // always unpack and validate every index before they can be used.
    if (!detail && !remaining) {
      if (states.palette.length !== 1) packedWidth(states.data, states.palette.length);
      continue;
    }
    const repeat = states.palette === previousPalette;
    const local = repeat ? previousLocal : new Uint16Array(states.palette.length);
    if (!repeat) for (let i = 0; i < states.palette.length; ++i) {
      const value = stateName(states.palette[i]);
      let id = index.get(value);
      if (id === undefined) {
        id = palette.length;
        if (id > 65535) fail('PALETTE_LIMIT', '单区块方块状态种类超过预览上限。');
        index.set(value, id);
        palette.push(value);
        colorLut.push(colorForBlock(value));
        airLut.push(EMPTY.has(value));
      }
      local[i] = id;
    }
    previousPalette = states.palette;
    previousLocal = local;
    if (local.length === 1 && local[0] === 0) continue;
    const y0 = sec.Y * 16;
    if (local.length === 1) {
      const id = local[0];
      if (detail) chunk.sections.push(compact ? {y:sec.Y, fill:id} : {y:sec.Y, blocks:new Uint16Array(4096).fill(id)});
      if (!airLut[id] && remaining) {
        for (let p = 0; p < 256; p++) {
          if (top[p] !== 0) continue;
          top[p] = id;
          heights[p] = y0 + 15;
          remaining--;
        }
      }
      continue;
    }
    const blocks = detail ? new Uint16Array(4096) : (scratch ||= new Uint16Array(4096));
    unpackBlocks(states.data, local, blocks);
    if (detail) chunk.sections.push({y:sec.Y, blocks});
    if (remaining) {
      for (let p = 0; p < 256; p++) {
        if (top[p] !== 0) continue;
        for (let idx = 3840 + p; idx >= 0; idx -= 256) {
          const id = blocks[idx];
          if (airLut[id]) continue;
          top[p] = id;
          heights[p] = y0 + (idx >> 8);
          remaining--;
          break;
        }
      }
    }
  }
  for (let p = 0; p < 256; ++p) colors[p] = colorLut[top[p]];
  if (detail) chunk.sections.reverse();
  return chunk;
}

function blockAt(chunk, x, y, z) {
  if (!chunk?.sections) fail('NO_DETAIL', '请先读取带细节的区块。');
  if (!Number.isSafeInteger(x) || !Number.isSafeInteger(z) || !Number.isSafeInteger(y) ||
      Math.floor(x / 16) !== chunk.cx || Math.floor(z / 16) !== chunk.cz) {
    fail('COORD_MISMATCH', '方块坐标不在当前区块内。');
  }
  const sy = Math.floor(y / 16);
  const sec = chunk.sections.find(s => s.y === sy);
  if (!sec) return AIR;
  return chunk.palette[sec.blocks[((y & 15) << 8) + ((z & 15) << 4) + (x & 15)]];
}

function biomeAt(chunk, x, y, z) {
  if (!Number.isSafeInteger(x) || !Number.isSafeInteger(z) || !Number.isSafeInteger(y) ||
      Math.floor(x / 16) !== chunk.cx || Math.floor(z / 16) !== chunk.cz) {
    fail('COORD_MISMATCH', '群系坐标不在当前区块内。');
  }
  if (chunk.partial) return;
  const sy = Math.floor(y / 16), sec = chunk.biomes?.find(s => s.y === sy);
  if (sec) return sec.palette[sec.cells[((y & 15) >> 2) * 16 + ((z & 15) >> 2) * 4 + ((x & 15) >> 2)]];
}

function copyChunk(chunk, detail) {
  const {sections, biomes, ...rest} = chunk;
  // Return independent buffers so callers can transfer them to renderer
  // processes or workers without accidentally detaching cache entries.
  const out = {
    ...rest, palette:chunk.palette.slice(), heights:chunk.heights.slice(),
    colors:chunk.colors.slice(), top:chunk.top.slice(),
    blockEntities:chunk.blockEntities.map(e => ({...e}))
  };
  if (detail && sections) {
    if (biomes) {
      const data = new Uint8Array(biomes.length * 64);
      out.biomes = biomes.map((s, i) => {
        const cells = data.subarray(i * 64, (i + 1) * 64);
        cells.set(s.cells);
        return {y:s.y, palette:s.palette.slice(), cells};
      });
    }
    // One caller-owned slab per chunk, never shared with another request.
    // The cache keeps single-state sections as one palette index. Expand
    // only on demand, so a flat stone section does not occupy another 8 KiB.
    const data = new Uint16Array(sections.length * 4096);
    out.sections = sections.map((s, i) => {
      const blocks = data.subarray(i * 4096, (i + 1) * 4096);
      if (s.blocks) blocks.set(s.blocks); else blocks.fill(s.fill);
      return {y:s.y, blocks};
    });
  }
  return out;
}

module.exports = {decodeChunk, copyChunk, blockAt, biomeAt};
