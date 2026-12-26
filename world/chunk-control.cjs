'use strict';

// Coordinates are always chunk coordinates. A zone protects the full height
// of every chunk it intersects, even if only one block overlaps.
const fs=require('node:fs/promises');
const path=require('node:path');
const {createHash}=require('node:crypto');
const {openRead,readAt,fail}=require('./read.cjs');
const {maskFromHeader}=require('./region.cjs');
const {inspectRegion}=require('./chunk-regions.cjs');
const {snapshot,publish,checkDirectory,fileState,verifyWorld}=require('./chunk-files.cjs');

const valid=n=>Number.isSafeInteger(n)&&n>=-1874999&&n<=1874998;
const requireSelection=()=>fail('SELECTION','请指定区块矩形或区块坐标列表，单次最多 65536 个区块、256 个区域。');
function selection({rect,chunks,zones=[]}){
  const regions=new Map();
  if((rect===undefined)===(chunks===undefined)||!Array.isArray(zones))requireSelection();
  function add(cx,cz){
    if(!valid(cx)||!valid(cz))requireSelection();
    const rx=Math.floor(cx/32),rz=Math.floor(cz/32),key=rx+','+rz;
    if(!regions.has(key)){
      if(regions.size>=256)requireSelection();
      regions.set(key,{rx,rz,chosen:new Set(),locked:new Uint32Array(32)});
    }
    regions.get(key).chosen.add((cz&31)*32+(cx&31));
  }
  if(rect!==undefined){
    const {minCx,maxCx,minCz,maxCz}=rect||{};
    if(![minCx,maxCx,minCz,maxCz].every(valid)||maxCx<minCx||maxCz<minCz||
       (maxCx-minCx+1)*(maxCz-minCz+1)>65536)requireSelection();
    for(let z=minCz;z<=maxCz;z++)for(let x=minCx;x<=maxCx;x++)add(x,z);
  }else{
    if(!Array.isArray(chunks)||!chunks.length||chunks.length>65536)requireSelection();
    for(const p of chunks){
      if(!Array.isArray(p)||p.length!==2)requireSelection();
      add(p[0],p[1]);
    }
  }
  for(const zone of zones){
    const {minX,maxX,minZ,maxZ}=zone||{};
    if(![minX,maxX,minZ,maxZ].every(Number.isSafeInteger)||minX>maxX||minZ>maxZ)
      fail('ZONE','保护区坐标无效。');
    const x0=Math.floor(minX/16),x1=Math.floor(maxX/16),z0=Math.floor(minZ/16),z1=Math.floor(maxZ/16);
    for(const {rx,rz,locked} of regions.values()){
      const left=Math.max(x0-rx*32,0),right=Math.min(x1-rx*32,31);
      if(left>right)continue;
      const bits=(0xffffffff<<left)&(0xffffffff>>>(31-right));
      for(let i=Math.max(0,z0-rz*32);i<=Math.min(31,z1-rz*32);i++)locked[i]|=bits;
    }
  }
  return [...regions.values()].sort((a,b)=>a.rz-b.rz||a.rx-b.rx);
}

// A quick inventory reads at most one 8 KiB header per file. Full checks
// of retained sectors and external references are reserved for a preview.
async function header(file,auxiliary){
  let opened;
  try{opened=await openRead(file);}
  catch(e){if(e.code==='ENOENT')return new Uint8Array(1024);throw e;}
  const {handle,stat}=opened;
  try{
    // Forge 1.20.1 leaves zero-byte entity and POI placeholders in
    // generated regions. Leave these intact. A partial index is unsafe.
    if(auxiliary&&stat.size===0)return new Uint8Array(1024);
    if(stat.size<8192)return new Uint8Array(1024).fill(2);
    return maskFromHeader(await readAt(handle,0,8192),stat.size);
  }finally{await handle.close();}
}

