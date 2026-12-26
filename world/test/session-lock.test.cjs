'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs/promises');
const {temporary} = require('./fixtures.cjs');
const {withSessionLock} = require('../session-lock.cjs');

async function fixture(t) {
  const tmp = await temporary();
  t.after(()=>tmp.cleanup());
  const root = path.join(tmp.dir,'方域 世界 01');
  await fs.mkdir(root);
  return {root,file:path.join(root,'session.lock')};
}

test('lock refuses cancellation, non-files and linked markers before starting a helper',async t=>{
  const {root,file} = await fixture(t);
  const forbidden = ()=>assert.fail('must not run');
  await assert.rejects(withSessionLock(root,AbortSignal.abort(),forbidden),{name:'AbortError'});
  await fs.mkdir(file);
  await assert.rejects(withSessionLock(root,undefined,forbidden),{code:'BAD_PATH'});
  await fs.rmdir(file);
  const target = path.join(root,'level.dat');
  await fs.writeFile(target,'untouched');
  for (const link of [fs.link,fs.symlink]) {
    try { await link(target,file); } catch (e) {
      if (['EPERM','EACCES','ENOTSUP','ENOSYS'].includes(e.code)) continue;
      throw e;
    }
    await assert.rejects(withSessionLock(root,undefined,forbidden),{code:'BAD_PATH'});
    await fs.unlink(file);
    assert.equal(await fs.readFile(target,'utf8'),'untouched');
  }
});

test('no JDK fails closed and never launches a Java binary under the save',async t=>{
  const {root,file} = await fixture(t);
  const oldPath = process.env.PATH, oldHome = process.env.JAVA_HOME;
  t.after(()=>{
    if (oldPath === undefined) delete process.env.PATH; else process.env.PATH = oldPath;
    if (oldHome === undefined) delete process.env.JAVA_HOME; else process.env.JAVA_HOME = oldHome;
  });
  const bin = path.join(root,'bin');
  await fs.mkdir(bin);
  for (const name of ['java','javac']) {
    await fs.writeFile(path.join(bin,name+(process.platform==='win32'?'.exe':'')),'not a Java executable',{mode:0o700});
  }
  process.env.JAVA_HOME = root;
  process.env.PATH = [bin,'.'].join(path.delimiter);
  await assert.rejects(withSessionLock(root,undefined,()=>assert.fail('must not run')),{code:'JAVA_REQUIRED'});
  await assert.rejects(fs.stat(file),{code:'ENOENT'});
});

test('two independent JDK processes contend for the same lock and preserve the original marker',async t=>{
  const {root,file} = await fixture(t);
  const contents = Buffer.from('☃ existing marker');
  await fs.writeFile(file,contents);
  let previous;
  try {
    const result = await withSessionLock(root,undefined,async check=>{
      previous = check;
      check();
      await assert.rejects(withSessionLock(root,undefined,()=>assert.fail('second lock acquired')),{code:'WORLD_BUSY'});
      check();
      return 42;
    });
    assert.equal(result,42);
  } catch (error) {
    if (error.code === 'JAVA_REQUIRED') return t.skip('JDK 17 unavailable');
    throw error;
  }
  assert.throws(previous,{code:'SESSION_LOST'});
  assert.deepEqual(await fs.readFile(file),contents);
  await assert.rejects(withSessionLock(root,undefined,async check=>{
    check();
    throw Error('test callback failed');
  }),/test callback failed/);
  const late = new AbortController();
  const result = await withSessionLock(root,late.signal,async check=>{
    check();
    late.abort();
    return 'committed';
  });
  assert.equal(result,'committed');
  assert.deepEqual(await fs.readFile(file),contents);
});

async function expectBusy(root) {
  if (process.platform !== 'win32') {
    return assert.rejects(withSessionLock(root,undefined,()=>assert.fail('released too early')),{code:'WORLD_BUSY'});
  }
  const {Worker} = require('node:worker_threads');
  const {once} = require('node:events');
  const env = {};
  for (const key of ['PATH','JAVA_HOME','SystemRoot','WINDIR','TEMP','TMP']) {
    if (process.env[key]) env[key.toLowerCase()] = process.env[key];
  }
  const worker = new Worker(`
    const {workerData} = require('node:worker_threads');
    const {withSessionLock} = require(workerData.module);
    const assert = require('node:assert/strict');
    assert.rejects(withSessionLock(workerData.root,undefined,()=>assert.fail('released too early')),
      {code:'WORLD_BUSY'}).catch(error=>{throw error;});
  `,{eval:true,env,workerData:{root,module:require.resolve('../session-lock.cjs')}});
  assert.deepEqual(await once(worker,'exit'),[0]);
}

test('a new marker is left available and an abort keeps the OS lock through callback cleanup',async t=>{
  const {root,file} = await fixture(t);
  const ac = new AbortController();
  let checkAfterRelease;
  const run = withSessionLock(root,ac.signal,async (check,checkLock)=>{
    checkAfterRelease = checkLock;
    ac.abort();
    assert.throws(check,{name:'AbortError'});
    checkLock();
    await expectBusy(root);
    checkLock();
    check();
  });
  try { await run; assert.fail('cancellation was ignored'); }
  catch (error) {
    if (error.code === 'JAVA_REQUIRED') return t.skip('JDK 17 unavailable');
    assert.equal(error.name,'AbortError');
  }
  assert.throws(checkAfterRelease,{code:'SESSION_LOST'});
  assert.equal((await fs.stat(file)).size,0);
});
