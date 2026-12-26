'use strict';

// Work only on new files until every backup and replacement has been flushed.
// Copies never hard-link files to the input world.
const fs=require('node:fs/promises');
const path=require('node:path');
const {randomUUID,createHash}=require('node:crypto');
const {openRead,readAt,fail,identity}=require('./read.cjs');
const {rewriteRegion}=require('./chunk-regions.cjs');
const RESERVE=128*1024*1024;
const change=()=>fail('FILE_CHANGED','存档正在变化，请退出游戏并重新预览。');
const stat=file=>fs.lstat(file,{bigint:true}).catch(e=>{if(e.code!=='ENOENT')throw e;});
const marker='.mcarcher-edit-pending.json';
async function verifyWorld(root,meta){
  const dir=await stat(root);
  if(!dir?.isDirectory()||dir.dev!==meta.owner.dev||dir.ino!==meta.owner.ino||
     path.relative(root,await fs.realpath(root)))fail('BAD_PATH','存档位置已变化，请重新打开存档。');
  const level=await fileState(path.join(root,'level.dat'));
  if(level.stamp!==meta.levelStamp)fail('STALE','世界信息已变更，请刷新或重新打开存档。');
  if(await stat(path.join(root,marker)))
    fail('RECOVERY','存档有未完成的修改，请先检查 '+marker+' 和对应的区域备份。');
  return level;
}
async function fileState(file){
  const s=await stat(file);
  if(!s?.isFile()||s.isSymbolicLink()||s.nlink!==1n)
    fail('NOT_FILE','仅支持存档中的普通文件，不允许链接。');
  return {stamp:identity(s),size:Number(s.size)};
}
async function checkDirectory(root,dir){
  let parent=root;
  for(const part of dir.split(path.sep)){
    if(!part||part==='.')continue;
    parent=path.join(parent,part);
    const s=await stat(parent);
    if(!s)return;
    if(!s.isDirectory()||s.isSymbolicLink())fail('BAD_PATH','存档目录不能包含链接。');
  }
}
async function verify(root,rel,ref){
  await checkDirectory(root,path.dirname(rel));
  if((await fileState(path.join(root,rel))).stamp!==ref.stamp)change();
}
// Stat bounded batches in parallel, retaining a deterministic traversal for
// the confirmation digest. Never queue the whole directory on the I/O pool.
async function* children(dir,names,signal){
  for(let start=0;start<names.length;start+=16){
    signal?.throwIfAborted();
    const batch=names.slice(start,start+16);
    const stats=await Promise.all(batch.map(name=>stat(path.join(dir,name))));
    for(let i=0;i<batch.length;i++)yield [batch[i],stats[i]];
  }
}
async function snapshot(root,signal,visit){
  const hash=createHash('sha256');
  let bytes=0;
  async function walk(rel,depth){
    signal?.throwIfAborted();
    if(depth>96)fail('DEPTH','存档目录嵌套过深。');
    const dir=path.join(root,rel);
    const before=await stat(dir);
    if(!before?.isDirectory()||before.isSymbolicLink())fail('BAD_PATH','存档含链接或不支持的目录。');
    const names=(await fs.readdir(dir)).sort();
    for await(const [name,s] of children(dir,names,signal)){
      signal?.throwIfAborted();
      if(!rel&&name.toLowerCase()==='session.lock')continue;
      if(/^\.mcarcher-edit-/.test(name))fail('INCOMPLETE','发现上次修改的临时文件，请先检查存档和备份。');
      const sub=path.join(rel,name);
      if(!s||s.isSymbolicLink()||!s.isDirectory()&&(!s.isFile()||s.nlink!==1n))
        fail('BAD_PATH','存档含链接或特殊文件，已停止复制。');
      const ref={stamp:identity(s),size:Number(s.size)};
      hash.update(JSON.stringify([sub,ref.stamp]));
      if(visit)await visit(sub,s.isDirectory(),ref);
      if(s.isDirectory())await walk(sub,depth+1);
      else bytes+=ref.size;
    }
    const after=await stat(dir);
    if(!after||identity(before)!==identity(after))change();
  }
  await walk('',0);
  return {stamp:hash.digest('hex'),bytes};
}

