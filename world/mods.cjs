'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const {openRead, fail} = require('./read.cjs');
const {centralDir, readJson} = require('./jar.cjs');
const {propertyPair} = require('./state-properties.cjs');
const {selectNameResource, displayName, extraKeywords, inferYuushya} = require('./mod-names.cjs');

const MAX_FILES = 2048;
const MAX_BLOCKS = 100000;
const MAX_TOTAL_JSON = 128 * 1024 * 1024;
const MAX_BLOCK_JSON = 512 * 1024;
const MAX_LANG_JSON = 4 * 1024 * 1024;
const MAX_WARNINGS = 24;

// Yuushya's horizontal quarter slabs have two independent layer selectors.
// The first "bottom" variant can fill two layers. Only default the inner
// selector when the JAR actually defines this combination.
function hasQuarterSlabVariant(id, variants, type = 'bottom') {
  return id.startsWith('yuushya:half_slab_') && variants != null &&
    (Object.hasOwn(variants,'type='+type+',other=none') ||
     Object.hasOwn(variants,'other=none,type='+type));
}

function placeholder(value) {
  const variants = Array.isArray(value) ? value : [value];
  return variants.length > 0 && variants.every(v => typeof v?.model === 'string' && /[:/](blank|empty|invisible)$/.test(v.model));
}

// A variant is a preview hint only. Never invent a combination of properties
// by merging mutually exclusive multipart selectors.
function suggestedState(id, resource) {
  const variants = resource.variants;
  if (!variants || typeof variants !== 'object' || Array.isArray(variants)) return undefined;
  if (Object.hasOwn(variants, '')) return id;
  if (hasQuarterSlabVariant(id,variants)) return id+'[other=none,type=bottom]';
  let best = Infinity, answer;
  for (const key of Object.keys(variants)) {
    if (!key || key.length > 1024) continue;
    const properties = key.split(',');
    const seen = new Set();
    // A multiblock's lower half may be an invisible placeholder. For a
    // catalog thumbnail prefer a real part, then the usual orientation.
    let penalty = placeholder(variants[key]) ? 1024 : 0;
    for (const pair of properties) {
      const match = propertyPair(pair);
      if (!match || seen.has(match[0])) { penalty = Infinity; break; }
      seen.add(match[0]);
      if (!['false','0','north','y','bottom','none','straight','lower'].includes(match[1])) ++penalty;
    }
    if (penalty < best) {
      best = penalty;
      answer = id + '[' + properties.sort().join(',') + ']';
      if (best === 0) break;
    }
  }
  return answer;
}

async function scanArchive(file, blocks, remaining, warn) {
  const {handle, stat} = await openRead(file);
  try {
    const {selected, at} = await centralDir(handle, stat.size, selectNameResource);
    const candidates = selected.filter(e => e.id);
    if (!candidates.length) return;
    let failed = 0, skipped = 0, duplicates = 0;
    const local = new Map();
    async function json(entry) {
      const cap = entry.lang ? MAX_LANG_JSON : MAX_BLOCK_JSON;
      if (entry.len > cap || entry.compressed > cap || entry.len > remaining.json) {
        ++skipped;
        return;
      }
      remaining.json -= entry.len;
      try {
        return await readJson(handle, entry, at);
      } catch {
        ++failed;
      }
    }
    let next = 0;
    async function addBlocks() {
      while (next < candidates.length) {
        const e = candidates[next++];
        if (blocks.has(e.id) || local.has(e.id)) {++duplicates;continue;}
        if (blocks.size + local.size >= MAX_BLOCKS) {++skipped;continue;}
        const block = {id:e.id};
        local.set(e.id, block);
        const resource = await json(e);
        if (!resource) {local.delete(e.id);continue;}
        const state = suggestedState(e.id, resource);
        if (state) block.defaultState = state;
      }
    }
    await Promise.all(Array.from({length:Math.min(candidates.length, 6)}, addBlocks));
    const groups = new Map();
    for (const b of local.values()) {
      const ns = b.id.slice(0, b.id.indexOf(':'));
      if (!groups.has(ns)) groups.set(ns, []);
      groups.get(ns).push(b);
    }
    let yuushyaZh;
    for (const locale of ['zh_cn','en_us']) {
      for (const e of selected) {
        if (e.lang !== locale) continue;
        const group = groups.get(e.name.split('/')[1]);
        if (!group || group.every(b => b.name)) continue;
        const lang = await json(e);
        if (e.name === 'assets/yuushya/lang/zh_cn.json') yuushyaZh ??= lang;
        if (lang) for (const b of group) {
          const translated = !b.name && displayName(lang, b.id);
          if (translated) {
            b.name = translated;
            b.source = locale;
          }
        }
      }
    }
    await inferYuushya(groups.get('yuushya'), yuushyaZh, selected, json);
    for (const [id, block] of local) {
      extraKeywords(block);
      blocks.set(id, block);
    }
    if (failed || skipped || duplicates) {
      warn(path.basename(file) + '：损坏或不支持的资源 ' + failed + '，超出预算 ' + skipped + '，重复项 ' + duplicates + '。');
    }
  } finally {
    await handle.close();
  }
}

