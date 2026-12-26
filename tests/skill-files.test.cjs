'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {archive} = require('../world/test/fixtures.cjs');
const {readSkill,loadSkills,saveSkills} = require('../mcp/skill-files.cjs');

const LIMIT = 131072;
const store = 'map-studio-skills.json';
const body = '---\r\nname: 沿河道路\r\n---\r\n沿河布置步道。🌉\r\n[附件](scripts/check.cjs)\r\n[网址](https://example.invalid/)\r\n';

async function temp(t) {
  const root = path.resolve(os.tmpdir());
  const dir = await fs.mkdtemp(path.join(root,'mc-skill-'));
  t.after(async () => {
    assert.equal(path.dirname(dir),root);
    assert.match(path.basename(dir),/^mc-skill-[a-zA-Z0-9]{6}$/);
    assert.ok((await fs.lstat(dir)).isDirectory());
    await fs.rm(dir,{recursive:true,force:true,maxRetries:2});
  });
  return dir;
}

async function put(folder,name,bytes) {
  const file = path.join(folder,name);
  await fs.writeFile(file,bytes);
  return file;
}

test('UTF-8 BOM, original formatting, selected basenames and plain .skill files', async t => {
  const dir = await temp(t);
  for (const name of ['规划.MD','roads.skill']) {
    const file = await put(dir,name,'\ufeff'+body);
    assert.deepEqual(await readSkill(file),{source:name,text:body});
    assert.equal(await fs.readFile(file,'utf8'),'\ufeff'+body);
  }
  await assert.rejects(readSkill(await put(dir,'工程.mcs',body)),/请选择/);
  for (const file of ['https://example.invalid/SKILL.md','file:///SKILL.md','//remote/share/SKILL.md'])
    await assert.rejects(readSkill(file),/本地/);
});

test('a directory reads only SKILL.md and never opens a linked script or URL', async t => {
  const root = await temp(t), dir = path.join(root,'道路 01');
  await fs.mkdir(path.join(dir,'scripts'),{recursive:true});
  const script = await put(dir,'scripts/check.cjs','throw new Error("must not run")');
  await put(dir,'reference.md',Buffer.from([255]));
  await assert.rejects(readSkill(dir),/缺少 SKILL\.md/);
  const doc = await put(dir,'SKILL.md','\ufeff'+body);
  const open = fs.open;
  const opened = [];
  t.mock.method(fs,'open',async function(file,...args) {
    opened.push(file);
    return open(file,...args);
  });
  t.mock.method(globalThis,'fetch',() => assert.fail('unexpected network request'));
  assert.deepEqual(await readSkill(dir),{source:'道路 01',text:body});
  await assert.rejects(readSkill(script),/请选择/);
  assert.deepEqual(opened,[doc]);
  assert.deepEqual((await fs.readdir(dir)).sort(),['SKILL.md','reference.md','scripts']);
  assert.equal(await fs.readFile(script,'utf8'),'throw new Error("must not run")');
});

test('ZIP and .skill read one stored or deflated entry, with no extraction or processing of attachments', async t => {
  const dir = await temp(t);
  for (const [file,member,method] of [
    ['plain.zip','SKILL.md',0],['bundle.skill','房屋 设计/SKILL.md',8],['tools.ZIP','roads/skill.md',8]
  ]) {
    const zip = archive([
      ['scripts/check.cjs','throw new Error("must not run")',8,true],
      ['../escape.md','outside',0], [member,'\ufeff'+body,method],
      ['assets/huge.txt','a'.repeat(4*LIMIT),8,true]
    ], '技能包');
    const f = await put(dir,file,zip);
    assert.deepEqual(await readSkill(f),{source:file,text:body});
    assert.deepEqual(await fs.readFile(f),zip);
  }
  assert.deepEqual((await fs.readdir(dir)).sort(),['bundle.skill','plain.zip','tools.ZIP']);
});

test('rejects ambiguous SKILL.md, unsafe paths, nested folders, encrypted or corrupt ZIP data', async t => {
  const dir = await temp(t);
  const read = async bytes => readSkill(await put(dir,'sample.zip',bytes));
  for (const other of ['a/SKILL.md','SKILL.md','skill.md'])
    await assert.rejects(read(archive([['SKILL.md',body],[other,body]])),/多份/);
  await assert.rejects(read(archive([['a/SKILL.md',body],['另一个/SKILL.md',body]])),/多份/);
  for (const name of ['a/b/SKILL.md','../SKILL.md','/SKILL.md','folder\\SKILL.md','C:/SKILL.md'])
    await assert.rejects(read(archive([[name,body]])),/外层目录/);
  await assert.rejects(read(archive([['README.md',body]])),/未找到/);
  await assert.rejects(read(archive([['SKILL.md',body,8,true]])),/校验/);
  await assert.rejects(read(Buffer.from('not a zip')),/ZIP/);
  for (const variant of ['link','encrypted','name','size','method']) {
    const bytes = archive([['SKILL.md',body]]), central = bytes.readUInt32LE(bytes.length-6);
    if (variant === 'link') bytes.writeUInt32LE(0xa1ff0000,central+38);
    if (variant === 'encrypted') bytes.writeUInt16LE(1,central+8);
    if (variant === 'name') bytes[30] ^= 1;
    if (variant === 'method') bytes.writeUInt16LE(99,central+10);
    if (variant === 'size') {
      // A forged small size must not disable the output cap during inflation.
      bytes.writeUInt32LE(4,18);
      bytes.writeUInt32LE(4,central+24);
    }
    await assert.rejects(read(bytes));
  }
});