async function copy(src,dest,ref,signal,advance){
  const {handle}=await openRead(src);
  try{
    if(identity(await handle.stat({bigint:true}))!==ref.stamp)change();
    const out=await fs.open(dest,'wx',0o600);
    try{
      for(let offset=0;offset<ref.size;offset+=1048576){
        signal?.throwIfAborted();
        const bytes=Math.min(1048576,ref.size-offset);
        await out.writeFile(await readAt(handle,offset,bytes));
        advance?.(bytes);
      }
      await out.sync();
      if((await out.stat()).size!==ref.size||identity(await handle.stat({bigint:true}))!==ref.stamp)change();
    }finally{await out.close();}
  }finally{await handle.close();}
}
async function space(dir,bytes){
  const st=await fs.statfs(dir,{bigint:true});
  if(st.bavail*st.bsize<BigInt(bytes+RESERVE))fail('SPACE','磁盘可用空间不足，需留出 128 MiB 余量，请更换输出位置。');
}
async function destination(root,parent,report){
  if(!parent||!path.isAbsolute(parent))fail('OUTPUT','请选择现有的输出父目录。');
  const dir=await fs.realpath(parent);
  if(!(await stat(dir))?.isDirectory())fail('OUTPUT','输出位置必须是文件夹。');
  for(let d=dir;;d=path.dirname(d)){
    if(!path.relative(root,d)||await stat(path.join(d,'level.dat'))||await stat(path.join(d,'session.lock')))
      fail('OUTPUT','副本或备份必须位于所有游戏存档之外。');
    if(path.dirname(d)===d)break;
  }
  const same=(await stat(root)).dev===(await stat(dir)).dev;
  await space(dir,report.requiredBytes+(same?report.temporaryBytes:0));
  if(!same&&report.temporaryBytes)await space(root,report.temporaryBytes);
  const label=report.mode==='copy'?'MCarcher-Copy-':'MCarcher-Backup-';
  return fs.mkdtemp(path.join(dir,label));
}

async function clone(job,dest,signal){
  const {root,files,tree,level,report,onProgress}=job;
  let done=0;
  const advance=bytes=>onProgress?.(done+=bytes,report.requiredBytes);
  // Match by file identity, including on case-insensitive file systems.
  const remaining=new Map([...files.values()].map(e=>[e.ref.stamp,e]));
  const initial=await stat(dest);
  try{
    advance(0);
    const walked=await snapshot(root,signal,async(rel,dir,ref)=>{
      const to=path.join(dest,rel),src=path.join(root,rel);
      if(dir){await fs.mkdir(to);return;}
      if(ref.stamp===level.stamp)return; // Publish a complete world last.
      const entry=remaining.get(ref.stamp);
      if(entry)remaining.delete(ref.stamp);
      if(!entry)await copy(src,to,ref,signal,advance);
      else if(!entry.external){
        const {rx,rz,slots,stamp}=entry;
        const result=await rewriteRegion(src,to,rx,rz,slots,stamp,signal);
        advance(result.afterBytes);
      }
    });
    onProgress?.(0,0);
    if(remaining.size||tree.stamp!==walked.stamp||(await snapshot(root,signal)).stamp!==tree.stamp)change();
    signal?.throwIfAborted();
    await copy(path.join(root,'level.dat'),path.join(dest,'level.dat'),level,signal);
    return {output:path.basename(dest)};
  }catch(e){
    // Only remove the private folder created by mkdtemp for this operation.
    const s=await stat(dest);
    if(s?.isDirectory()&&initial.ino===s.ino&&initial.dev===s.dev&&path.basename(dest).startsWith('MCarcher-Copy-'))
      await fs.rm(dest,{recursive:true,force:true}).catch(()=>{});
    throw e;
  }
}

