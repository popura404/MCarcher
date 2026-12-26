'use strict';

// One length-prefixed UTF-8 JSON exchange per local IPC connection. Importing
// this file never starts a server or creates a profile.
const net = require('node:net');
const fs = require('node:fs/promises');
const {constants} = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {randomBytes, timingSafeEqual, createHash} = require('node:crypto');

const REQUEST = 512*1024, RESPONSE = 6*1024*1024, DEADLINE = 30000;
const WIN = process.platform === 'win32';
const FILE = 'map-studio-mcp.json';
const active = new Set();
const offline = '未连接到方域，请打开编辑器并在当前配置中启用 MCP。';
const occupied = '此工作目录的 MCP 桥已启用，请勿重复启动。';
const invalid = 'MCP 端点无效，请检查工作目录并重新启用连接。';
const abort = () => Object.assign(Error('MCP 请求已取消。'), {name:'AbortError',code:'ABORT_ERR'});
const timeout = () => Object.assign(Error('MCP 请求超时，已等待 30 秒。'),{code:'ETIMEDOUT'});
const object = v => v !== null && typeof v === 'object' && !Array.isArray(v) &&
  (Object.getPrototypeOf(v) === Object.prototype || Object.getPrototypeOf(v) === null);
const tokenOk = v => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v);
const validTool = (name,args) => typeof name === 'string' && /^[a-zA-Z0-9_./:-]{1,128}$/.test(name) &&
  !['constructor','prototype','__proto__'].includes(name) && object(args);

function defaultDir() {
  if (!process.env.MAP_STUDIO_PROFILE)
    throw Error('缺少 MAP_STUDIO_PROFILE，请使用方域编辑器的 MCP 连接设置。');
  return process.env.MAP_STUDIO_PROFILE;
}

function local(dir) {
  if (typeof dir !== 'string' || !path.isAbsolute(dir) || dir.includes('\0') ||
      /^[\\/]{2}/.test(dir) || (WIN && (!/^[a-z]:[\\/]/i.test(dir) || dir.slice(2).includes(':'))))
    throw Error('MCP 仅支持本机工作目录。');
  return dir;
}

async function profile(dir) {
  const root = path.resolve(local(dir));
  const stat = await fs.lstat(root);
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw Error(invalid);
  const folder = local(await fs.realpath(root));
  const key = WIN ? folder.toLowerCase() : folder;
  const {username,homedir,uid} = os.userInfo();
  // Bind discovery to this user/profile. The random token provides the
  // actual capability; never enable Node's readableAll/writableAll options.
  const scope = createHash('sha256').update(JSON.stringify([username,homedir,uid,key])).digest('hex').slice(0,20);
  const prefix = WIN ? '\\\\.\\pipe\\mc-map-studio-'+scope+'-' : path.join(folder,'.mcp-'+scope+'-');
  return {file:path.join(folder,FILE),prefix,key};
}

function same(a,b) {
  return a.ino === b.ino && a.dev === b.dev && a.birthtimeNs === b.birthtimeNs;
}

async function discover({file,prefix}) {
  const before = await fs.lstat(file,{bigint:true});
  if (!before.isFile() || before.isSymbolicLink() || before.size > 2048n ||
      (!WIN && (before.uid !== BigInt(process.getuid()) || (before.mode & 0o077n)))) throw Error(invalid);
  const fd = await fs.open(file,constants.O_RDONLY | (constants.O_NOFOLLOW || 0));
  try {
    const stat = await fd.stat({bigint:true});
    if (!same(stat,before) || stat.size !== before.size) throw Error(invalid);
    const buf = Buffer.alloc(2049);
    const {bytesRead} = await fd.read(buf,0,buf.length,0);
    if (BigInt(bytesRead) !== stat.size) throw Error(invalid);
    let info;
    try { info = JSON.parse(buf.toString('utf8',0,bytesRead)); }
    catch { throw Error(invalid); }
    // Never let endpoint JSON choose a TCP address, UNC path or arbitrary pipe.
    if (!object(info) || info.version !== 1 || !tokenOk(info.token) ||
        typeof info.pipe !== 'string' || !info.pipe.startsWith(prefix) ||
        !/^[a-f0-9]{40}$/.test(info.pipe.slice(prefix.length))) throw Error(invalid);
    return {pipe:info.pipe,token:info.token,stat};
  } finally { await fd.close(); }
}