test('limits use bytes before decoding, including BOM and compressed input', async t => {
  const dir = await temp(t);
  const plain = async bytes => readSkill(await put(dir,'source.md',bytes));
  const exact = '路'.repeat(43690)+'ab';
  assert.equal(Buffer.byteLength(exact),LIMIT);
  assert.equal((await plain(exact)).text,exact);
  await assert.rejects(plain('\ufeff'+exact),/128 KiB/);
  await assert.rejects(plain(Buffer.from([0xc3,0x28])),/UTF-8/);
  await assert.rejects(plain('text\0binary'),/UTF-8/);
  const bad = archive([['SKILL.md','invalid',0]]);
  bad[38] = 0xff;
  const hash = require('../world/crc.cjs').crc32(bad.subarray(38,45));
  bad.writeUInt32LE(hash,14);
  bad.writeUInt32LE(hash,bad.readUInt32LE(bad.length-6)+16);
  await assert.rejects(readSkill(await put(dir,'encoding.skill',bad)),/UTF-8/);
  const zip = archive([['SKILL.md','x'.repeat(LIMIT+1)]]);
  await assert.rejects(readSkill(await put(dir,'huge.skill',zip)),/128 KiB/);
  const large = await put(dir,'too-large.zip','');
  await fs.truncate(large,16*1024*1024+1);
  await assert.rejects(readSkill(large),/16 MiB/);
});

test('library saves only raw documents, supports first run, snapshots, replaces and clears', async t => {
  const root = await temp(t), profile = path.join(root,'配置');
  const file = path.join(profile,store);
  assert.deepEqual(await loadSkills(profile),[]);
  const items = [body,'\ufeff原文\n\n','\t"保留"'];
  const original = items.slice();
  const saving = saveSkills(profile,items);
  items[0] = 'changed after save';
  assert.equal(await saving,undefined);
  assert.deepEqual(await fs.readdir(profile),[store]);
  assert.deepEqual(JSON.parse(await fs.readFile(file,'utf8')),original);
  assert.deepEqual(await loadSkills(profile),original);
  const full = Array.from({length:64},(_,i) => '第'+i+'份');
  await saveSkills(profile,full);
  assert.deepEqual(await loadSkills(profile),full);
  await saveSkills(profile,[]);
  assert.deepEqual(await loadSkills(profile),[]);
});

test('library validates count, types, Unicode, per-document and aggregate limits on save and load', async t => {
  const dir = await temp(t);
  const one = 'x'.repeat(LIMIT);
  await saveSkills(dir,[one]);
  for (const bad of [{items:[]},[null],['\ud800'],[one+'x'],Array(65).fill('x'),Array(33).fill(one)]) {
    await assert.rejects(saveSkills(dir,bad));
    assert.deepEqual(await loadSkills(dir),[one]);
    await put(dir,store,JSON.stringify(bad));
    await assert.rejects(loadSkills(dir));
    await saveSkills(dir,[one]);
  }
  await put(dir,store,Buffer.from([0xff]));
  await assert.rejects(loadSkills(dir),/UTF-8/);
  await put(dir,store,'[damaged');
  await assert.rejects(loadSkills(dir),/JSON/);
  assert.equal(await fs.readFile(path.join(dir,store),'utf8'),'[damaged');
});

test('low space or failed atomic rename leaves the old library intact and no temporary files', async t => {
  const dir = await temp(t);
  await saveSkills(dir,[body]);
  const low = t.mock.method(fs,'statfs',async () => ({bavail:1,bsize:4096}));
  await assert.rejects(saveSkills(dir,['new']),/磁盘空间不足/);
  low.mock.restore();
  const blocked = t.mock.method(fs,'rename',async (tmp,target) => {
    assert.equal(path.dirname(tmp),dir);
    assert.equal(target,path.join(dir,store));
    assert.deepEqual(await loadSkills(dir),[body]);
    assert.deepEqual(JSON.parse(await fs.readFile(tmp,'utf8')),['new']);
    throw Error('rename failed');
  });
  await assert.rejects(saveSkills(dir,['new']),/rename failed/);
  blocked.mock.restore();
  assert.deepEqual(await loadSkills(dir),[body]);
  assert.deepEqual(await fs.readdir(dir),[store]);
});

test('refuses link metadata and non-file library paths without requiring OS link privileges', async t => {
  const root = await temp(t), real = path.join(root,'real');
  await fs.mkdir(real);
  const doc = await put(real,'SKILL.md',body);
  const lstat = fs.lstat;
  let linked = real;
  const mock = t.mock.method(fs,'lstat',async (file,...args) => {
    const info = await lstat(file,...args);
    if (file === linked) info.isSymbolicLink = () => true;
    return info;
  });
  await assert.rejects(readSkill(real),/符号链接/);
  await assert.rejects(saveSkills(real,[body]),/配置目录无效/);
  await assert.rejects(loadSkills(real),/配置目录无效/);
  linked = doc;
  await assert.rejects(readSkill(real),{code:'NOT_FILE'});
  mock.mock.restore();
  assert.deepEqual(await fs.readdir(real),['SKILL.md']);
  await fs.mkdir(path.join(real,store));
  await assert.rejects(loadSkills(real));
  await assert.rejects(saveSkills(real,[]));
});
