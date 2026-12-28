'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const zlib = require('node:zlib');
const {crc32} = require('../crc.cjs');

const cat = items => Buffer.concat(items);
const i32 = value => {const a = Buffer.alloc(4);a.writeInt32BE(value);return a;};
const i8 = v => Buffer.from([v & 255]);
const str = s => {
  // Write Java's modified UTF-8, including surrogate pairs.
  const data = [];
  for (let i = 0; i < s.length; ++i) {
    const code = s.charCodeAt(i);
    if (code > 0 && code < 128) data.push(code);
    else if (code < 0x800) data.push(0xc0 | (code >> 6), 0x80 | (code & 63));
    else data.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 63), 0x80 | (code & 63));
  }
  return Buffer.from([data.length >> 8, data.length & 255, ...data]);
};
const compound = obj => cat([...Object.entries(obj).map(([key, [type, bytes]]) => cat([i8(type), str(key), bytes])), i8(0)]);
const list = (type, values) => cat([i8(type), i32(values.length), ...values]);
const root = obj => cat([i8(10), str(''), compound(obj)]);
const int = x => [3, i32(x)];
const string = s => [8, str(s)];
const object = o => [10, compound(o)];

function metadata(name = '城🏙️ · 大地图', version = 3465) {
  const dims = {
    'minecraft:overworld':object({type:string('minecraft:overworld')}),
    'minecraft:the_nether':object({type:string('minecraft:the_nether')}),
    'atlas:floating/valley':object({type:object({min_y:int(-128), height:int(512)})})
  };
  return zlib.gzipSync(root({
    Data: object({
      LevelName:string(name), DataVersion:int(version), Version:object({Name:string('1.20.1')}),
      SpawnX:int(-1), SpawnY:int(72), SpawnZ:int(14),
      WorldGenSettings:object({dimensions:object(dims)}),
      Player:object({inventory:string('not read')})
    })
  }));
}

function packed(paletteLength, fn, cells=4096, minBits=4) {
  // Independent reference packing, using BigInt to avoid the reader's
  // optimized split-word arithmetic.
  const bits = Math.max(minBits, Math.ceil(Math.log2(paletteLength)));
  const n = Math.floor(64 / bits), count = Math.ceil(cells / n);
  const buffer = Buffer.alloc(count * 8);
  for (let word = 0, p = 0; word < count; ++word) {
    let value = 0n;
    for (let k = 0; k < n && p < cells; k++, p++) {
      value |= BigInt(fn(p)) << BigInt(k * bits);
    }
    buffer.writeBigUInt64BE(value, word * 8);
  }
  return cat([i32(count), buffer]);
}

function biomeSection(y, palette, fn) {
  const states = {palette:[9, list(8, palette.map(str))]};
  if (fn) states.data = [12, packed(palette.length, fn, 64, 1)];
  return compound({Y:[1, i8(y)], biomes:object(states)});
}

function section(y, palette, fn) {
  const table = palette.map(o => typeof o === 'string' ? compound({Name:string(o)}) :
    compound({Name:string(o.name), Properties:object(Object.fromEntries(Object.entries(o.props).map(([k, v]) => [k, string(v)])))}));
  const states = {palette:[9, list(10, table)]};
  if (fn) states.data = [12, packed(palette.length, fn)];
  return compound({Y:[1, i8(y)], block_states:object(states)});
}

function chunk(cx, cz, sections, options = {}) {
  const entityList = (options.entities || []).map(([x, y, z, id]) => compound({
    id:string(id), x:int(x), y:int(y), z:int(z),
    Items:[9, list(10, [compound({id:string('private')})])]
  }));
  return root({
    DataVersion:int(options.version || 3465), Status:string(options.status || 'minecraft:full'),
    xPos:int(cx), zPos:int(cz),
    sections:[9, list(10, sections)],
    block_entities:[9, list(10, entityList)],
    times:[11, cat([i32(3), i32(1), i32(2), i32(3)])]
  });
}

