'use strict';

const fs = require('node:fs');
const path = require('node:path');
const {spawn} = require('node:child_process');
const {WorldReadError, fail} = require('./read.cjs');
const win = process.platform === 'win32';
const inside = (dir,file) => {
  const rel = path.relative(dir,file);
  return rel !== '..' && !rel.startsWith('..'+path.sep) && !path.isAbsolute(rel);
};
const same = (a,b) => a.dev === b.dev && a.ino === b.ino;
const noJDK = '原地操作需要本机 JDK 17 或更新版本，请设置 JAVA_HOME 或 PATH。';

// Windows worker_threads receive a case-sensitive copy of the environment.
// Resolve the permitted keys without inheriting JVM flags or CLASSPATH.
function javaEnvironment() {
  const env = Object.create(null);
  const allowed = new Set(['PATH','JAVA_HOME','SYSTEMROOT','WINDIR','TEMP','TMP','TMPDIR','HOME','LANG','LC_ALL','LC_CTYPE']);
  for (const key of Object.keys(process.env)) {
    const name = win ? key.toUpperCase() : key;
    if (allowed.has(name)) env[name] = process.env[key];
  }
  return env;
}

// Never leave executable resolution to the shell or the Windows implicit
// working-directory lookup. A direct java.exe avoids Oracle's javapath shim.
async function javaBinary(root,env) {
  const ext = win ? '.exe' : '';
  const dirs = (env.PATH || '').split(path.delimiter);
  if (win && dirs.some(d=>/\\Oracle\\Java\\javapath[\\"]?$/i.test(d))) {
    dirs.unshift('C:\\Program Files\\Java\\jdk-17\\bin');
  }
  if (env.JAVA_HOME) dirs.unshift(path.join(env.JAVA_HOME,'bin'));
  const cwd = await fs.promises.realpath(process.cwd());
  const unsafe = file => inside(root,file) || path.dirname(file) === cwd ||
    (cwd !== path.parse(cwd).root && inside(cwd,file));
  for (const entry of dirs) {
    const dir = entry.replace(/^"(.*)"$/,'$1');
    if (!path.isAbsolute(dir) || win && !/^[A-Z]:[\\/]/i.test(dir)) continue;
    const candidate = path.join(dir,'java'+ext);
    if (unsafe(candidate)) continue;
    try {
      const file = await fs.promises.realpath(candidate);
      if (unsafe(file)) continue;
      const bin = path.dirname(file);
      await fs.promises.access(file,fs.constants.X_OK);
      await fs.promises.access(path.join(bin,'javac'+ext),fs.constants.X_OK);
      const release = await fs.promises.readFile(path.join(bin,'..','release'),'utf8').catch(()=>'');
      const major = /^JAVA_VERSION="(\d+)/m.exec(release);
      if (major && Number(major[1]) < 17) continue;
      return file;
    } catch { /* Try the next absolute JDK bin directory. */ }
  }
  fail('JAVA_REQUIRED',noJDK);
}

function lockStat(file, optional=false) {
  const s = fs.lstatSync(file,{bigint:true,throwIfNoEntry:false});
  if (!s && optional) return;
  if (!s?.isFile() || s.nlink !== 1n) fail('BAD_PATH','session.lock 必须是存档内的普通文件，不能是链接。');
  return s;
}

async function withSessionLock(root,signal,work) {
  signal?.throwIfAborted();
  if (!path.isAbsolute(root)) fail('BAD_PATH','请选择存档的绝对路径。');
  const dir = await fs.promises.realpath(root);
  const owner = await fs.promises.lstat(root,{bigint:true});
  if (!owner.isDirectory() || path.relative(root,dir)) fail('BAD_PATH','存档目录不能经过链接。');
  const file = path.join(dir,'session.lock'), before = lockStat(file,true);
  const env = javaEnvironment();
  const java = await javaBinary(dir,env);
  const helper = path.resolve(__dirname,'..','world','SessionLock.java');
  if (inside(dir,helper) || !(await fs.promises.lstat(helper)).isFile()) fail('BAD_PATH','会话锁辅助程序路径无效。');
  const bin = path.dirname(java);
  env.PATH = bin;
  delete env.JAVA_HOME;
  signal?.throwIfAborted();
  const child = spawn(java,[
    '-Xms8m','-Xmx64m','-XX:+UseSerialGC','-XX:-UsePerfData','-Dfile.encoding=UTF-8',
    '--class-path',bin,'--source','17',helper
  ],{cwd:bin,windowsHide:true,env,stdio:['pipe','pipe','ignore']});
  let lost = false, timer, abort;
  const closed = new Promise(resolve=>child.once('close',()=>{lost=true;resolve();}));
  const acquire = new Promise((resolve,reject)=>{
    const failed = () => {
      lost = true;
      reject(new WorldReadError('SESSION_LOCK','无法锁定存档，请确认游戏已关闭、目录可写并已安装 JDK 17。'));
    };
    child.on('error',failed);
    child.stdin.on('error',failed);
    child.stdout.on('error',failed);
    child.stdout.once('end',failed);
    closed.then(failed);
    let message = '';
    child.stdout.setEncoding('ascii');
    child.stdout.on('data',part=>{
      message += part;
      if (message.length > 32) return failed();
      if (!message.includes('\n')) return;
      if (message.trim() === 'LOCKED') resolve();
      else if (message.trim() === 'BUSY') reject(new WorldReadError('WORLD_BUSY','存档正由游戏或其他程序使用，请保存退出后重试。'));
      else failed();
    });
    // A closed parent pipe automatically frees the Java lock on process exit.
    child.stdin.write(Buffer.from(dir,'utf8').toString('base64')+'\n');
    abort = () => reject(signal.reason);
    timer = setTimeout(()=>reject(new WorldReadError('SESSION_TIMEOUT','获取存档会话锁超时，请确认本机 JDK 可用。')),15000);
    signal?.addEventListener('abort',abort,{once:true});
  });
  try {
    try { await acquire; }
    finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort',abort);
    }
    const held = lockStat(file);
    if (before && !same(before,held)) fail('FILE_CHANGED','获取锁时 session.lock 被替换。');
    // Rollback after cancellation must still verify exclusive ownership.
    function checkLock() {
      if (lost || child.killed || child.exitCode !== null || child.signalCode !== null ||
          !same(owner,fs.lstatSync(dir,{bigint:true})) || !same(held,lockStat(file))) {
        fail('SESSION_LOST','存档会话锁已失效，请重新检查存档。');
      }
    }
    function check() {
      signal?.throwIfAborted();
      checkLock();
    }
    check();
    // The callback checks before each commit. A late cancellation must not
    // turn an already completed, backed-up transaction into a false failure.
    return await work(check,checkLock);
  } finally {
    // Do not drop the OS lock while an aborted callback is still unwinding.
    child.stdin.end();
    const force = setTimeout(()=>child.kill('SIGKILL'),2000);
    try { await closed; } finally { clearTimeout(force); }
  }
}

module.exports = {withSessionLock};
