'use strict';

const path = require('node:path');
const fs = require('node:fs/promises');
const {WorldReadError, fail, readLimited, unpack, identity} = require('./read.cjs');
const {parseLevel} = require('./nbt.cjs');
const {decodeChunk, copyChunk, blockAt, biomeAt} = require('./chunk.cjs');
const {colorForBlock} = require('./colors.cjs');
const {RegionPool, ReadPool} = require('./region.cjs');

const VANILLA = new Map([
  ['minecraft:overworld', []],
  ['minecraft:the_nether', ['DIM-1']],
  ['minecraft:the_end', ['DIM1']]
]);
const OVERWORLD = 'minecraft:overworld';
const PART = /^[a-z0-9_.-]+$/;
const HEADER_LIMIT = 16 * 1024 * 1024;
const MAX_CHUNK = 2 ** 27;

function limit(value, fallback, min, max) {
  return Number.isSafeInteger(value) ? Math.max(min, Math.min(max, value)) : fallback;
}
function validPart(part) {
  return PART.test(part) && part !== '.' && part !== '..' && !part.endsWith('.');
}

function checkedCoord(x, z) {
  if (!Number.isSafeInteger(x) || !Number.isSafeInteger(z) ||
      x < -MAX_CHUNK || x >= MAX_CHUNK || z < -MAX_CHUNK || z >= MAX_CHUNK) {
    fail('COORD', '请输入有效的整数区块坐标。');
  }
}

async function dirUnder(root, parts) {
  let current = root;
  for (const part of parts) {
    current = path.join(current, part);
    const st = await fs.lstat(current).catch(e => {
      if (e?.code === 'ENOENT') return null;
      throw e;
    });
    if (!st) return null;
    if (!st.isDirectory() || st.isSymbolicLink()) fail('BAD_PATH', '仅支持存档内的普通区域目录。');
  }
  return current;
}

async function dimensionPaths(root, data) {
  const result = new Map([[OVERWORLD, []]]);
  const declared = data.WorldGenSettings?.dimensions;
  for (const name of Object.keys(declared || {})) {
    if (VANILLA.has(name)) {
      result.set(name, VANILLA.get(name));
      continue;
    }
    const split = name.split(':');
    if (split.length !== 2) continue;
    const dirs = [split[0], ...split[1].split('/')];
    if (dirs.every(validPart) && dirs.length <= 32) result.set(name, ['dimensions', ...dirs]);
  }
  for (const [name, parts] of VANILLA) {
    if (result.has(name)) continue;
    if (await dirUnder(root, parts)) result.set(name, parts);
  }
  // Modded saves can contain dimensions no longer declared in level.dat.
  // Only inspect directory entries; never traverse the region trees here.
  const folder = await dirUnder(root, ['dimensions']);
  let remaining = 4096;
  async function visit(parent, parts) {
    if (--remaining < 0 || parts.length > 32) fail('DIMENSION_LIMIT', '自定义维度目录数量过多或嵌套过深。');
    const entries = await fs.readdir(parent, {withFileTypes:true});
    if (parts.length >= 2 && entries.some(t => t.name === 'region' && t.isDirectory())) {
      const name = parts[0] + ':' + parts.slice(1).join('/');
      if (!VANILLA.has(name)) result.set(name, ['dimensions', ...parts]);
    }
    for (const entry of entries) {
      if (!entry.isDirectory() || !validPart(entry.name)) continue;
      if (parts.length >= 2 && ['region','entities','poi','data'].includes(entry.name)) continue;
      await visit(path.join(parent, entry.name), parts.concat(entry.name));
    }
  }
  if (folder) await visit(folder, []);
  return result;
}

function worldHeight(name, cfg) {
  const override = cfg?.type;
  const configured = override && typeof override === 'object' ? override : cfg?.generator?.settings?.noise;
  if (configured && Number.isInteger(configured.min_y) && Number.isInteger(configured.height) &&
      configured.min_y >= -2048 && configured.min_y + configured.height <= 2048 &&
      configured.height > 0 && configured.height % 16 === 0 && configured.min_y % 16 === 0) {
    return {minY:configured.min_y, maxY:configured.min_y + configured.height - 1, assumedHeight:false};
  }
  const id = typeof override === 'string' ? override : name;
  if (id === 'minecraft:the_nether' || id === 'minecraft:the_end') {
    return {minY:0, maxY:255, assumedHeight:false};
  }
  return {minY:-64, maxY:319, assumedHeight:id !== OVERWORLD && id !== 'minecraft:overworld_caves'};
}