async function scanMods(pathToJarOrFolder) {
  if (typeof pathToJarOrFolder !== 'string' || !path.isAbsolute(pathToJarOrFolder)) {
    fail('MOD_PATH', '请选择模组 JAR 或模组文件夹。');
  }
  const selected = await fs.realpath(pathToJarOrFolder);
  const stat = await fs.stat(selected);
  const warnings = [];
  let omitted = 0;
  const warn = message => {
    if (warnings.length < MAX_WARNINGS) warnings.push(message);
    else ++omitted;
  };
  let files;
  if (stat.isDirectory()) {
    files = (await fs.readdir(selected, {withFileTypes:true}))
      .filter(f => f.isFile() && /\.(jar|zip)$/i.test(f.name))
      .map(f => path.join(selected, f.name)).sort();
  } else {
    if (!stat.isFile() || !/\.(jar|zip)$/i.test(selected)) fail('MOD_FILE', '请选择 JAR、ZIP 或模组目录。');
    files = [selected];
  }
  if (!files.length) return {blocks:[], warnings:['目录中没有找到 JAR 或 ZIP 文件。']};
  if (files.length > MAX_FILES) warn('仅扫描前 ' + MAX_FILES + ' 个压缩包。');
  const remaining = {json:MAX_TOTAL_JSON};
  const entries = new Map();
  for (const file of files.slice(0, MAX_FILES)) {
    if (remaining.json <= 0 || entries.size >= MAX_BLOCKS) {warn('达到本次资源扫描上限。'); break;}
    try {
      await scanArchive(file, entries, remaining, warn);
    } catch (error) {
      warn(path.basename(file) + '：' + error.message);
    }
  }
  if (!entries.size) warn('未找到能够解析的方块状态资源。动态注册方块请导入配套模组导出的目录。');
  else warnings.unshift('静态扫描结果和变体仅供预览，实际 ID 和属性请用目标整合包的 Forge 方块目录核验。');
  if (omitted) warnings.push('另有 ' + omitted + ' 条提示。');
  const blocks = Array.from(entries.values()).sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  let inferred = 0, keywords = 0;
  for (const block of blocks) {
    if (block.inferred) ++inferred;
    if (block.aliases?.length) ++keywords;
  }
  const info = [];
  if (inferred) info.push(inferred + ' 项使用推导的中文检索名');
  if (keywords) info.push(keywords + ' 项保留原名并补充检索词');
  if (info.length) warnings.splice(1, 0, info.join('，') + '。推导内容仅用于搜索，不代表模组原译。');
  return {blocks, warnings};
}

module.exports = {scanMods, hasQuarterSlabVariant, placeholder};