async function backupFile(root,backups,entry,signal){
  const {rel,ref}=entry;
  await verify(root,rel,ref);
  const src=path.join(root,rel),saved=path.join(backups,rel);
  await fs.mkdir(path.dirname(saved),{recursive:true});
  await copy(src,saved,ref,signal);
  entry.backup=await fileState(saved);
}
async function replaceOriginals(job,dir,signal,check,checkLock){
  const {root,level,files,report}=job;
  const backups=path.join(dir,'files'),backup=path.basename(dir);
  const staged=new Map(),committed=[];
  const pending=path.join(root,marker);
  let markerRef;
  // Replace all region tables before removing any external payloads.
  const entries=[...files.values()].sort((a,b)=>Number(!!a.external)-Number(!!b.external));
  const tmp=rel=>path.join(root,path.dirname(rel),'.mcarcher-edit-'+randomUUID());
  async function clearMarker(){
    checkLock();
    await verify(root,marker,markerRef);
    await fs.unlink(pending);
    markerRef=undefined;
  }
  async function clearStaged(){
    for(const [file,ref] of staged){
      try{
        checkLock();
        await verify(root,path.relative(root,file),ref);
        await fs.unlink(file);
      }catch{ /* Never remove a substituted file. */ }
    }
    staged.clear();
  }
  try{
    for(const item of entries){
      signal?.throwIfAborted();
      check();
      await backupFile(root,backups,item,signal);
    }
    const manifest={format:'mcarcher-region-backup-1',created:new Date().toISOString(),dimension:report.dimension,
      affected:report.affected,files:entries.map(e=>({file:e.rel,bytes:e.ref.size}))};
    await fs.writeFile(path.join(dir,'manifest.json'),JSON.stringify(manifest,null,2),{flag:'wx',flush:true});
    await fs.writeFile(path.join(dir,'RESTORE.txt'),
      '退出游戏并关闭服务端。先另存现有世界，再将 files 目录内的全部内容按原路径合并回原存档根目录。\n'+
      '将覆盖这些区域文件中备份后产生的全部变化，包括未选区块。请核对 manifest.json 中的维度和清单。\n'+
      '恢复后确认文件完整，再将存档内此次残留的 .mcarcher-edit-* 文件移出存档。\n',
      {flag:'wx',flush:true});
    for(const item of entries){
      signal?.throwIfAborted();
      check();
      if(item.external)continue;
      const {rel,rx,rz,slots,stamp}=item;
      const target=tmp(rel);
      await verify(root,rel,item.ref);
      await rewriteRegion(path.join(root,rel),target,rx,rz,slots,stamp,signal);
      item.temp=target;
      staged.set(target,await fileState(target));
    }
    await verify(root,'level.dat',level);
    for(const item of entries){
      await verify(root,item.rel,item.ref);
      await verify(backups,item.rel,item.backup);
    }
    // A crash after any rename must block subsequent edits until recovery.
    check();
    const record={backup,created:manifest.created,dimension:report.dimension};
    await fs.writeFile(pending,JSON.stringify(record,null,2),{flag:'wx',flush:true});
    markerRef=await fileState(pending);
    for(const item of entries){
      await verify(root,item.rel,item.ref);
      const src=path.join(root,item.rel);
      if(item.external){
        check();
        await fs.unlink(src);
        committed.push(item);
      }else{
        const temp=staged.get(item.temp);
        await verify(root,path.relative(root,item.temp),temp);
        check();
        await fs.rename(item.temp,src);
        committed.push(item);
        staged.delete(item.temp);
        const next=await fileState(src);
        // A rename may update ctime but must preserve file ID, size and mtime.
        if(next.stamp.split(':',4).join(':')!==temp.stamp.split(':',4).join(':'))change();
        item.written=next;
      }
    }
    check();
    await clearMarker();
    return {backup};
  }catch(error){
    await clearStaged();
    // Cancellation leaves the lock held. Refuse to overwrite any change
    // made by another writer, even when undoing a partially applied edit.
    let failed=false;
    for(const item of committed.reverse()){
      const target=tmp(item.rel),src=path.join(root,item.rel);
      try{
        checkLock();
        await checkDirectory(root,path.dirname(item.rel));
        await verify(backups,item.rel,item.backup);
        await copy(path.join(backups,item.rel),target,item.backup);
        const ref=await fileState(target);
        staged.set(target,ref);
        if(item.external){
          if(await stat(src))change();
        }else await verify(root,item.rel,item.written);
        await verify(root,path.relative(root,target),ref);
        checkLock();
        await fs.rename(target,src);
        staged.delete(target);
      }catch{failed=true;}
    }
    await clearStaged();
    if(markerRef&&!failed){
      try{await clearMarker();}catch{failed=true;}
    }
    if(failed)fail('RECOVERY','自动恢复未完成，请勿启动游戏。请按备份目录 '+backup+' 中的 RESTORE.txt 恢复。');
    if(committed.length)fail('ROLLBACK','写入中断，已回滚。备份目录 '+backup+'。');
    throw error;
  }
}
async function publish(job,parent,signal,check,checkLock){
  signal?.throwIfAborted();
  check();
  const dest=await destination(job.root,parent,job.report);
  if(job.report.mode==='copy')return clone(job,dest,signal);
  return replaceOriginals(job,dest,signal,check,checkLock);
}

module.exports={snapshot,publish,checkDirectory,fileState,verifyWorld};
