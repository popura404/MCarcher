'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const {randomUUID} = require('node:crypto');
const {openRead, readAt, unpack} = require('../world/read.cjs');
const {crc32} = require('../world/crc.cjs');

const KiB = 1024, MiB = 1024*KiB;
const MAX_DOCUMENT = 128*KiB, MAX_ZIP = 16*MiB;
const MAX_TOTAL = 4*MiB, MAX_JSON = 8*MiB, RESERVE = 16*MiB;
const LIBRARY = 'map-studio-skills.json';

function localPath(input) {
  if (typeof input !== 'string' || !input || input.includes('\0') || /^[\\/]{2}/.test(input) ||
      input.slice(path.parse(input).root.length).includes(':')) throw Error('请选择本地 Skill 文件或目录');
  return path.resolve(input);
}

function utf8(bytes) {
  // A leading UTF-8 BOM is removed. Preserve line endings and all other text.
  try { return new TextDecoder('utf-8', {fatal:true}).decode(bytes); }
  catch { throw Error('Skill 文档需要有效的 UTF-8 编码'); }
}

function validateDocument(text) {
  if (typeof text !== 'string' || text.includes('\0') || /[\ud800-\udfff]/u.test(text))
    throw Error('Skill 必须是有效的 UTF-8 文本');
  const bytes = Buffer.byteLength(text);
  if (bytes > MAX_DOCUMENT) throw Error('单份 Skill 文档不能超过 128 KiB');
  return bytes;
}

function documents(items) {
  if (!Array.isArray(items) || items.length > 64) throw Error('Skill 文档数组最多可保存 64 份');
  const result = [];
  let total = 0;
  for (let i = 0; i < items.length; i++) {
    const text = items[i];
    total += validateDocument(text);
    if (total > MAX_TOTAL) throw Error('Skill 文档合计不能超过 4 MiB');
    result.push(text);
  }
  return result;
}

function checkZip(ok) {
  if (!ok) throw Error('Skill ZIP 目录、压缩方式或内容校验无效');
}

