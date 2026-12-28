'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const {once} = require('node:events');
const {promisify} = require('node:util');
const {execFile} = require('node:child_process');
const {startBridge,call,defaultDir} = require('../mcp/pipe.cjs');
const {connectionSettings} = require('../mcp/config.cjs');
const executable = require.resolve('../mcp/pipe.cjs');
const file = dir => path.join(dir,'map-studio-mcp.json');
const endpoint = async dir => JSON.parse(await fs.readFile(file(dir),'utf8'));

async function temp(t) {
  const root = path.resolve(os.tmpdir());
  const dir = await fs.mkdtemp(path.join(root,'studio-pipe-'));
  const opened = [];
  t.after(async () => {
    for (const bridge of opened) await bridge.close();
    assert.equal(path.dirname(dir),root);
    assert.match(path.basename(dir),/^studio-pipe-[a-zA-Z0-9]{6}$/);
    assert.ok((await fs.lstat(dir)).isDirectory());
    await fs.rm(dir,{recursive:true,force:true,maxRetries:3});
  });
  return {
    dir,
    async start(fn) {
      const bridge = await startBridge(dir,fn);
      opened.push(bridge);
      return bridge;
    },
    send:(name,args={},signal) => call(name,args,signal,dir)
  };
}

test('disabled by default, one bridge per profile, concurrent exchanges and idempotent close',async t => {
  const {dir,start,send} = await temp(t);
  await assert.rejects(send('context'),/启用/);
  assert.deepEqual(await fs.readdir(dir),[]);
  const signals = [];
  const bridge = await start(async (name,args,signal) => {
    signals.push(signal);
    return {name,args};
  });
  const info = await endpoint(dir);
  assert.match(info.token,/^[0-9a-f]{64}$/);
  if (process.platform === 'win32') assert.ok(info.pipe.startsWith('\\\\.\\pipe\\mc-map-studio-'));
  await assert.rejects(start(async () => ({})),/重复/);
  const names = ['context','mapstudio_preview','building.add','plan-3'];
  const results = await Promise.all(names.map((name,i) => send(name,{i,words:'道路🌉\n第一段'})));
  for (let i = 0; i < names.length; i++)
    assert.deepEqual(results[i],{name:names[i],args:{i,words:'道路🌉\n第一段'}});
  await Promise.all([bridge.close(),bridge.close()]);
  assert.ok(signals.every(s => !s.aborted));
  assert.deepEqual(await fs.readdir(dir),[]);
  await assert.rejects(send('context'),/启用/);
});

test('an independent Node client discovers the same profile and cannot start a second listener',async t => {
  const {dir,start} = await temp(t);
  let requests = 0;
  await start(async (name,args) => { requests++; return {name,origin:args.pid}; });
  const script = [
    "const {startBridge,call,defaultDir}=require(process.argv[1]);",
    "(async()=>{",
    "const result=await call('scene',{pid:process.pid});",
    "let duplicate=false;",
    "try {const bridge=await startBridge(defaultDir(),async()=>({}));await bridge.close()}",
    "catch(e){duplicate=e.message.includes('重复')}",
    "console.log(JSON.stringify({result,duplicate}))",
    "})().catch(e=>{console.error(e.message);process.exitCode=1})"
  ].join('\n');
  const child = await promisify(execFile)(process.execPath,['-e',script,executable],{
    env:{...process.env,MAP_STUDIO_PROFILE:dir},windowsHide:true,timeout:8000
  });
  const {result,duplicate} = JSON.parse(child.stdout);
  assert.equal(result.name,'scene');
  assert.notEqual(result.origin,process.pid);
  assert.equal(duplicate,true);
  assert.equal(requests,1);
  if (!process.env.MAP_STUDIO_PROFILE) assert.throws(defaultDir,/MAP_STUDIO_PROFILE/);
});

async function editorRpc(dir,...requests) {
  const settings = connectionSettings(require.resolve('../mcp/editor.cjs'),dir);
  const {args,env} = JSON.parse(settings.json).mcpServers['map-studio'];
  const run = promisify(execFile)(process.execPath,args,{
    cwd:os.tmpdir(),env:{...process.env,...env},windowsHide:true,timeout:8000
  });
  const messages = [['initialize',{protocolVersion:'2025-11-25'}],...requests];
  run.child.stdin.end(messages.map(([method,params],id) =>
    JSON.stringify({jsonrpc:'2.0',id,method,params})+'\n').join(''));
  const {stdout,stderr} = await run;
  assert.equal(stderr,'');
  const replies = stdout.trim().split('\n').map(line => JSON.parse(line));
  assert.equal(replies.length,messages.length);
  return replies.sort((a,b) => a.id-b.id);
}

