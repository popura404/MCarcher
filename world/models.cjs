'use strict';

// The repository keeps bounded ZIP indexes and private, validated resources.
// File handles never outlive a get(). Callers own the returned arrays.
const fs = require('node:fs/promises');
const path = require('node:path');
const {openRead, fail} = require('./read.cjs');
const {centralDir, readJson, readRaw} = require('./jar.cjs');
const {crc32} = require('./crc.cjs');
const {placeholder} = require('./mods.cjs');
const {variantDefaults} = require('./adapters.cjs');
const {propertyPair} = require('./state-properties.cjs');

const MiB = 1024 * 1024;
const MAX_FILES = 2048, MAX_KEYS = 12288, MAX_INDEX = 16 * MiB;
const MAX_RESOURCES = 32 * MiB;
const MAX_VANILLA_BYTES = 2 * MiB;
const MAX_PARTS = 64, MAX_ELEMENTS = 2048, MAX_TEXTURES = 48;
const directions = ['down', 'up', 'north', 'east', 'south', 'west'];
const guessedVariant = '方块属性不完整，按一个相容的变体预览。';
const record = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const vector = (v, n) => Array.isArray(v) && v.length === n &&
  v.every(c => Number.isFinite(c) && Math.abs(c) <= 4096);
const sameFile = (a,b) => a.size === b.size && a.dev === b.dev && a.ino === b.ino &&
  a.mtimeMs === b.mtimeMs && a.ctimeMs === b.ctimeMs;

class ModelError extends Error {}
function check(ok, message = '模型资源超出单次预览上限。') {
  if (!ok) throw new ModelError(message);
}
function messages() {
  const items = new Set();
  return {
    warn(text) { if (items.size < 8) items.add(text.slice(0,180)); },
    list() { return Array.from(items); }
  };
}

// References are ZIP keys, never filesystem paths or URLs. In Java model
// resources the implicit namespace of an unqualified reference is minecraft.
function location(value) {
  if (typeof value !== 'string' || value.length > 864) return;
  const m = /^(?:([a-z0-9_.-]{1,96}):)?([a-z0-9_./-]{1,767})$/.exec(value);
  if (!m || m[1] === '.' || m[1] === '..' || m[2].split('/').some(v => !v || v === '.' || v === '..')) return;
  return (m[1] || 'minecraft') + ':' + m[2];
}
function category(name) {
  const m = /^assets\/([a-z0-9_.-]{1,96})\/(models|blockstates|textures)\/[a-z0-9_./-]+\.(json|png|png\.mcmeta)$/.exec(name);
  if (m && (m[2] === 'textures') === (m[3] !== 'json')) return m[1] + '/' + m[2];
}
function parseState(value) {
  const bad = '方块状态无效。';
  check(typeof value === 'string' && value.length <= 4096, bad);
  const match = /^([^[\]]+)(?:\[([^[\]]*)\])?$/.exec(value.trim());
  const id = match && location(match[1]);
  check(id, bad);
  const props = new Map();
  if (match[2]) for (const pair of match[2].split(',')) {
    const m = propertyPair(pair.trim());
    check(m && !props.has(m[0]) && props.size < 64, bad);
    props.set(m[0],m[1]);
  }
  return {id,props};
}

// Check dimensions *before* the PNG is passed to a browser decoder. The JAR
// entry's CRC alone does not bound the number of decoded pixels or frames.
function pixels(bytes) {
  const bad = '贴图不是有效的静态 PNG 或尺寸过大。';
  check(bytes.length >= 45 && bytes.readBigUInt64BE(0) === 0x89504e470d0a1a0an &&
    bytes.readUInt32BE(8) === 13 && bytes.readUInt32BE(12) === 0x49484452, bad);
  const w = bytes.readUInt32BE(16), h = bytes.readUInt32BE(20);
  check(w && h && w <= 8192 && h <= 8192 && w*h <= 4*MiB, bad);
  let data = false;
  for (let i=8, count=0; i+12 <= bytes.length && ++count <= 4096;) {
    const end = i+8+bytes.readUInt32BE(i), type = bytes.toString('latin1',i+4,i+8);
    check(end+4 <= bytes.length && type !== 'acTL' && (type !== 'IHDR' || i === 8) &&
      crc32(bytes.subarray(i+4,end)) === bytes.readUInt32BE(end), bad);
    if (type === 'IDAT') data = true;
    if (type === 'IEND') {
      check(data && end === i+8 && end+4 === bytes.length,bad);
      return w*h;
    }
    i = end+4;
  }
  throw new ModelError(bad);
}

// Some exported models end in one redundant closing brace.
// Accept only that precise defect, never arbitrary suffixes,
// executable expressions, incomplete JSON, or damaged ZIP entries.
async function readModel(handle,entry,at) {
  const raw = await readRaw(handle,entry,at);
  const text = raw.toString('utf8').replace(/^\uFEFF/, '').trimEnd();
  let data, warning;
  try { data = JSON.parse(text); }
  catch (error) {
    if (!/}\s*}$/.test(text)) throw error;
    data = JSON.parse(text.slice(0,-1));
    warning = '已忽略模型 JSON 末尾一个多余的右花括号。';
  }
  check(record(data),'模型资源不是 JSON 对象。');
  return {data,warning};
}