// Unlike game asset IDs, a Skill's wrapper folder may contain spaces and
// Unicode. Read standard single-disk ZIP metadata and one member by offset.
// No entry name is ever joined to a filesystem path.
async function zipDocument(file, size) {
  checkZip(size >= 22);
  let end = size - 22, trailer = await readAt(file, end, 22);
  if (trailer.readUInt32LE(0) !== 0x06054b50 || trailer.readUInt16LE(20) !== 0) {
    const start = Math.max(0, size-65557);
    const tail = await readAt(file, start, size-start);
    let i = tail.length-22;
    while (i >= 0 && (tail.readUInt32LE(i) !== 0x06054b50 ||
      i+22+tail.readUInt16LE(i+20) !== tail.length)) i--;
    checkZip(i >= 0);
    end = start+i;
    trailer = tail.subarray(i);
  }
  const count = trailer.readUInt16LE(10), length = trailer.readUInt32LE(12), at = trailer.readUInt32LE(16);
  checkZip(trailer.readUInt32LE(4) === 0 && trailer.readUInt16LE(8) === count &&
    count <= 4096 && length >= 46*count && length <= 2*MiB && at+length === end);
  const dir = await readAt(file, at, length);
  let p = 0, entry;
  for (let i = 0; i < count; i++) {
    checkZip(p+46 <= length && dir.readUInt32LE(p) === 0x02014b50);
    const nameEnd = p+46+dir.readUInt16LE(p+28);
    const next = nameEnd + dir.readUInt16LE(p+30) + dir.readUInt16LE(p+32);
    checkZip(next <= length);
    const name = dir.subarray(p+46, nameEnd);
    if (/(?:^|[\\/])skill\.md$/i.test(name.toString('latin1'))) {
      const member = utf8(name);
      if (!/^(?:[^/\\:\x00-\x1f]+\/)?skill\.md$/i.test(member) || /^\.\.?\//.test(member))
        throw Error('SKILL.md 应位于 ZIP 根目录或单个外层目录中');
      if (entry) throw Error('压缩包中有多份 SKILL.md，请只保留一份');
      const attrs = dir.readUInt32LE(p+38), type = attrs >>> 28;
      checkZip(!(attrs & 16) && (!type || type === 8) && dir.readUInt16LE(p+34) === 0);
      entry = {name, offset:dir.readUInt32LE(p+42), flags:dir.readUInt16LE(p+8),
        method:dir.readUInt16LE(p+10), hash:dir.readUInt32LE(p+16),
        packed:dir.readUInt32LE(p+20), bytes:dir.readUInt32LE(p+24)};
    }
    p = next;
  }
  checkZip(p === length);
  if (!entry) throw Error('压缩包中未找到 SKILL.md');
  const {name, offset, flags, method, hash, packed, bytes} = entry;
  if (bytes > MAX_DOCUMENT) throw Error('单份 Skill 文档不能超过 128 KiB');
  checkZip(!(flags & ~0x080e) && (method === 0 || method === 8) &&
    packed <= MAX_DOCUMENT+64*KiB && offset+30 <= at);
  const local = await readAt(file, offset, 30);
  const dataAt = offset+30+name.length+local.readUInt16LE(28);
  checkZip(local.readUInt32LE(0) === 0x04034b50 && local.readUInt16LE(6) === flags &&
    local.readUInt16LE(8) === method && local.readUInt16LE(26) === name.length && dataAt+packed <= at);
  if (!(flags & 8)) checkZip(local.readUInt32LE(14) === hash &&
    local.readUInt32LE(18) === packed && local.readUInt32LE(22) === bytes);
  checkZip((await readAt(file, offset+30, name.length)).equals(name));
  const data = await readAt(file, dataAt, packed);
  const raw = method === 8 ? await unpack(8, data, Math.max(bytes,1)) : data;
  checkZip(raw.length === bytes && crc32(raw) === hash);
  return raw;
}

async function readSkill(fileOrFolder) {
  const selected = localPath(fileOrFolder);
  const info = await fs.lstat(selected);
  if (info.isSymbolicLink()) throw Error('请选择实际文件或目录，不支持符号链接');
  const file = info.isDirectory() ? path.join(selected, 'SKILL.md') : selected;
  const ext = path.extname(file).toLowerCase();
  if (!['.md','.skill','.zip'].includes(ext)) throw Error('请选择 .md、.skill、.zip 或包含 SKILL.md 的目录');
  const {handle,stat} = await openRead(file).catch(error => {
    if (error.code === 'ENOENT' && info.isDirectory()) throw Error('所选目录缺少 SKILL.md');
    throw error;
  });
  try {
    if (ext !== '.md' && stat.size > MAX_ZIP) throw Error('Skill 压缩包不能超过 16 MiB');
    const zipped = ext === '.zip' || (ext === '.skill' && stat.size >= 4 &&
      (await readAt(handle, 0, 4)).readUInt32LE(0) === 0x04034b50);
    if (!zipped && stat.size > MAX_DOCUMENT) throw Error('单份 Skill 文档不能超过 128 KiB');
    const text = utf8(zipped ? await zipDocument(handle,stat.size) : await readAt(handle,0,stat.size));
    validateDocument(text);
    return {text,source:path.basename(selected)};
  } finally { await handle.close(); }
}

async function libraryPath(userData, create) {
  const folder = localPath(userData);
  if (create) await fs.mkdir(folder,{recursive:true});
  const info = await fs.lstat(folder);
  if (!info.isDirectory() || info.isSymbolicLink()) throw Error('Skill 配置目录无效');
  const file = path.join(folder,LIBRARY);
  const stat = await fs.lstat(file).catch(e => { if (e.code !== 'ENOENT') throw e; });
  if (stat && (!stat.isFile() || stat.isSymbolicLink())) throw Error('Skill 配置文件必须为普通文件');
  return file;
}

async function loadSkills(userData) {
  let opened;
  try { opened = await openRead(await libraryPath(userData,false),MAX_JSON); }
  catch (e) { if (e.code === 'ENOENT') return []; throw e; }
  const {handle,stat} = opened;
  try {
    const text = utf8(await readAt(handle,0,stat.size));
    let items;
    try { items = JSON.parse(text); }
    catch { throw Error('Skill 配置文件不是有效的 JSON 数组'); }
    return documents(items);
  } finally { await handle.close(); }
}

async function saveSkills(userData,items) {
  // Validate and snapshot before the first await. The store never includes
  // source paths, executable hooks or UI state.
  const data = Buffer.from(JSON.stringify(documents(items)));
  if (data.length > MAX_JSON) throw Error('Skill 配置文件编码后不能超过 8 MiB');
  const file = await libraryPath(userData,true);
  const {bavail,bsize} = await fs.statfs(path.dirname(file));
  if (!(bsize > 0 && bavail*bsize >= Math.ceil(data.length/bsize)*bsize + RESERVE))
    throw Error('磁盘空间不足，保存 Skill 需要额外预留 16 MiB');
  const tmp = file+'.'+randomUUID()+'.tmp';
  const handle = await fs.open(tmp,'wx',0o600);
  try {
    try { await handle.writeFile(data); await handle.sync(); }
    finally { await handle.close(); }
    await fs.rename(tmp,file);
  } catch (err) {
    await fs.unlink(tmp).catch(() => {});
    throw err;
  }
}

module.exports = {readSkill, loadSkills, saveSkills};