async function loadMetadata(root, dimension) {
  const owner = await fs.lstat(root,{bigint:true});
  let encoded, levelStamp;
  try {
    levelStamp = identity(await fs.lstat(path.join(root,'level.dat'),{bigint:true}));
    encoded = await readLimited(path.join(root, 'level.dat'), HEADER_LIMIT);
  } catch (error) {
    if (error.code === 'ENOENT') fail('NO_LEVEL', '请选择包含 level.dat 的 Java 版存档目录。');
    throw error;
  }
  const codec = encoded[0] === 0x1f && encoded[1] === 0x8b ? 1 : encoded[0] === 0x78 ? 2 : 3;
  const data = parseLevel(await unpack(codec, encoded, HEADER_LIMIT * 2));
  const dataVersion = data?.DataVersion ?? data?.Version?.Id;
  if (!Number.isInteger(dataVersion)) fail('NO_LEVEL', 'level.dat 缺少 Java 版世界信息。');
  if (dataVersion < 2860) fail('LEGACY', '这个存档早于 Java 版 1.18。请先用游戏升级一份副本。');
  const paths = await dimensionPaths(root, data);
  if (typeof dimension !== 'string' || !paths.has(dimension)) fail('DIMENSION', '世界中没有这个维度。');
  const folder = await dirUnder(root, [...paths.get(dimension), 'region']);
  const files = new Map();
  let minCx = Infinity, maxCx = -Infinity, minCz = Infinity, maxCz = -Infinity;
  if (folder) {
    const dir = await fs.opendir(folder, {bufferSize:512});
    for await (const entry of dir) {
      const m = /^r\.(-?\d+)\.(-?\d+)\.mca$/.exec(entry.name);
      if (!m || !entry.isFile()) continue;
      const rx = Number(m[1]), rz = Number(m[2]);
      if (String(rx) !== m[1] || String(rz) !== m[2] ||
          rx < -MAX_CHUNK / 32 || rx >= MAX_CHUNK / 32 || rz < -MAX_CHUNK / 32 || rz >= MAX_CHUNK / 32) continue;
      files.set(rx + ',' + rz, {rx, rz, file:path.join(folder, entry.name)});
      minCx = Math.min(minCx, rx * 32);
      minCz = Math.min(minCz, rz * 32);
      maxCx = Math.max(maxCx, rx * 32 + 31);
      maxCz = Math.max(maxCz, rz * 32 + 31);
    }
  }

  const height = worldHeight(dimension, data.WorldGenSettings?.dimensions?.[dimension]);
  const coord = (v, fallback = 0) => Number.isSafeInteger(v) ? v : fallback;
  const info = {
    name:typeof data.LevelName === 'string' && data.LevelName.trim() ? data.LevelName : path.basename(root),
    dimension, dimensions:[...paths.keys()],
    spawn:{x:coord(data.SpawnX), y:coord(data.SpawnY, 64), z:coord(data.SpawnZ)},
    ...height, regionCount:files.size, dataVersion,
    version:typeof data.Version?.Name === 'string' ? data.Version.Name : String(dataVersion),
    bounds:files.size ? {minCx,minCz,maxCx,maxCz} : null
  };
  return {files, info, owner, levelStamp, dimensionParts:paths.get(dimension)};
}

function weight(chunk) {
  // Limit residency by expanded cost even if most sections are uniform.
  let result = 3000 + (chunk.sections?.length || 0) * 8400;
  for (const s of chunk.palette) result += s.length * 2 + 48;
  for (const b of chunk.blockEntities) result += b.id.length * 2 + 96;
  for (const s of chunk.biomes || []) {
    result += 224;
    for (const id of s.palette) result += id.length * 2 + 48;
  }
  return result;
}