// Minecraft stores animation frames in row-major order. With no explicit
// dimensions the frames are square. CTM metadata alone is not an animation.
function firstFrame(bytes,animation) {
  const w = bytes.readUInt32BE(16), h = bytes.readUInt32BE(20);
  const square = Math.min(w,h);
  const width = animation.width ?? (animation.height === undefined ? square : w);
  const height = animation.height ?? (animation.width === undefined ? square : h);
  if (![width,height].every(n => Number.isInteger(n) && n>0) || w%width || h%height) return;
  const cols = w/width, count = cols*(h/height);
  let index = 0;
  if (Array.isArray(animation.frames) && animation.frames.length) {
    const valid = animation.frames.find(item => {
      const n = record(item) ? item.index : item;
      return Number.isInteger(n) && n>=0 && n<count &&
        (!record(item) || item.time === undefined || (Number.isInteger(item.time) && item.time>0));
    });
    if (valid === undefined) return;
    index = record(valid) ? valid.index : valid;
  }
  return {x:(index%cols)*width,y:Math.floor(index/cols)*height,width,height};
}

class ModelRepository {
  #sources = new Map();
  #files = new Map();
  #indexes = new Map();
  #indexBytes = 0;
  #resources = new Map();
  #resourceBytes = 0;
  #keyCount = 0;
  #vanillaBytes = 0;
  #tail = Promise.resolve();

