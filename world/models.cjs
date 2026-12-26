'use strict';

// A repository owns only paths, namespace registrations and a bounded LRU
// of ZIP offsets. Parsed JSON, textures and handles live for one get() call.
const fs = require('node:fs/promises');
const path = require('node:path');
const {openRead, fail} = require('./read.cjs');
const {centralDir, readJson, readRaw} = require('./jar.cjs');
const {crc32} = require('./crc.cjs');
const {hasQuarterSlabVariant} = require('./mods.cjs');
const {propertyPair} = require('./state-properties.cjs');

const MiB = 1024 * 1024;
const MAX_FILES = 2048, MAX_KEYS = 12288, MAX_INDEX = 16 * MiB;
const MAX_PARTS = 64, MAX_ELEMENTS = 2048, MAX_TEXTURES = 48;
const directions = ['down', 'up', 'north', 'east', 'south', 'west'];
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

class ModelRepository {
  #sources = new Map();
  #files = new Map();
  #indexes = new Map();
  #indexBytes = 0;
  #keyCount = 0;
  #tail = Promise.resolve();

  // Keep memory bounds independent of rapid changes to the selected model.
  #run(fn) {
    const result = this.#tail.then(fn);
    this.#tail = result.then(() => {}, () => {});
    return result;
  }
  add(fileOrDir) { return this.#run(() => this.#add(fileOrDir)); }
  get(stateString) { return this.#run(() => this.#get(stateString)); }

  #evict(file) {
    const hit = this.#indexes.get(file);
    if (hit) { this.#indexes.delete(file); this.#indexBytes -= hit.cost; }
  }
  async #add(input) {
    if (typeof input !== 'string' || !path.isAbsolute(input)) fail('MOD_PATH','请选择 JAR 或模组文件夹。');
    const stat = await fs.lstat(input);
    const files = [], {warn,list} = messages();
    if (stat.isDirectory()) {
      const dir = await fs.realpath(input);
      let scanned = 0;
      for await (const child of await fs.opendir(dir)) {
        if (++scanned > 32768) { warn('目录项目过多，请单独选择模组文件。'); break; }
        if (!child.isFile() || !/\.jar$/i.test(child.name)) continue;
        if (files.length === MAX_FILES) { warn('已达到单次模组文件数量上限。'); break; }
        files.push(path.join(dir,child.name));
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
          const keys = new Set();
          await centralDir(handle,stat.size,name => {
            check((namesLeft -= 46+name.length) >= 0);
            const key = category(name);
            if (key) keys.add(key);
            check(keys.size <= 768);
            // Register namespaces only. No entry array or model data yet.
            return false;
          });
          check(this.#keyCount + keys.size - (old?.keys.size || 0) <= MAX_KEYS);
          this.#evict(file);
          if (old) {
            this.#keyCount -= old.keys.size;
            this.#files.delete(file);
            for (const key of old.keys) {
              const group = this.#sources.get(key);
              group.delete(old);
              if (!group.size) this.#sources.delete(key);
            }
          }
          if (!keys.size) continue;
          const entry = {file,stat,keys};
          this.#files.set(file,entry);
          this.#keyCount += keys.size;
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
    const {warn,list} = messages(), opened = new Map();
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
          if (opened.has(entry)) owner.push(entry);
          else if (entry.keys.has(ns+'/blockstates')) providers.push(entry);
          else others.push(entry);
        }
        candidates = owner.concat(providers,others);
      }
      for (const entry of candidates) {
        if ((!opened.has(entry) && opened.size >= 12) || (!this.#indexes.has(entry.file) && budget.scans >= 10)) {
          warn('跨模组资源过多，已停止查找外部引用。');
          return;
        }
        if (!opened.has(entry)) {
          let current;
          try { current = await openRead(entry.file); } catch {}
          if (!current || !sameFile(current.stat,entry.stat)) {
            if (current) await current.handle.close();
            this.#evict(entry.file);
            warn('模组文件已移动或更改，请重新导入。');
            opened.set(entry,null);
          } else opened.set(entry,current.handle);
        }
        const handle = opened.get(entry);
        if (!handle) continue;
        const {entries,at} = await this.#index(entry,handle,budget);
        const e = entries.get(name);
        if (!e) continue;
        const cap = image ? 2*MiB : kind === 'models' ? MiB : MiB/2;
        check(++budget.reads <= 128 && e.len <= cap && e.compressed <= cap,'资源数量或大小超出单次预览上限。');
        if (!image) {
          check((budget.json += Math.max(e.len,e.compressed)) <= 3*MiB);
          return readJson(handle,e,at);
        }
        check((budget.png += Math.max(e.len,e.compressed)) <= 6*MiB);
        const bytes = await readRaw(handle,e,at);
        let area;
        try { area = pixels(bytes); }
        catch (error) {
          if (!(error instanceof ModelError)) throw error;
          warn(error.message);
          return;
        }
        check((budget.pixels += area) <= 8*MiB);
        if (entries.has(name+'.mcmeta')) warn('包含带附加元数据的贴图，预览不播放贴图动画。');
        // Avoid exposing a pooled Buffer or the ZIP header in the backing store.
        return new Uint8Array(bytes);
      }
    };
    try {
      const {id,props} = parseState(value);
      const state = await resource('blockstates',id);
      check(state,'未找到方块状态资源，请加载包含此模型的模组。');
      if (!props.has('other') && hasQuarterSlabVariant(id,state.variants,props.get('type'))) {
        props.set('other','none');
      }
      const {parts,textures} = await preview(state,props,resource,warn);
      return {parts,textures,warnings:list()};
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

function placeholder(value) {
  const variants = Array.isArray(value) ? value : [value];
  return variants.length && variants.every(v => typeof v?.model === 'string' && /\/(blank|empty|invisible)$/.test(v.model));
}

// Prefer an exact selector, then one compatible with all supplied values.
// A bare catalog ID may have no explicit properties yet. Pick one consistent
// variant instead of overlaying mutually exclusive alternatives.
function selectParts(state,props,warn) {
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
    if (guessed) warn('方块属性不完整，按一个相容的变体预览。');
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
        const fallback = defaults.get(k) || (/^!?(true|false)$/.test(String(v)) ? 'false' : 'none');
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
  let elements;
  while (id) {
    check(!visited.has(id) && visited.size < 20,'模型父级循环或嵌套过深。');
    visited.add(id);
    if (!models.has(id)) {
      const data = await resource('models',id);
      models.set(id,data || primitive(id,warn));
    }
    const node = models.get(id);
    if (!node) {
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
  return {elements:elements || [],bindings};
}

function resolveTexture(ref,bindings) {
  for (let i=0; i<=32; i++) {
    if (typeof ref !== 'string' || ref.length > 864) return;
    if (!ref.startsWith('#')) return location(ref);
    ref = bindings.get(ref.slice(1));
  }
}
function element(box,bindings,required,warn) {
  check(vector(box?.from,3) && vector(box.to,3) && record(box.faces),'模型包含无效的方块坐标或面。');
  const faces = {}, result = {from:box.from,to:box.to,faces};
  if (box.rotation !== undefined) {
    const r = box.rotation;
    check(record(r) && vector(r.origin,3) && ['x','y','z'].includes(r.axis) &&
      Number.isFinite(r.angle) && Math.abs(r.angle) <= 360 &&
      (!r.rescale || Math.abs(Math.cos(r.angle*Math.PI/180)) > 1e-4),'模型部件的旋转参数无效。');
    result.rotation = {origin:r.origin,axis:r.axis,angle:r.angle};
    if (typeof r.rescale === 'boolean') result.rotation.rescale = r.rescale;
  }
  for (const side of directions) {
    const f = box.faces[side];
    if (!record(f)) continue;
    const texture = resolveTexture(f.texture,bindings);
    if (!texture) { warn('部分面的贴图引用缺失、无效或存在循环，已跳过这些面。'); continue; }
    required.add(texture);
    check(required.size <= MAX_TEXTURES,'此模型使用的贴图过多。');
    const face = faces[side] = {texture};
    if (f.uv !== undefined) {
      check(vector(f.uv,4),'模型的 UV 坐标无效。');
      face.uv = f.uv;
    }
    if (f.rotation !== undefined) face.rotation = angle(f.rotation);
    if (Number.isSafeInteger(f.tintindex)) face.tintindex = f.tintindex;
  }
  if (Object.keys(faces).length) return result;
}

async function preview(state,props,resource,warn) {
  const parts = [], models = new Map(), required = new Set(), textures = {};
  let count = 0;
  for (const {id,x,y,uvlock} of selectParts(state,props,warn)) {
    const model = await inherit(id,models,resource,warn);
    if (!model?.elements.length) continue;
    check((count += model.elements.length) <= MAX_ELEMENTS,'模型部件过多，已停止预览。');
    const elements = [];
    for (const box of model.elements) {
      const item = element(box,model.bindings,required,warn);
      if (item) elements.push(item);
    }
    if (elements.length) parts.push({x,y,uvlock,elements});
  }
  check(parts.length,'没有可展示的静态几何体。');
  let missing = 0, first;
  for (const id of required) {
    try {
      const png = await resource('textures',id);
      if (png) { textures[id] = png; continue; }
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