async function region(folder, rx, rz, chunks) {
  await fs.mkdir(folder, {recursive:true});
  const head = Buffer.alloc(8192), parts = [head];
  let sector = 2;
  for (const {cx, cz, raw, codec = 2, external = false, timestamp = 13005} of chunks) {
    const compressed = codec === 2 ? zlib.deflateSync(raw) : codec === 1 ? zlib.gzipSync(raw) : raw;
    const slot = (cz & 31) * 32 + (cx & 31);
    const sectors = external ? 1 : Math.ceil((5 + compressed.length) / 4096);
    const bytes = Buffer.alloc(4096 * sectors);
    head.writeUIntBE(sector,slot * 4,3);
    head[slot * 4 + 3] = sectors;
    head.writeUInt32BE(timestamp,4096 + slot * 4);
    bytes.writeUInt32BE(external ? 1 : 1 + compressed.length);
    bytes[4] = codec | (external ? 128 : 0);
    if (external) await fs.writeFile(path.join(folder, 'c.' + cx + '.' + cz + '.mcc'), compressed);
    else compressed.copy(bytes,5);
    sector += sectors;
    parts.push(bytes);
  }
  const file = path.join(folder, 'r.' + rx + '.' + rz + '.mca');
  await fs.writeFile(file, cat(parts));
  return file;
}

async function temporary() {
  const dir = await fs.realpath(__dirname);
  const tmp = await fs.mkdtemp(path.join(dir,'.anvil-fixture-'));
  return {
    dir:tmp,
    async cleanup() {
      const verified = await fs.realpath(tmp);
      if (path.dirname(verified) !== dir || !/^\.anvil-fixture-[a-z0-9]{6}$/i.test(path.basename(verified))) {
        throw new Error('Test directory safety check failed');
      }
      await fs.rm(verified,{recursive:true,force:false,maxRetries:3});
    }
  };
}

async function world(t) {
  const tmp = await temporary();
  t.after(() => tmp.cleanup());
  await fs.writeFile(path.join(tmp.dir,'level.dat'),metadata());
  return tmp.dir;
}

// The 9×9 view around spawn (-1,14) crosses both region boundaries.
async function superflat() {
  const temp = await temporary();
  try {
    await fs.writeFile(path.join(temp.dir,'level.dat'),metadata('Synthetic superflat'));
    const ground = section(-4,[
      'minecraft:air','minecraft:bedrock','minecraft:dirt',
      {name:'minecraft:grass_block',props:{snowy:'false'}}
    ],i => [1,2,2,3][i >> 8] ?? 0);
    for (const rx of [-1,0]) for (const rz of [-1,0]) {
      const chunks = [];
      for (let cx=-5;cx<=3;cx++) for (let cz=-4;cz<=4;cz++) {
        if ((cx >> 5)===rx && (cz >> 5)===rz) chunks.push({cx,cz,raw:chunk(cx,cz,[ground])});
      }
      await region(path.join(temp.dir,'region'),rx,rz,chunks);
    }
    return temp;
  } catch (error) {
    await temp.cleanup();
    throw error;
  }
}

function archive(entries, comment = '') {
  const files = [], index = [];
  let offset = 0;
  for (const [name, raw, method = 8, corrupt = false] of entries) {
    const pathname = Buffer.from(name);
    const data = Buffer.isBuffer(raw) ? raw : Buffer.from(typeof raw === 'string' ? raw : JSON.stringify(raw));
    const compressed = method === 8 ? zlib.deflateRawSync(data) : data;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(33, 12); // 1980-01-01, the first valid DOS date
    local.writeUInt32LE(corrupt ? 0 : crc32(data), 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(pathname.length, 26);
    files.push(local, pathname, compressed);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50);
    local.copy(entry, 6, 4, 30);
    entry.writeUInt32LE(offset, 42);
    index.push(entry, pathname);
    offset += local.length + pathname.length + compressed.length;
  }
  const body = cat(index);
  const trailer = Buffer.alloc(22);
  trailer.writeUInt32LE(0x06054b50);
  trailer.writeUInt16LE(entries.length, 8);
  trailer.writeUInt16LE(entries.length, 10);
  trailer.writeUInt32LE(body.length, 12);
  trailer.writeUInt32LE(offset, 16);
  trailer.writeUInt16LE(Buffer.byteLength(comment), 20);
  return cat([...files, body, trailer, Buffer.from(comment)]);
}

module.exports = {temporary, world, superflat, metadata, region, chunk, section, biomeSection, archive};