  // Keep memory bounds independent of rapid changes to the selected model.
  #run(fn) {
    const result = this.#tail.then(fn);
    this.#tail = result.then(() => {}, () => {});
    return result;
  }
  add(fileOrDir) { return this.#run(() => this.#add(fileOrDir)); }
  get(stateString) { return this.#run(() => this.#get(stateString)); }
  // A central-directory snapshot, not a registry or a guarantee of geometry.
  // Never ask the renderer to try every vanilla block for a mod-only source.
  vanillaBlocks() {
    const ids = new Set();
    for (const entry of this.#sources.get('minecraft/blockstates') || []) {
      for (const id of entry.vanilla) ids.add(id);
    }
    return Array.from(ids).sort();
  }

  #detach(entry) {
    this.#evict(entry.file);
    this.#keyCount -= entry.keys.size;
    this.#vanillaBytes -= entry.vanillaBytes;
    this.#files.delete(entry.file);
    for (const key of entry.keys) {
      const group = this.#sources.get(key);
      group.delete(entry);
      if (!group.size) this.#sources.delete(key);
    }
  }

  #evict(file) {
    const hit = this.#indexes.get(file);
    if (!hit) return;
    this.#indexes.delete(file);
    this.#indexBytes -= hit.cost;
    for (const [e,item] of this.#resources) if (item.file === file) {
      this.#resources.delete(e);
      this.#resourceBytes -= item.cost;
    }
  }
  // Entry identity includes the exact source and its ZIP index generation.
  // Account for the overhead of parsed objects, not just compressed bytes.
  async #memo(file,e,image,load) {
    let item = this.#resources.get(e);
    if (item) this.#resources.delete(e);
    else {
      const value = await load();
      const cost = 512 + (image ? e.len : 8*e.len);
      if (cost > MAX_RESOURCES/8) return value;
      while (this.#resourceBytes + cost > MAX_RESOURCES) {
        const oldest = this.#resources.keys().next().value;
        this.#resourceBytes -= this.#resources.get(oldest).cost;
        this.#resources.delete(oldest);
      }
      this.#resourceBytes += cost;
      item = {file,cost,value};
    }
    this.#resources.set(e,item);
    return item.value;
  }
  async #add(input) {
    if (typeof input !== 'string' || !path.isAbsolute(input)) fail('MOD_PATH','请选择 JAR 或模组文件夹。');
    const stat = await fs.lstat(input);
    const files = [], {warn,list} = messages();
    if (stat.isDirectory()) {
      const dir = await fs.realpath(input);
      let scanned = 0, complete = true;
      for await (const child of await fs.opendir(dir)) {
        if (++scanned > 32768) { complete = false; warn('目录项目过多，请单独选择模组文件。'); break; }
        if (!child.isFile() || !/\.jar$/i.test(child.name)) continue;
        if (files.length === MAX_FILES) { complete = false; warn('已达到单次模组文件数量上限。'); break; }
        files.push(path.join(dir,child.name));
      }
      if (complete) {
        const present = new Set(files);
        for (const entry of this.#files.values()) {
          if (path.dirname(entry.file) === dir && !present.has(entry.file)) this.#detach(entry);
        }
      }
      files.sort();
    } else {
      if (!stat.isFile() || !/\.jar$/i.test(input)) fail('MOD_FILE','模型预览仅支持 JAR 文件。');
      files.push(await fs.realpath(input));
    }
    let added = 0, namesLeft = 192*MiB;
    for (const file of files) {
      if (namesLeft < 0) break;
      const old = this.#files.get(file);
      if (!old && this.#files.size >= MAX_FILES) { warn('已达到模组索引文件数量上限。'); break; }
      try {
        const {handle,stat} = await openRead(file);
        try {
          if (old && sameFile(stat,old.stat)) continue;
          if (old) this.#detach(old);
          const keys = new Set(), vanilla = new Set();
          let vanillaBytes = 0;
          await centralDir(handle,stat.size,(name,match) => {
            check((namesLeft -= 46+name.length) >= 0);
            const key = category(name);
            if (key) keys.add(key);
            check(keys.size <= 768);
            // Keep resource identifiers only. No ZIP offsets or model data yet.
            if (match?.[1] === 'minecraft' && match[2]) {
              const id = location('minecraft:'+match[2]);
              if (id && !vanilla.has(id)) {
                const charge = 96 + 2*id.length;
                if (this.#vanillaBytes + vanillaBytes + charge <= MAX_VANILLA_BYTES) {
                  vanilla.add(id);
                  vanillaBytes += charge;
                } else warn('原版方块资源名称过多，已限制预览名单。');
              }
            }
            return false;
          });
          check(this.#keyCount + keys.size <= MAX_KEYS);
          if (!keys.size) continue;
          const entry = {file,stat,keys,vanilla,vanillaBytes};
          this.#files.set(file,entry);
          this.#keyCount += keys.size;
          this.#vanillaBytes += vanillaBytes;
          for (const key of keys) {
            if (!this.#sources.has(key)) this.#sources.set(key,new Set());
            this.#sources.get(key).add(entry);
          }
          ++added;
        } finally { await handle.close(); }
      } catch {
        warn('已跳过损坏、不可读或超出限制的 JAR 文件。');
      }
    }
    if (namesLeft < 0) warn('模组目录数据过大，已停止扫描。可单独导入需要的模组。');
    if (!files.length) warn('目录中没有 JAR 文件。');
    return {added,files:this.#files.size,warnings:list()};
  }

  async #index(entry,handle,budget) {
    const {file,stat} = entry;
    let index = this.#indexes.get(file);
    if (index) this.#indexes.delete(file);
    else {
      check(++budget.scans <= 10,'跨模组资源过多，请单独加载所需模组。');
      let cost = 0;
      const {selected,at} = await centralDir(handle,stat.size,name => {
        if (!category(name)) return false;
        // Bound both entry count and aggregate name length before allocating.
        cost += 240+name.length*2;
        check(cost <= MAX_INDEX,'模组资源索引过大。');
        return true;
      });
      const entries = new Map();
      for (const e of selected) if (!entries.has(e.name)) entries.set(e.name,e);
      index = {cost,entries,at};
      while (this.#indexes.size && (this.#indexBytes+cost > MAX_INDEX || this.#indexes.size >= 8)) {
        this.#evict(this.#indexes.keys().next().value);
      }
      this.#indexBytes += cost;
    }
    this.#indexes.set(file,index);
    return index;
  }

  async #get(value) {
    const {warn,list} = messages(), opened = new Map(), resolved = new Set();
    const frames = {};
    const budget = {scans:0,reads:0,json:0,png:0,pixels:0};
    const resource = async (kind,id) => {
      const [ns,local] = id.split(':'), image = kind === 'textures';
      const group = this.#sources.get(ns+'/'+kind);
      if (!group) return;
      const name = 'assets/'+ns+'/'+kind+'/'+local+(image?'.png':'.json');
      // Prefer the state owner's copy of a shared asset. Large modpacks can
      // have many unrelated JARs contributing to the minecraft namespace.
      let candidates = group;
      if (group.size > 1) {
        const owner = [], providers = [], others = [];
        for (const entry of group) {
          // An unrelated JAR visited on a cold index miss is not an owner.
          if (resolved.has(entry)) owner.push(entry);
          else if (entry.keys.has(ns+'/blockstates')) providers.push(entry);
          else others.push(entry);
        }
        candidates = owner.concat(providers,others);
      }
      for (const entry of candidates) {
        const indexed = this.#indexes.get(entry.file);
        const member = indexed?.entries.get(name);
        if (indexed && !member) continue;
        if ((!opened.has(entry) && opened.size >= 12) || (!this.#indexes.has(entry.file) && budget.scans >= 10)) {
          warn('跨模组资源过多，已停止查找外部引用。');
          return;
        }
        // For another orientation of a cached model, one lstat per source
        // verifies freshness. Only a cache miss needs a real file handle.
        const sidecar = image && indexed?.entries.get(name+'.mcmeta');
        const cached = member && this.#resources.has(member) && (!sidecar || this.#resources.has(sidecar));
        if (!opened.has(entry) || (opened.get(entry) === undefined && !cached)) {
          let current;
          try { current = cached ? {stat:await fs.lstat(entry.file)} : await openRead(entry.file); } catch {}
          if (!current?.stat.isFile() || !sameFile(current.stat,entry.stat)) {
            if (current?.handle) await current.handle.close();
            this.#detach(entry);
            warn('模组文件已移动或更改，请重新导入。');
            opened.set(entry,null);
          } else opened.set(entry,current.handle);
        }
        const handle = opened.get(entry);
        if (handle === null) continue;
        const {entries,at} = await this.#index(entry,handle,budget);
        const e = entries.get(name);
        if (!e) continue;
        resolved.add(entry);
        const cap = image ? 2*MiB : kind === 'models' ? MiB : MiB/2;
        // Cached resources still count toward every per-model safety budget.
        check(++budget.reads <= 128 && e.len <= cap && e.compressed <= cap,'资源数量或大小超出单次预览上限。');
        if (!image) {
          check((budget.json += Math.max(e.len,e.compressed)) <= 3*MiB);
          const {data,warning} = await this.#memo(entry.file,e,false,async () => kind === 'models'
            ? readModel(handle,e,at) : {data:await readJson(handle,e,at)});
          if (warning) warn(warning);
          return data;
        }
        check((budget.png += Math.max(e.len,e.compressed)) <= 6*MiB);
        let png;
        try {
          png = await this.#memo(entry.file,e,true,async () => {
            const raw = await readRaw(handle,e,at);
            const area = pixels(raw);
            // zlib output may alias a much larger backing store. Cache only
            // the validated PNG bytes charged to the resource budget.
            const bytes = Buffer.allocUnsafeSlow(raw.length);
            raw.copy(bytes);
            return {bytes,area};
          });
        } catch (error) {
          if (!(error instanceof ModelError)) throw error;
          warn(error.message);
          return;
        }
        check((budget.pixels += png.area) <= 8*MiB);
        const metadata = entries.get(name+'.mcmeta');
        if (metadata) {
          const size = Math.max(metadata.len,metadata.compressed);
          if (size > MiB/4 || budget.reads >= 128 || budget.json + size > 3*MiB) {
            warn('贴图元数据超过预览上限，使用原始贴图。');
          } else {
            budget.reads++;
            budget.json += size;
            try {
              const meta = await this.#memo(entry.file,metadata,false,() => readJson(handle,metadata,at));
              if (record(meta.animation)) {
                const frame = firstFrame(png.bytes,meta.animation);
                if (frame) {
                  frames[id] = frame;
                  warn('动画贴图按首帧显示。');
                } else warn('动画贴图帧信息无效，使用原始贴图。');
              }
              if (record(meta.ctm)) warn('连接纹理按基础贴图显示。');
            } catch { warn('无法读取贴图元数据，使用原始贴图。'); }
          }
        }
        // Avoid exposing a pooled Buffer or the ZIP header in the backing store.
        return new Uint8Array(png.bytes);
      }
    };
    try {
      const {id,props} = parseState(value);
      const state = await resource('blockstates',id);
      check(state,'未找到方块状态资源，请加载包含此模型的模组。');
      const hint = variantDefaults(id, props, state.variants);
      if (hint) for (const [k,v] of Object.entries(hint)) {
        if (props.has(k)) continue;
        // An adapter may fill additional selectors. Keep the usual advisory
        // when a standard property such as facing or type was still guessed.
        if (defaults.has(k)) warn(guessedVariant);
        props.set(k,v);
      }
      const result = await preview(state,props,resource,warn,id);
      if (Object.keys(frames).length) result.frames = frames;
      return {...result,warnings:list()};
    } catch (error) {
      warn(error instanceof ModelError ? error.message : '模型资源损坏或格式不受支持。');
      return {parts:[],textures:{},warnings:list()};
    } finally {
      for (const handle of opened.values()) if (handle) await handle.close();
    }
  }
}