test('editor stdio offers review tools offline without exposing the independent writing session',async t => {
  const {dir} = await temp(t);
  const [hello,list,status,blocked] = await editorRpc(dir,
    ['tools/list'],['tools/call',{name:'studio_status'}],['tools/call',{name:'apply_design'}]);
  assert.equal(hello.result.serverInfo.name,'mcarcher-editor');
  assert.equal(hello.result.serverInfo.version,require('../desktop/package.json').version);
  assert.match(hello.result.instructions,/submit_design/);
  assert.doesNotMatch(hello.result.instructions,/apply_design/);
  assert.equal(list.result.tools.length,21);
  assert(!list.result.tools.some(t=>t.name==='check_road_lesson'));
  const district=list.result.tools.find(t=>t.name==='inspect_district');
  assert.ok(district.annotations.readOnlyHint&&!district.annotations.destructiveHint);
  assert.equal(district.inputSchema.properties.planId,undefined);
  assert.deepEqual(list.result.tools.filter(t => !t.annotations.readOnlyHint).map(t => t.name),['submit_design','submit_district','submit_terrain','submit_network']);
  assert.equal(status.result.isError,true);
  assert.match(status.result.content[0].text,/启用/);
  assert.equal(blocked.error.code,-32602);
  assert.deepEqual(await fs.readdir(dir),[]);
});

test('editor stdio validates proposals before sending to the shared profile and returns review receipts',async t => {
  const {dir,start} = await temp(t);
  const seen = [];
  await start(async (name,args) => {
    seen.push({name,args});
    return {proposalId:'p1',status:'pending'};
  });
  const draft = {revision:'draft-1',title:'滨河大道',operations:[{type:'road.add',points:[[0,64,0],[20,64,0]]}]};
  const [,bad,proposed] = await editorRpc(dir,
    ['tools/call',{name:'submit_design',arguments:{...draft,apply:true}}],
    ['tools/call',{name:'submit_design',arguments:draft}]);
  assert.equal(bad.result.isError,true);
  assert.deepEqual(seen,[{name:'submit_design',args:draft}]);
  assert.deepEqual(proposed.result.structuredContent,{proposalId:'p1',status:'pending'});
});

test('a verified stale endpoint can be reclaimed; close cannot delete a replacement or another profile',async t => {
  const a = await temp(t), b = await temp(t);
  const first = await a.start(async () => ({first:true}));
  const old = await endpoint(a.dir);
  await first.close();
  await fs.writeFile(file(a.dir),JSON.stringify(old),{mode:0o600});
  const second = await a.start(async () => ({second:true}));
  const fresh = await endpoint(a.dir);
  assert.notEqual(fresh.token,old.token);
  assert.notEqual(fresh.pipe,old.pipe);
  assert.deepEqual(await a.send('ping'),{second:true});
  await b.start(async () => ({different:true}));
  const replacement = JSON.stringify(await endpoint(b.dir));
  await fs.writeFile(file(a.dir),replacement);
  await assert.rejects(a.send('ping'),/端点无效/);
  await second.close();
  assert.equal(await fs.readFile(file(a.dir),'utf8'),replacement);
  assert.deepEqual(await b.send('ping'),{different:true});
});

test('close leaves an independently recreated file even when its JSON is identical',async t => {
  const {dir,start} = await temp(t);
  const bridge = await start(async () => ({}));
  const prev = await fs.readFile(file(dir));
  const newFile = path.join(dir,'replacement');
  await fs.writeFile(newFile,prev,{flag:'wx',mode:0o600});
  await fs.rename(newFile,file(dir));
  await bridge.close();
  assert.deepEqual(await fs.readFile(file(dir)),prev);
});

test('malformed, oversized, UNC and foreign pipe endpoints fail before any client connection',async t => {
  const {dir,start,send} = await temp(t);
  const bridge = await start(async () => ({}));
  const meta = await endpoint(dir);
  await bridge.close();
  const connect = t.mock.method(net,'createConnection',() => assert.fail('invalid endpoint must never connect'));
  for (const value of [
    '{','null','x'.repeat(2049),JSON.stringify({...meta,token:'bad'}),
    ...['\\\\example.invalid\\pipe\\mc-map-studio-test','\\\\.\\pipe\\other','127.0.0.1:4321',
      meta.pipe+'/../other',meta.pipe+'\0',{},123].map(pipe => JSON.stringify({...meta,pipe}))
  ]) {
    await fs.writeFile(file(dir),value,{mode:0o600});
    await assert.rejects(send('context'),/端点无效/);
    await assert.rejects(start(async () => ({})),/端点无效/);
    assert.equal(await fs.readFile(file(dir),'utf8'),value);
  }
  await assert.rejects(call('info',{},null,'\\\\remote\\profile'),/本机/);
  assert.equal(connect.mock.calls.length,0);
  connect.mock.restore();
});

function packet(value) {
  const text = Buffer.isBuffer(value) ? value : Buffer.from(JSON.stringify(value));
  const length = Buffer.alloc(4);
  length.writeUInt32BE(text.length);
  return Buffer.concat([length,text]);
}