async function removeOwned(profile,owner) {
  const current = await discover(profile).catch(() => null);
  if (!current || !same(current.stat,owner.stat) || owner.token !== current.token || owner.pipe !== current.pipe)
    return false;
  await fs.unlink(profile.file);
  return true;
}

// A probe sends neither a token nor a request. Treat congestion, a timeout
// and permissions failures as "possibly active", never as stale.
function stale(pipe) {
  return new Promise(resolve => {
    const socket = net.createConnection({path:pipe});
    const finish = value => { clearTimeout(timer); socket.destroy(); resolve(value); };
    const timer = setTimeout(() => finish(false),1000);
    socket.once('connect',() => finish(false));
    socket.once('error',e => finish(e.code === 'ENOENT' || e.code === 'ECONNREFUSED'));
  });
}

async function publish(p,owner) {
  const previous = await discover(p).catch(e => { if (e.code !== 'ENOENT') throw e; });
  if (previous && (!(await stale(previous.pipe)) || !(await removeOwned(p,previous)))) throw Error(occupied);
  const fd = await fs.open(p.file,'wx',0o600).catch(e => {
    if (e.code === 'EEXIST') throw Error(occupied);
    throw e;
  });
  try {
    owner.stat = await fd.stat({bigint:true});
    await fd.writeFile(JSON.stringify({version:1,pipe:owner.pipe,token:owner.token}));
  } catch (err) {
    const current = await fs.lstat(p.file,{bigint:true}).catch(() => null);
    if (owner.stat && current && same(current,owner.stat)) await fs.unlink(p.file).catch(() => {});
    throw err;
  } finally { await fd.close(); }
}

function frame(packet,limit) {
  let text;
  try { text = JSON.stringify(packet); }
  catch { throw Error('MCP 消息必须是可序列化的 JSON 对象。'); }
  const length = Buffer.byteLength(text);
  if (length > limit) throw Error(limit === REQUEST ? 'MCP 请求超过 512 KiB。' : 'MCP 响应超过 6 MiB。');
  const data = Buffer.allocUnsafe(4+length);
  data.writeUInt32BE(length);
  data.write(text,4);
  return data;
}

function receive(socket,limit,done) {
  let buf = Buffer.allocUnsafe(4), fill = 0, header = true, complete = false;
  socket.on('data',bytes => {
    if (complete) return socket.destroy();
    let i = 0;
    while (i < bytes.length) {
      const n = bytes.copy(buf,fill,i);
      i += n; fill += n;
      if (fill < buf.length) return;
      if (header) {
        const size = buf.readUInt32BE();
        if (size < 2 || size > limit) return socket.destroy();
        header = false;
        buf = Buffer.allocUnsafe(size);
        fill = 0;
      } else {
        if (i !== bytes.length) return socket.destroy();
        complete = true;
        let packet;
        try { packet = JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(buf)); }
        catch { return socket.destroy(); }
        if (!object(packet)) return socket.destroy();
        done(packet);
      }
    }
  });
}

function message(e) {
  const s = typeof e?.message === 'string' ? e.message : '';
  return s.split(/[\r\n]/,1)[0].slice(0,512).trim() || '编辑器无法处理本次请求。';
}