function angle(value) {
  if (value === undefined) return 0;
  check(Number.isSafeInteger(value) && value%90 === 0,'模型旋转角度无效。');
  return (value%360+360)%360;
}
function matches(actual, raw) {
  if (!['string','boolean','number'].includes(typeof raw)) return false;
  const value = String(raw), inverse = value.startsWith('!');
  if (value.length > 1024) return false;
  return value.slice(inverse ? 1 : 0).split('|').includes(actual) !== inverse;
}
const defaults = new Map([
  ['facing','north'],['axis','y'],['shape','straight'],['half','bottom'],
  ['type','bottom'],['hinge','left'],['pos','none'],['up','true']
]);

// Prefer an exact selector, then one compatible with all supplied values.
// A bare catalog ID may have no explicit properties yet. Pick one consistent
// variant instead of overlaying mutually exclusive alternatives.
function selectParts(state,props,warn,id) {
  const out = [];
  function add(choice) {
    if (Array.isArray(choice)) {
      let weight = 0, best;
      for (const option of choice) {
        const n = option?.weight ?? 1;
        if (record(option) && Number.isFinite(n) && n > weight) { weight = n; best = option; }
      }
      if (choice.length > 1) warn('随机模型仅展示权重最高的一个变体。');
      choice = best;
    }
    const id = location(choice?.model);
    if (!id) { warn('方块变体缺少有效的静态模型引用。'); return; }
    check(out.length < MAX_PARTS);
    out.push({id,x:angle(choice.x),y:angle(choice.y),uvlock:choice.uvlock === true});
  }
  if (record(state.variants)) {
    const selectors = Object.keys(state.variants);
    check(selectors.length <= 4096);
    let best, score = -Infinity, guessed = false;
    next: for (const key of selectors) {
      if (key.length > 2048) continue;
      let rank = 0, missing = false;
      const seen = new Set();
      for (const pair of key ? key.split(',') : []) {
        const m = /^([a-z0-9_]+)=(!?[a-z0-9_.:/|+-]+)$/.exec(pair);
        if (!m || seen.has(m[1])) continue next;
        const [,k,v] = m;
        seen.add(k);
        if (props.has(k)) {
          if (!matches(props.get(k),v)) continue next;
          rank += 1000;
        } else {
          missing = true;
          rank -= matches(defaults.get(k) || 'false',v) ? 1 :
            ['false','none','0','lower','bottom'].includes(v) ? 2 : 3;
        }
      }
      if (missing && placeholder(state.variants[key])) rank -= 900;
      if (rank > score) { best = key; score = rank; guessed = missing; }
    }
    if (best !== undefined) {
      const selected = state.variants[best];
      if (placeholder(selected)) {
        const other = selectors.find(key => !placeholder(state.variants[key]) && /^[a-z0-9_,=.:/+-]{1,128}$/.test(key));
        if (other) warn('此状态是占位部件，可切换至主体状态 '+other+' 查看。');
      }
      add(selected);
    }
    if (guessed) warn(guessedVariant);
  }
  if (Array.isArray(state.multipart)) {
    check(state.multipart.length <= 4096);
    let tested = 0, guessed = false;
    function when(obj,depth=0) {
      check(depth < 16 && ++tested <= 16384);
      if (!record(obj)) return false;
      return Object.entries(obj).every(([k,v]) => {
        if (k === 'AND' || k === 'OR') {
          if (!Array.isArray(v) || !v.length) return false;
          const test = branch => when(branch,depth+1);
          return k === 'AND' ? v.every(test) : v.some(test);
        }
        if (!['string','boolean','number'].includes(typeof v)) return false;
        if (props.has(k)) return matches(props.get(k),v);
        guessed = true;
        const fallback = multipartDefault(id,k) ?? defaults.get(k) ?? (/^!?(true|false)$/.test(String(v)) ? 'false' : 'none');
        return matches(fallback,v);
      });
    }
    for (const rule of state.multipart) {
      if (record(rule) && (rule.when === undefined || when(rule.when))) add(rule.apply);
    }
    if (guessed) warn('部分连接属性缺失，按独立摆放预览。');
  }
  check(out.length,'没有匹配此状态的静态模型，或该方块由模组动态绘制。');
  return out;
}