async function plan(root,meta,op){
  const {info,dimensionParts}=meta;
  const {mode='copy',signal}=op;
  if(!['copy','in_place'].includes(mode))fail('MODE','请选择副本或原地删除。');
  const groups=selection(op);
  const report={dimension:info.dimension,mode,selected:0,present:0,protected:0,affected:0,
    entities:0,poi:0,invalid:0,spawn:false,sample:[]};
  // Only the desktop asks for the complete grid. Keep MCP responses bounded.
  const rect=op.rect,width=rect?rect.maxCx-rect.minCx+1:0;
  if(rect&&op.includeGrid)report.grid=new Uint8Array(width*(rect.maxCz-rect.minCz+1));
  const files=new Map(),level=await verifyWorld(root,meta);
  const version=createHash('sha256');
  const bind=v=>version.update(JSON.stringify(v)+'\n');
  bind([root,info.dimension,mode,level.stamp]);
  const folders=['region','entities','poi'].map(name=>path.join(...dimensionParts,name));
  for(const dir of folders)await checkDirectory(root,dir);
  let bytes=0,staging=0;
  for(const {chosen,locked,rx,rz} of groups){
    signal?.throwIfAborted();
    const slots=[...chosen].sort((a,b)=>a-b);
    const editable=new Set(slots.filter(s=>!(locked[s>>5]&(1<<(s&31)))));
    bind([rx,rz,slots,[...editable]]);
    const masks=[];
    for(const dir of folders){
      const rel=path.join(dir,'r.'+rx+'.'+rz+'.mca'),file=path.join(root,rel);
      const mask=await header(file,dir!==folders[0]);
      masks.push(mask);
      if(op.action==='inspect'||!editable.size)continue;
      if(!slots.some(s=>editable.has(s)&&mask[s]))continue;
      const result=await inspectRegion(file,rx,rz,editable,signal);
      if(result.blocked)report.blocked??=result.blocked;
      for(const bad of result.invalid)mask[bad]=2;
      bind([rel,result.stamp]);
      if(result.present.length){
        const ref=await fileState(file);
        files.set(rel,{rel,ref,rx,rz,slots:editable,stamp:result.stamp});
        bytes+=ref.size;
        staging+=result.afterBytes;
        for(const sidecar of result.external){
          const name=path.join(dir,sidecar),ref=await fileState(path.join(root,name));
          files.set(name,{rel:name,ref,external:true});
          bind([name,ref.stamp]);
          bytes+=ref.size;
        }
      }
    }
    for(const slot of slots){
      const cx=rx*32+(slot&31),cz=rz*32+(slot>>5);
      const invalid=masks.some(m=>m[slot]===2),protectedChunk=!editable.has(slot);
      const terrain=masks[0][slot]===1,entities=masks[1][slot]===1,poi=masks[2][slot]===1;
      const spawn=info.dimension==='minecraft:overworld'&&cx===Math.floor(info.spawn.x/16)&&cz===Math.floor(info.spawn.z/16);
      if(report.grid)report.grid[(cz-rect.minCz)*width+cx-rect.minCx]=
        +terrain|(entities?2:0)|(poi?4:0)|(protectedChunk?8:0)|(invalid?16:0)|(spawn?32:0);
      report.selected++;
      if(protectedChunk)report.protected++;
      if(invalid)report.invalid++;
      else if(terrain)report.present++;
      if(entities)report.entities++;
      if(poi)report.poi++;
      if(!invalid&&!protectedChunk&&(terrain||entities||poi)){
        report.affected++;
        if(spawn)report.spawn=true;
      }
      if(report.sample.length<128)report.sample.push({cx,cz,terrain,entities,poi,protected:protectedChunk,invalid});
    }
  }
  if(report.invalid)report.blocked??='选区含无效的区域索引，请先检查存档。';
  if(op.action==='inspect')return {report};
  if(!report.affected)report.blocked??='没有可删除的已生成区块。';
  if(report.blocked)return {report};
  const inPlace=mode==='in_place';
  const tree=inPlace?undefined:await snapshot(root,signal);
  if(tree)bind(tree.stamp);
  report.backupBytes=inPlace?bytes:0;
  report.temporaryBytes=inPlace?staging:0;
  report.reclaimedBytes=bytes-staging;
  report.requiredBytes=inPlace?bytes:tree.bytes-bytes+staging;
  report.confirm=version.digest('hex');
  return {root,level,tree,files,report,onProgress:op.onProgress};
}

async function controlChunks(root,meta,op){
  if(!['inspect','preview','delete'].includes(op?.action))fail('ACTION','区块操作无效。');
  op.signal?.throwIfAborted();
  if(op.action!=='delete')return (await plan(root,meta,op)).report;
  if(typeof op.confirm!=='string'||!/^[0-9a-f]{64}$/.test(op.confirm))fail('PREVIEW','请先预览删除范围。');
  const confirmed=async()=>{
    const job=await plan(root,meta,op);
    const {report}=job;
    if(report.blocked)fail('BLOCKED',report.blocked);
    if(report.confirm!==op.confirm)fail('STALE','存档、选区或模式已变更，请重新预览。');
    return job;
  };
  const run=async(check=()=>{},checkLock)=>{
    const job=await confirmed(),{report}=job;
    const result=await publish(job,op.parent,op.signal,check,checkLock);
    delete report.confirm;
    return {...report,...result,deleted:report.affected};
  };
  if(op.mode!=='in_place')return run();
  // Minecraft may not have created a marker yet. Reject stale previews
  // before asking the Java helper to create one, then recheck under lock.
  await verifyWorld(root,meta);
  const lock=await fs.lstat(path.join(root,'session.lock')).catch(e=>{if(e.code!=='ENOENT')throw e;});
  if(!lock)await confirmed();
  const {withSessionLock}=require('./session-lock.cjs');
  return withSessionLock(root,op.signal,run);
}

module.exports={controlChunks};