async function raw(pipe,data) {
  const socket = net.createConnection({path:pipe});
  socket.setTimeout(2500,() => socket.destroy(Error('raw timeout')));
  const output = [];
  socket.on('data',b => output.push(b));
  await once(socket,'connect');
  const close = once(socket,'close');
  socket.write(data);
  await close.catch(e => { if (e.code !== 'ECONNRESET') throw e; });
  return Buffer.concat(output);
}

test('unauthenticated, over-limit, invalid UTF-8 and ambiguous frames never dispatch',async t => {
  const {dir,start,send} = await temp(t);
  let count = 0;
  await start(async () => ({count:++count}));
  const {token,pipe} = await endpoint(dir);
  const valid = {token,name:'context',args:{}};
  const huge = Buffer.alloc(4);
  huge.writeUInt32BE(512*1024+1);
  for (const data of [
    packet({...valid,token:'0'.repeat(64)}),packet({...valid,args:null}),packet({...valid,args:[]}),
    packet({...valid,name:'bad tool'}),packet([]),packet('text'),packet(Buffer.from([0xff,0xff])),
    packet(Buffer.from('invalid JSON')),huge,Buffer.alloc(4),Buffer.concat([packet(valid),packet(valid)])
  ]) assert.equal((await raw(pipe,data)).length,0);
  assert.equal(count,0);
  assert.deepEqual(await send('context'),{count:1});
});

test('strict object envelopes, UTF-8 byte budgets, multi-chunk transfers and sanitized errors',async t => {
  const {send,start} = await temp(t);
  let calls = 0;
  await start(async (name,args) => {
    calls++;
    if (name === 'error') throw Error('需要先载入工程\n    at private:13:5');
    if (name === 'bad') return [];
    if (name === 'oversize') return {v:'x'.repeat(6*1024*1024)};
    if (name === 'circular') { const o = {}; o.self = o; return o; }
    return {large:args.word?.repeat(3)};
  });
  await assert.rejects(send('context',[]),/参数对象/);
  await assert.rejects(send('context',null),/参数对象/);
  await assert.rejects(send('',{}),/工具名/);
  await assert.rejects(send('context',{word:'桥'.repeat(175000)}),/512 KiB/);
  await assert.rejects(send('context',{big:1n}),/序列化/);
  assert.equal(calls,0);
  const word = '路'.repeat(160000);
  assert.deepEqual(await send('echo',{word}),{large:word.repeat(3)});
  await assert.rejects(send('bad'),/JSON 对象/);
  await assert.rejects(send('circular'),/序列化/);
  await assert.rejects(send('oversize'),/6 MiB/);
  await assert.rejects(send('error'),{message:'需要先载入工程'});
  assert.equal(calls,5);
});

test('abort before dispatch, during dispatch and bridge shutdown release connections', {timeout:5000},async t => {
  const {start,send} = await temp(t);
  const ready = Promise.withResolvers(), stopped = Promise.withResolvers();
  let count = 0;
  const bridge = await start(async (name,args,signal) => {
    count++;
    if (name === 'wait') {
      const finished = new Promise(resolve => signal.addEventListener('abort',resolve,{once:true}));
      ready.resolve();
      await finished;
      stopped.resolve();
    }
    return {};
  });
  await assert.rejects(send('info',{},AbortSignal.abort()),{name:'AbortError'});
  assert.equal(count,0);
  const cancel = new AbortController();
  const request = assert.rejects(send('wait',{},cancel.signal),{name:'AbortError'});
  await ready.promise;
  cancel.abort();
  await request;
  await stopped.promise;
  assert.equal(count,1);
  assert.deepEqual(await send('info'),{});
  const pending = assert.rejects(send('wait'),/断开|未连接/);
  while (count < 3) await new Promise(resolve => setImmediate(resolve));
  await bridge.close();
  await pending;
});

test('client has a 30 second absolute deadline and detaches the abandoned handler', {timeout:5000},async t => {
  const {start,send} = await temp(t);
  const cancelled = Promise.withResolvers();
  const ready = Promise.withResolvers();
  await start(async (name,args,signal) => {
    ready.resolve();
    await new Promise(resolve => signal.addEventListener('abort',resolve,{once:true}));
    cancelled.resolve();
    return {};
  });
  const real = setTimeout;
  let expire;
  const fast = t.mock.method(globalThis,'setTimeout',(fn,ms,...args) => {
    if (ms === 30000 && !expire) expire = fn;
    return real(fn,ms,...args);
  });
  const request = assert.rejects(send('wait'),{code:'ETIMEDOUT'});
  await ready.promise;
  assert.equal(typeof expire,'function');
  expire();
  await request;
  await cancelled.promise;
  fast.mock.restore();
});