// Defaults for a picker or a draft that supplies only part of a block state.
// Never add a spurious upper face to a vine, or connect an isolated pane.
function multipartDefault(id,key) {
  if (id === 'minecraft:pink_petals' && key === 'flower_amount') return '1';
  if (id === 'minecraft:bamboo' && key === 'age') return '0';
  if (!directions.includes(key)) return;
  if (id === 'minecraft:vine' || id === 'minecraft:glow_lichen' || id === 'minecraft:sculk_vein') return 'false';
  if (id === 'minecraft:mushroom_stem' || id === 'minecraft:red_mushroom_block' || id === 'minecraft:brown_mushroom_block') return 'true';
}

// A mod JAR often refers to a base-game parent that isn't in any selected
// archive. These simple procedural boxes use only the mod's own bindings.
// A real model from the selected files always takes priority.
function primitive(id,warn) {
  if (!id.startsWith('minecraft:block/')) return;
  const key = id.slice('minecraft:block/'.length);
  if (key === 'block' || key === 'thin_block') return {};
  const elements = [];
  function box(from,to,texture='texture') {
    const faces = {};
    for (const side of directions) {
      const variable = typeof texture === 'string' ? texture : texture[side] || texture.side;
      faces[side] = {texture:'#'+variable};
    }
    elements.push({from,to,faces});
  }
  const layered = {up:'top',down:'bottom',side:'side'};
  if (key === 'cube' || key === 'cube_all' || key === 'cube_bottom_top' || key === 'cube_column' ||
      key === 'cube_column_horizontal' || key === 'orientable' || key === 'orientable_with_bottom') {
    const textures = {};
    for (const side of directions) {
      let face;
      if (key === 'cube_all') face = 'all';
      else if (key === 'cube_column') face = side === 'up' || side === 'down' ? 'end' : 'side';
      else if (key === 'cube_column_horizontal') face = side === 'north' || side === 'south' ? 'end' : 'side';
      else if (key !== 'cube') {
        face = layered[side] || 'side';
        if (key.startsWith('orientable') && side === 'north') face = 'front';
        if (key === 'orientable' && side === 'down') face = 'top';
      }
      if (face) textures[side] = '#'+face;
    }
    box([0,0,0],[16,16,16],Object.fromEntries(directions.map(d=>[d,d])));
    return {elements,textures};
  }
  if (key === 'slab' || key === 'slab_top') {
    const y = key === 'slab' ? 0 : 8;
    box([0,y,0],[16,y+8,16],layered);
  } else if (['stairs','inner_stairs','outer_stairs'].includes(key)) {
    box([0,0,0],[16,8,16],layered);
    box([8,8,0],[16,16,key === 'outer_stairs' ? 8 : 16],layered);
    if (key === 'inner_stairs') box([0,8,0],[8,16,8],layered);
  } else if (key === 'template_wall_post') box([4,0,4],[12,16,12],'wall');
  else if (key === 'template_wall_side' || key === 'template_wall_side_tall') {
    box([5,0,0],[11,key.endsWith('_tall') ? 16 : 14,8],'wall');
  } else if (key === 'fence_post') box([6,0,6],[10,16,10]);
  else if (key === 'fence_side') {
    for (const y of [6,12]) box([7,y,0],[9,y+3,6]);
  } else if (key.startsWith('template_fence_gate')) {
    const y = key.includes('_wall') ? 0 : 3;
    for (const x of [0,14]) box([x,y,7],[x+2,y+13,9]);
    if (!key.endsWith('_open')) for (const h of [3,9]) box([2,y+h,7],[14,y+h+3,9]);
  } else if (/^door_(top|bottom)_(left|right)(_open)?$/.test(key)) {
    box([0,0,0],[3,16,16],key.includes('_top_') ? 'top' : 'bottom');
  } else if (key.startsWith('template_orientable_trapdoor_')) {
    const y = key.endsWith('_top') ? 13 : 0;
    if (key.endsWith('_open')) box([0,0,13],[16,16,16]);
    else box([0,y,0],[16,y+3,16]);
  } else if (key === 'template_glass_pane_post') box([7,0,7],[9,16,9],'pane');
  else if (key.startsWith('template_glass_pane_side')) {
    const z = key.endsWith('_alt') ? 9 : 0;
    box([7,0,z],[9,16,z+7],'pane');
  } else if (key.startsWith('template_glass_pane_noside')) return {};
  else if (key === 'button' || key === 'button_pressed') box([5,0,6],[11,key === 'button' ? 2 : 1,10]);
  else if (key === 'pressure_plate_up' || key === 'pressure_plate_down') {
    box([1,0,1],[15,key.endsWith('_up') ? 1 : .5,15]);
  } else return;
  warn('部分原版父模型未随模组提供，按常用形状近似显示。');
  return {elements};
}