function serve(socket,token,handle,clients) {
  clients.add(socket);
  const controller = new AbortController();
  let inHandler = false;
  const timer = setTimeout(() => socket.destroy(),DEADLINE);
  socket.on('error',() => socket.destroy());
  socket.once('close',() => {
    clearTimeout(timer);
    clients.delete(socket);
    if (inHandler) controller.abort();
  });
  receive(socket,REQUEST,async request => {
    if (!tokenOk(request.token) || !timingSafeEqual(Buffer.from(request.token),token) ||
        !validTool(request.name,request.args)) return socket.destroy();
    let data;
    try {
      inHandler = true;
      const result = await handle(request.name,request.args,controller.signal);
      if (controller.signal.aborted) return;
      if (!object(result)) throw Error('编辑器必须返回一个 JSON 对象。');
      data = frame({ok:true,result},RESPONSE);
    } catch (err) {
      data = frame({ok:false,error:message(err)},RESPONSE);
    } finally { inHandler = false; }
    if (!socket.destroyed) socket.end(data);
  });
}

async function startBridge(dir,handle) {
  if (typeof handle !== 'function') throw Error('缺少 MCP 请求处理器。');
  const p = await profile(dir);
  if (active.has(p.key)) throw Error(occupied);
  active.add(p.key);
  const owner = {pipe:p.prefix+randomBytes(20).toString('hex'),token:randomBytes(32).toString('hex')};
  const token = Buffer.from(owner.token);
  const clients = new Set();
  let closing, retiring = false;
  const server = net.createServer(socket => {
    if (retiring) socket.destroy();
    else serve(socket,token,handle,clients);
  });
  server.maxConnections = 8;
  const close = () => closing ??= (async () => {
    retiring = true;
    for (const socket of clients) socket.destroy();
    try {
      // Stop publishing before giving up the pipe. A simultaneous starter
      // cannot mistake a still-owned endpoint for a stale one during close.
      if (owner.stat) await removeOwned(p,owner);
    } finally {
      await new Promise(resolve => server.close(resolve));
      active.delete(p.key);
    }
  })();
  try {
    await new Promise((resolve,reject) => {
      server.once('error',reject);
      server.listen({path:owner.pipe,exclusive:true,readableAll:false,writableAll:false},() => {
        server.off('error',reject);
        resolve();
      });
    });
    server.on('error',() => { close().catch(() => {}); });
    if (!WIN) await fs.chmod(owner.pipe,0o600);
    await publish(p,owner);
    return {close};
  } catch (err) {
    await close();
    throw err;
  }
}

async function call(name,args,signal,dir=defaultDir()) {
  if (signal?.aborted) throw abort();
  if (signal != null && (typeof signal.addEventListener !== 'function' ||
      typeof signal.removeEventListener !== 'function')) throw Error('MCP 取消信号无效。');
  if (!validTool(name,args)) throw Error('请提供有效的 MCP 工具名与参数对象。');
  return new Promise((resolve,reject) => {
    let socket, finished = false;
    const finish = (error,result) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort',cancel);
      socket?.destroy();
      if (error) reject(error);
      else resolve(result);
    };
    const cancel = () => finish(abort());
    const timer = setTimeout(() => finish(timeout()),DEADLINE);
    signal?.addEventListener('abort',cancel,{once:true});
    profile(dir).then(discover).then(({pipe,token}) => {
      if (finished) return;
      const data = frame({token,name,args},REQUEST);
      socket = net.createConnection({path:pipe});
      socket.once('connect',() => socket.write(data));
      socket.on('error',() => finish(Error(offline)));
      socket.once('close',() => finish(Error('MCP 连接已断开。')));
      receive(socket,RESPONSE,reply => {
        if (reply.ok === true && object(reply.result)) finish(null,reply.result);
        else if (reply.ok === false && typeof reply.error === 'string') finish(Error(message({message:reply.error})));
        else finish(Error('MCP 响应无效。'));
      });
    }).catch(e => finish(e.code ? Error(offline) : e));
  });
}

module.exports = {startBridge,call,defaultDir};