/** @type {import('./index.cjs').openWorld} */
async function openWorld(absPath, dimension = OVERWORLD, options = {}) {
  if (typeof absPath !== 'string' || !path.isAbsolute(absPath)) {
    fail('WORLD_PATH', '需要存档目录的绝对路径。');
  }
  const root = await fs.realpath(absPath);
  let meta = await loadMetadata(root, dimension);
  const stats = {hits:0, misses:0, decoded:0, regionReads:0, bytes:0};
  const budget = limit(options.cacheMiB, 96, 0, 1024) * 1024 * 1024;
  const concurrency = limit(options.concurrency, 6, 1, 32);
  const headers = new RegionPool(limit(options.regionLimit, 24, 1, 128), stats);
  const IO = new ReadPool(concurrency);
  const cache = new Map();
  const pending = new Map();
  let closing = null, maintenance = null;

  function assertOpen() {
    if (closing) fail('CLOSED', '存档已关闭。');
  }
  function remove(key) {
    const entry = cache.get(key);
    if (entry) stats.bytes -= entry.bytes;
    cache.delete(key);
  }
  function remember(key, chunk) {
    if (!budget || !chunk) return;
    const bytes = weight(chunk);
    if (bytes > budget) return;
    const previous = cache.get(key);
    if (previous?.chunk.sections && !chunk.sections) return;
    remove(key);
    while (cache.size && stats.bytes + bytes > budget) remove(cache.keys().next().value);
    cache.set(key, {bytes, chunk});
    stats.bytes += bytes;
  }

  function regions() {
    assertOpen();
    return Array.from(meta.files.values(), t => [t.rx, t.rz]);
  }

  async function regionMask(rx, rz) {
    while (maintenance) await maintenance;
    assertOpen();
    checkedCoord(rx, rz);
    const region = meta.files.get(rx + ',' + rz);
    if (!region) return new Uint8Array(1024);
    return IO.run(() => headers.withRegion(region.file, r => r.mask.slice()));
  }

  async function getChunk(cx, cz, detail = false) {
    while (maintenance) await maintenance;
    assertOpen();
    checkedCoord(cx, cz);
    const region = meta.files.get(Math.floor(cx / 32) + ',' + Math.floor(cz / 32));
    if (!region) return null;
    const key = cx + ',' + cz;
    const prev = cache.get(key);
    if (prev && (!detail || prev.chunk.sections)) {
      ++stats.hits;
      cache.delete(key);
      cache.set(key, prev);
      return copyChunk(prev.chunk, detail);
    }
    // Concurrent detail callers can upgrade a pending overview read before
    // the chunk is decoded. Only the caller-owned return buffers are copied.
    let job = pending.get(key);
    if (!job) {
      ++stats.misses;
      job = {detail:Boolean(detail), task:null};
      job.task = IO.run(async () => {
        try {
          const raw = await headers.withRegion(region.file, r => r.read(cx, cz));
          if (!raw) return null;
          const chunk = decodeChunk(raw.bytes, cx, cz, raw.timestamp, meta.info.minY, job.detail, true);
          ++stats.decoded;
          remember(key, chunk);
          return chunk;
        } catch (error) {
          const context = '区块 (' + cx + ', ' + cz + ')：';
          throw new WorldReadError(error.code || 'CHUNK', context + error.message, error);
        } finally {
          pending.delete(key);
        }
      });
      pending.set(key, job);
    } else if (detail) {
      job.detail = true;
    }
    const chunk = await job.task;
    return chunk ? copyChunk(chunk, detail) : null;
  }

  async function getChunks(coords, detail = false) {
    if (!Array.isArray(coords)) fail('COORD', '需要区块坐标列表。');
    const results = Array(coords.length);
    let next = 0;
    async function worker() {
      while (next < coords.length) {
        const i = next++;
        const [cx, cz] = coords[i];
        results[i] = await getChunk(cx, cz, detail);
      }
    }
    await Promise.all(Array.from({length:Math.min(coords.length, concurrency)}, worker));
    return results;
  }

  async function invalidate(touched) {
    assertOpen();
    const prior = maintenance;
    const refreshing = (async () => {
      if (prior) await prior;
      await IO.idle();
      assertOpen();
      const fresh = await loadMetadata(root, dimension);
      await headers.clear();
      if (!touched || fresh.info.dataVersion !== meta.info.dataVersion || fresh.info.minY !== meta.info.minY) {
        cache.clear();
        stats.bytes = 0;
      } else {
        for (const [x, z] of touched) remove(x + ',' + z);
      }
      meta = fresh;
    })();
    maintenance = refreshing;
    try {
      await refreshing;
    } finally {
      if (maintenance === refreshing) maintenance = null;
    }
  }

  // Block concurrent reads only while replacing live region files. Inspection
  // and copying use independent read handles, so navigation can continue.
  async function manageChunks(operation) {
    assertOpen();
    const {controlChunks} = require('./chunk-control.cjs');
    if (operation?.action !== 'delete' || operation.mode !== 'in_place') {
      if (maintenance) await maintenance;
      assertOpen();
      return controlChunks(root,meta,operation);
    }
    const prior = maintenance;
    const task = (async () => {
      if (prior) await prior;
      await IO.idle();
      assertOpen();
      await headers.clear();
      try {
        return await controlChunks(root,meta,operation);
      } finally {
        cache.clear();
        stats.bytes = 0;
        pending.clear();
      }
    })();
    const barrier = maintenance = task.then(() => {}, () => {});
    try { return await task; }
    finally { if (maintenance === barrier) maintenance = null; }
  }

  function close() {
    if (!closing) {
      closing = (async () => {
        await IO.stop();
        if (maintenance) await maintenance.catch(() => {});
        await headers.clear();
        pending.clear();
        cache.clear();
        meta.files.clear();
        stats.bytes = 0;
      })();
    }
    return closing;
  }

  return {
    get info() { return meta.info; },
    regions, regionMask, getChunk, getChunks, invalidate, manageChunks, close,
    stats() { return {...stats, cached:cache.size, regions:headers.entries.size}; }
  };
}

module.exports = {openWorld, colorForBlock, blockAt, biomeAt, WorldReadError};