// The closest model with geometry contributes its elements. Texture aliases
// are resolved only *after* overlaying the child's bindings on those of its
// ancestors. This is necessary for mod templates that have no textures.
async function inherit(id,models,resource,warn) {
  const visited = new Set(), bindings = new Map();
  let blank = placeholder({model:id}), available = true;
  let elements;
  while (id) {
    check(!visited.has(id) && visited.size < 20,'模型父级循环或嵌套过深。');
    visited.add(id);
    if (!models.has(id)) {
      const data = await resource('models',id);
      models.set(id,{node:data || primitive(id,warn),real:!!data});
    }
    const {node,real} = models.get(id);
    if (!real) available = false;
    if (!node) {
      blank = false;
      warn('未找到模型或父模型 '+id+'。');
      break;
    }
    if (node.loader) {
      warn('此部件使用自定义模型加载器，静态预览已跳过。');
      return;
    }
    if (!elements && Array.isArray(node.elements) && node.elements.length) elements = node.elements;
    if (record(node.textures)) {
      const names = Object.keys(node.textures);
      check(names.length <= 2048);
      for (const name of names) {
        if (bindings.has(name)) continue;
        const ref = node.textures[name];
        bindings.set(name,record(ref) ? ref.texture : ref);
      }
      check(bindings.size <= 4096);
    }
    if (node.parent === undefined) break;
    id = location(node.parent);
    check(id,'模型包含无效的父级引用。');
  }
  return {elements:elements || [],bindings,blank:blank && !elements,available};
}

function resolveTexture(ref,bindings) {
  for (let i=0; i<=32; i++) {
    if (typeof ref !== 'string' || ref.length > 864) return;
    if (!ref.startsWith('#')) return ref;
    ref = bindings.get(ref.slice(1));
  }
}
function element(box,bindings,required,warn) {
  check(vector(box?.from,3) && vector(box.to,3) && record(box.faces),'模型包含无效的方块坐标或面。');
  const faces = {}, result = {from:box.from.slice(),to:box.to.slice(),faces};
  if (box.rotation !== undefined) {
    const r = box.rotation;
    check(record(r) && vector(r.origin,3) && ['x','y','z'].includes(r.axis) &&
      Number.isFinite(r.angle) && Math.abs(r.angle) <= 360 &&
      (!r.rescale || Math.abs(Math.cos(r.angle*Math.PI/180)) > 1e-4),'模型部件的旋转参数无效。');
    result.rotation = {origin:r.origin.slice(),axis:r.axis,angle:r.angle};
    if (typeof r.rescale === 'boolean') result.rotation.rescale = r.rescale;
  }
  const dx = box.to[0] !== box.from[0], dy = box.to[1] !== box.from[1], dz = box.to[2] !== box.from[2];
  for (const side of directions) {
    const f = box.faces[side];
    if (!record(f)) continue;
    // Blockbench often exports #missing on the zero-area edges of planes.
    // Only the front/back of foliage, signs and wires can produce pixels.
    if (side === 'up' || side === 'down' ? !(dx && dz) :
        side === 'east' || side === 'west' ? !(dy && dz) : !(dx && dy)) continue;
    if (f.texture === '#missing' && !bindings.has('missing')) {
      warn('原模型将部分面标为 #missing，已跳过未贴图的面。');
      continue;
    }
    const ref = resolveTexture(f.texture,bindings), texture = location(ref);
    if (!texture) { warn('部分面的贴图引用缺失、无效或存在循环，已跳过这些面。'); continue; }
    if (!required.has(texture)) required.set(texture,{implicit:[],explicit:false});
    check(required.size <= MAX_TEXTURES,'此模型使用的贴图过多。');
    const face = faces[side] = {texture};
    const usage = required.get(texture);
    if (ref.includes(':')) usage.explicit = true;
    else usage.implicit.push(face);
    if (f.uv !== undefined) {
      check(vector(f.uv,4),'模型的 UV 坐标无效。');
      face.uv = f.uv.slice();
    }
    if (f.rotation !== undefined) face.rotation = angle(f.rotation);
    if (Number.isSafeInteger(f.tintindex)) face.tintindex = f.tintindex;
  }
  if (Object.keys(faces).length) return result;
}

// Static snapshots of objects normally rendered by Java. Textures go
// through the same checked JAR reader as ordinary model faces.
function staticVanilla(id,props,warn) {
  const elements = [], facing = props.get('facing');
  const turn = Math.max(0,['north','east','south','west'].indexOf(facing))*90;
  const part = {x:0,y:turn,uvlock:false,elements};
  function box(from,to,texture,uv) {
    const faces = {};
    for (const side of directions) {
      if (uv && !uv[side]) continue;
      const face = faces[side] = {texture:'minecraft:'+texture};
      if (uv) face.uv = uv[side];
    }
    const elem = {from,to,faces};
    elements.push(elem);
    return elem;
  }
  if (id === 'water' || id === 'bubble_column' || id === 'lava') {
    const water = id !== 'lava', level = Number(props.get('level') ?? 0);
    check(Number.isInteger(level) && level>=0 && level<=15,'液体等级无效。');
    // A flowing level is one ninth lower at each step. A stacked fluid
    // fills the whole cell. 'covered' is transient viewport information.
    const height = props.get('covered') === 'true' ? 16 : 16*(level>=8 ? 8 : 8-level)/9;
    const volume = box([0,0,0],[16,height,16],water?'block/water_still':'block/lava_still');
    if (water) for (const f of Object.values(volume.faces)) f.tintindex = 0;
    return part;
  }

  // UV rectangles use sheet pixels at default resolution. Scale once into
  // the block model's 0–16 units so high-resolution packs preserve layout.
  const area = (x,y,X,Y) => [x/4,y/4,X/4,Y/4]; // 64×64
  const all = rect => Object.fromEntries(directions.map(d=>[d,rect]));
  // Unfold the six faces of an entity cuboid on its source texture sheet.
  function skin(w,h,d,u=0,v=0,W=64,H=64) {
    const rect = (x,y,a,b) => [16*(u+x)/W,16*(v+y)/H,16*(u+x+a)/W,16*(v+y+b)/H];
    return {west:rect(0,d,d,h),north:rect(d,d,w,h),east:rect(d+w,d,d,h),
      south:rect(2*d+w,d,w,h),up:rect(d,0,w,d),down:rect(d+w,d,w,-d)};
  }
  function standing() {
    const n = Number(props.get('rotation') ?? 0);
    check(Number.isInteger(n) && n>=0 && n<=15,'旋转方向无效。');
    for (const e of elements) e.rotation = {axis:'y',origin:[8,8,8],angle:180-n*22.5};
  }
  const sign = /^([a-z_]+?)_(wall_)?(hanging_)?sign$/.exec(id);
  const banner = /^([a-z_]+?)_(wall_)?banner$/.exec(id);
  const bed = /^([a-z_]+)_bed$/.exec(id);
  const skull = /^(creeper|skeleton|wither_skeleton|zombie|player|piglin|dragon)(_wall)?_(head|skull)$/.exec(id);
  if (sign || banner) {
    const wall = !!(sign || banner)[2];
    if (sign) {
      const wood = sign[1], hanging = !!sign[3];
      const name = 'entity/signs/'+(hanging?'hanging/':'')+wood;
      const rect = (x,y,X,Y) => area(x,2*y,X,2*Y); // 64×32
      if (hanging) {
        box([1,-1,7],[15,9,9],name,{...all(rect(2,14,16,24)),
          east:rect(0,14,2,24),west:rect(16,14,18,24),up:rect(2,12,16,14),down:rect(16,12,30,14)});
        if (wall) box([0,12,6],[16,14,10],name,all(rect(4,4,20,6)));
        for (const x of [3,12]) box([x,9,7.5],[x+1,wall?12:16,8.5],'block/chain',all([7,0,9,12]));
      } else {
        const z = wall ? 15+1/3 : 8, bottom = wall ? 4+1/3 : 9+1/3;
        box([0,bottom,z-2/3],[16,bottom+8,z+2/3],name,{
          north:rect(2,2,26,14),south:rect(28,2,52,14),east:rect(0,2,2,14),
          west:rect(26,2,28,14),up:rect(2,0,26,2),down:rect(26,0,50,2)});
        if (!wall) box([8-2/3,0,8-2/3],[8+2/3,bottom,8+2/3],name,all(rect(2,16,4,30)));
      }
    } else {
      // The dye is in the ID. Patterns and sign text require entity NBT.
      const z = wall ? 14 : 8, top = wall ? 14 : 28;
      if (!wall) box([7.25,0,z-.75],[8.75,top,z+.75],'block/oak_planks');
      box([1,top-1,z-.75],[15,top,z+.75],'block/oak_planks');
      box([1+1/3,top-26-2/3,z-1],[14+2/3,top-1,z-.75],'block/'+banner[1]+'_wool',all([0,0,16,16]));
    }
    if (!wall) standing();
  } else if (bed) {
    const head = props.get('part') === 'head', name = 'entity/bed/'+bed[1];
    const v = head ? 6 : 28, z = head ? 0 : 13;
    const body = box([0,3,0],[16,9,16],name,{
      up:area(6,v,22,v+16),down:area(28,v,44,v+16),
      east:area(22,v,28,v+16),west:area(0,v,6,v+16),
      [head?'north':'south']:head ? area(6,6,22,0) : area(22,28,38,22)
    });
    body.faces.east.rotation = 270;
    body.faces.west.rotation = 90;
    for (const x of [0,13]) box([x,0,z],[x+3,3,z+3],name,all(area(50,3,53,6)));
  } else if (['chest','trapped_chest','ender_chest'].includes(id)) {
    const type = id === 'ender_chest' ? 'single' : props.get('type');
    const left = type === 'left', right = type === 'right';
    const label = id === 'chest' ? 'normal' : id === 'trapped_chest' ? 'trapped' : 'ender';
    const name = 'entity/chest/'+label+(left?'_left':right?'_right':'');
    const lo = right?0:1, hi = left?16:15, w = hi-lo;
    const sides = (v,V) => ({
      north:area(28+w,v,28+w+w,V),south:area(14,v,14+w,V),
      west:right?null:area(14+w,v,28+w,V),east:left?null:area(0,v,14,V)
    });
    box([lo,0,1],[hi,10,15],name,{...sides(33,43),down:area(14,19,14+w,33)});
    box([lo,10,1],[hi,14,15],name,{...sides(14,19),up:area(14+w,0,14+w+w,14)});
    const x = left ? 15 : right ? 0 : 7;
    box([x,7,0],[x+(left||right?1:2),11,1],name,all(area(1,1,right||left?2:3,5)));
  } else if (id === 'shulker_box' || id.endsWith('_shulker_box')) {
    // Closed shulkers have the same footprint as a full block. The
    // particle sprite in the client is the block-sized dyed lid material.
    box([0,0,0],[16,16,16],'block/'+id);
  } else if (id === 'conduit') {
    box([5,5,5],[11,11,11],'entity/conduit/base',skin(6,6,6,0,0,32,16));
  } else if (id === 'decorated_pot') {
    const side = [1,1,15,15], base = 'entity/decorated_pot/decorated_pot_base';
    box([1,0,1],[15,14,15],'entity/decorated_pot/decorated_pot_side',{north:side,south:side,east:side,west:side});
    box([1,0,1],[15,14,15],base,{up:[0,6.5,7,13.5],down:[7,6.5,14,13.5]});
    box([5,14,5],[11,15,11],'block/terracotta');
    box([4,15,4],[12,16,12],base,skin(8,3,8,0,0,32,32));
  } else if (skull) {
    const kind = skull[1], wall = !!skull[2], y = wall ? 4 : 0, z = wall ? 12 : 8;
    const name = 'entity/'+({
      piglin:'piglin/piglin',zombie:'zombie/zombie',creeper:'creeper/creeper',
      player:'player/wide/steve',dragon:'enderdragon/dragon',skeleton:'skeleton/skeleton',
      wither_skeleton:'skeleton/wither_skeleton'
    })[kind];
    if (kind === 'dragon') {
      box([2,y,z-6],[14,y+12,z+6],name,skin(16,16,16,112,30,256,256));
      box([3.5,y+1,z-18],[12.5,y+6,z-6],name,skin(12,5,16,176,44,256,256));
      box([3.5,y-1,z-18],[12.5,y+1,z-6],name,skin(12,4,16,176,65,256,256));
    } else if (kind === 'piglin') {
      box([3,y,z-4],[13,y+8,z+4],name,skin(10,8,8));
      box([6,y,z-5],[10,y+4,z-4],name,skin(4,4,1,31,0));
    } else {
      const half = kind.endsWith('skeleton') || kind === 'creeper';
      box([4,y,z-4],[12,y+8,z+4],name,skin(8,8,8,0,0,64,half?32:64));
    }
    if (!wall) standing();
  } else if (id === 'end_portal' || id === 'end_gateway') {
    box([0,0,0],[16,id==='end_portal'?12:16,16],'entity/end_portal');
  } else return;
  warn('方块实体按静态外形近似显示，不包含自定义皮肤、文字、图案和动画。');
  return part;
}

async function preview(state,props,resource,warn,block) {
  const parts = [], models = new Map(), required = new Map(), textures = {};
  const [namespace,local] = block.split(':');
  let count = 0, invisible = true, vanilla = namespace === 'minecraft';
  for (const {id,x,y,uvlock} of selectParts(state,props,warn,block)) {
    const model = await inherit(id,models,resource,warn);
    if (!model?.available || !id.startsWith('minecraft:') || model.elements.length) vanilla = false;
    if (!model?.blank) invisible = false;
    if (!model?.elements.length) continue;
    check((count += model.elements.length) <= MAX_ELEMENTS,'模型部件过多，已停止预览。');
    const elements = [];
    for (const box of model.elements) {
      const item = element(box,model.bindings,required,warn);
      if (item) elements.push(item);
    }
    if (elements.length) parts.push({x,y,uvlock,elements});
  }
  // Client-only renderers (fluids, signs, chests...) have a real state
  // and a particle model but no JSON boxes. Never infer them from an ID if
  // a resource is absent, a third-party loader is required, or a pack
  // supplies actual geometry.
  if (vanilla && !parts.length) {
    if (['air','cave_air','void_air','structure_void','light','barrier'].includes(local)) invisible = true;
    else {
      const proxy = staticVanilla(local,props,warn);
      if (proxy) {
        proxy.elements = proxy.elements.map(box => element(box,new Map(),required,warn)).filter(Boolean);
        if (proxy.elements.length) parts.push(proxy);
      }
    }
  }
  // Missing files and dynamic loaders still require a visible fallback.
  if (invisible) return {parts,textures,invisible:true};
  check(parts.length,'没有可展示的静态几何体。');
  let missing = 0, first;
  for (const [id,usage] of required) {
    if (textures[id]) continue;
    try {
      const png = await resource('textures',id);
      if (png) { textures[id] = png; continue; }
      // Some mod models omit their namespace. Always try Minecraft first,
      // then an existing local texture with the exact same resource path.
      if (namespace !== 'minecraft' && usage.implicit.length) {
        const local = namespace+':'+id.split(':')[1];
        const own = textures[local] || await resource('textures',local);
        if (own) {
          textures[local] = own;
          for (const face of usage.implicit) face.texture = local;
          warn('未指定命名空间的贴图使用同名模组资源。');
          if (!usage.explicit) continue;
        }
      }
    } catch (error) {
      if (error instanceof ModelError) throw error;
      warn('部分贴图损坏，无法读取。');
    }
    if (!missing++) first = id;
  }
  if (missing) warn('缺少 '+missing+' 张贴图，包括 '+first+'。');
  return {parts,textures};
}

module.exports = {ModelRepository};
