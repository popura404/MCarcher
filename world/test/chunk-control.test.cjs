'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path');
const fs=require('node:fs/promises');
const {temporary,metadata,region,chunk}=require('./fixtures.cjs');
const {openWorld}=require('../index.cjs');

async function fixture(t){
  const tmp=await temporary(),parent=tmp.dir,root=path.join(parent,'待检查的世界');
  t.after(()=>tmp.cleanup());
  await fs.mkdir(root);
  await fs.writeFile(path.join(root,'level.dat'),metadata('临时世界'));
  await fs.writeFile(path.join(root,'session.lock'),'idle');
  const at=(cx,cz,external=false)=>({cx,cz,external,raw:chunk(cx,cz,[])});
  const main=await region(path.join(root,'region'),-1,0,[at(-1,0,true),at(-2,0)]);
  await region(path.join(root,'region'),0,0,[at(0,0),at(1,0)]);
  await region(path.join(root,'entities'),-1,0,[at(-1,0),at(-3,0)]);
  await region(path.join(root,'poi'),-1,0,[at(-1,0,true)]);
  const extra=await region(path.join(root,'dimensions','atlas','floating','valley','region'),-1,0,[at(-1,0)]);
  const world=await openWorld(root);
  t.after(()=>world.close());
  const rect={minCx:-3,minCz:0,maxCx:0,maxCz:0};
  const zones=[{minX:-17,minZ:0,maxX:-17,maxZ:8}];
  return {parent,root,main,world,extra,selection:{rect,zones}};
}

test('inventory uses header masks across zero, counts entity-only chunks, and never decodes blocks',async t=>{
  const {world,selection}=await fixture(t);
  const r=await world.manageChunks({...selection,action:'inspect'});
  assert.deepEqual([r.selected,r.present,r.protected,r.entities,r.poi,r.affected,r.invalid],[4,3,1,2,1,3,0]);
  assert.equal(r.spawn,true);
  assert.equal(r.grid,undefined);
  const grid=await world.manageChunks({...selection,action:'inspect',includeGrid:true});
  assert.deepEqual([...grid.grid],[2,9,39,1]);
  assert.equal(world.stats().decoded,0);
  assert.equal(r.sample.find(s=>s.cx===-2).protected,true);
  const list=await world.manageChunks({chunks:[[-1,0],[-1,0],[0,0]],action:'inspect'});
  assert.equal(list.selected,2);
  for(const op of [{},{chunks:[]},{chunks:[[1.2,1]]},{chunks:[[1,1]],rect:selection.rect},
                   {rect:{...selection.rect,maxCx:100000}},{chunks:[[1874999,0]]}]){
    await assert.rejects(world.manageChunks({...op,action:'inspect'}),{code:'SELECTION'});
  }
  const none=await world.manageChunks({action:'preview',chunks:[[-2,0]],zones:selection.zones});
  assert.ok(none.blocked);
  assert.equal(none.confirm,undefined);
});

test('default world copy prunes all three tables but keeps protected terrain, other dimensions and unchanged source',async t=>{
  const {world,root,parent,main,selection,extra}=await fixture(t);
  const original=await fs.readFile(main);
  const preview=await world.manageChunks({...selection,action:'preview'});
  assert.ok(preview.confirm&&preview.requiredBytes>0);
  const request={...selection,action:'delete',confirm:preview.confirm,parent};
  await assert.rejects(world.manageChunks({...request,parent:root}),{code:'OUTPUT'});
  await assert.rejects(world.manageChunks({...request,zones:[]}),{code:'STALE'});
  const result=await world.manageChunks(request);
  assert.equal(result.deleted,3);
  const dir=path.join(parent,result.output);
  assert.deepEqual(await fs.readFile(main),original);
  assert.deepEqual(await fs.readFile(path.join(dir,path.relative(root,extra))),await fs.readFile(extra));
  for(const rel of ['session.lock','region/c.-1.0.mcc','poi/c.-1.0.mcc']){
    await assert.rejects(fs.stat(path.join(dir,rel)),{code:'ENOENT'});
    await fs.stat(path.join(root,rel));
  }
  const copy=await openWorld(dir);
  try{
    const count=await copy.manageChunks({...selection,action:'inspect'});
    assert.deepEqual([count.present,count.affected,count.entities,count.poi],[1,0,0,0]);
    assert.ok(await copy.getChunk(-2,0));
    assert.ok(await copy.getChunk(1,0));
    assert.equal(await copy.getChunk(-1,0),null);
  }finally{await copy.close();}
  await fs.appendFile(main,Buffer.alloc(4096));
  await assert.rejects(world.manageChunks(request),{code:'STALE'});
});

test('copy progress permits cancelling a partially streamed file without publishing a world',async t=>{
  const {world,root,parent,selection}=await fixture(t);
  await fs.writeFile(path.join(root,'aux-data.bin'),Buffer.alloc(3*1024*1024,7));
  const {confirm,requiredBytes}=await world.manageChunks({...selection,action:'preview'});
  const controller=new AbortController(),before=await fs.readdir(parent);
  const onProgress=(done,total)=>{
    assert.equal(total,requiredBytes);
    if(done>=1048576)controller.abort();
  };
  await assert.rejects(world.manageChunks({...selection,action:'delete',confirm,parent,
    signal:controller.signal,onProgress}),{name:'AbortError'});
  assert.deepEqual(await fs.readdir(parent),before);
  assert.equal((await world.manageChunks({...selection,action:'inspect'})).affected,3);
});

test('empty Forge auxiliary tables are preserved, while partially written headers block deletion',async t=>{
  const {world,root,parent}=await fixture(t);
  const names=['entities','poi'].map(d=>path.join(d,'r.0.0.mca'));
  for(const rel of names)await fs.writeFile(path.join(root,rel),'');
  const op={chunks:[[0,0]]};
  const preview=await world.manageChunks({...op,action:'preview'});
  assert.deepEqual([preview.affected,preview.entities,preview.poi,preview.invalid],[1,0,0,0]);
  const copy=await world.manageChunks({...op,action:'delete',parent,confirm:preview.confirm});
  for(const rel of names)assert.equal((await fs.stat(path.join(parent,copy.output,rel))).size,0);
  await fs.writeFile(path.join(root,names[0]),Buffer.alloc(4096));
  const damaged=await world.manageChunks({...op,action:'preview'});
  assert.ok(damaged.blocked&&!damaged.confirm);
});

test('a corrupt region prevents deletion and a custom dimension never touches the overworld',async t=>{
  const {world,root,parent,main}=await fixture(t);
  const other=await openWorld(root,'atlas:floating/valley');
  t.after(()=>other.close());
  const op={chunks:[[-1,0]]};
  const preview=await other.manageChunks({...op,action:'preview'});
  const result=await other.manageChunks({...op,action:'delete',confirm:preview.confirm,parent});
  const dest=path.join(parent,result.output);
  assert.deepEqual(await fs.readFile(path.join(dest,path.relative(root,main))),await fs.readFile(main));
  const newWorld=await openWorld(dest,'atlas:floating/valley');
  try{assert.equal(await newWorld.getChunk(-1,0),null);}
  finally{await newWorld.close();}
  await fs.truncate(main,20);
  const blocked=await world.manageChunks({...op,action:'preview'});
  assert.equal(blocked.invalid,1);
  assert.ok(blocked.blocked&&!blocked.confirm);
});

test('offline deletion saves restorable files first, drops external data and invalidates cached terrain',async t=>{
  const {world,root,parent,main,selection}=await fixture(t);
  const state={...selection,mode:'in_place'};
  const preview=await world.manageChunks({...state,action:'preview'});
  assert.ok(preview.confirm&&preview.backupBytes&&preview.temporaryBytes);
  const original=await fs.readFile(main);
  assert.ok(await world.getChunk(-1,0,true));
  let result;
  try{result=await world.manageChunks({...state,action:'delete',parent,confirm:preview.confirm});}
  catch(e){if(e.code==='JAVA_REQUIRED'){t.skip('JDK 17 unavailable');return;}throw e;}
  const backup=path.join(parent,result.backup);
  assert.deepEqual(await fs.readFile(path.join(backup,'files',path.relative(root,main))),original);
  const manifest=JSON.parse(await fs.readFile(path.join(backup,'manifest.json'),'utf8'));
  assert.equal(manifest.files.length,6);
  assert.equal(await world.getChunk(-1,0,true),null);
  assert.ok(await world.getChunk(-2,0,true));
  assert.equal((await world.regionMask(-1,0))[31],0);
  assert.equal((await world.manageChunks({...selection,action:'inspect'})).affected,0);
  for(const rel of ['region/c.-1.0.mcc','poi/c.-1.0.mcc']){
    await assert.rejects(fs.stat(path.join(root,rel)),{code:'ENOENT'});
    await fs.stat(path.join(backup,'files',rel));
  }
  assert.equal(await fs.readFile(path.join(root,'session.lock'),'utf8'),'idle');
});


test('a stale level, incomplete edit or low space prevents publishing or modifying the world',async t=>{
  const {world,root,parent,selection}=await fixture(t);
  const op={...selection,action:'preview'};
  const {confirm}=await world.manageChunks(op);
  const before=await fs.readdir(parent);
  t.mock.method(fs,'statfs',async()=>({bavail:0n,bsize:4096n}));
  await assert.rejects(world.manageChunks({...selection,action:'delete',confirm,parent}),{code:'SPACE'});
  assert.deepEqual(await fs.readdir(parent),before);
  await fs.writeFile(path.join(root,'level.dat'),metadata('changed world'));
  await assert.rejects(world.manageChunks(op),{code:'STALE'});
  await world.invalidate();
  assert.ok((await world.manageChunks(op)).confirm);
  await fs.writeFile(path.join(root,'.mcarcher-edit-pending.json'),'{}');
  await assert.rejects(world.manageChunks({...op,mode:'in_place'}),{code:'RECOVERY'});
});

for(const failure of ['rename','abort','interference']){
  test('mid-commit '+failure+' only restores files still owned by this operation',async t=>{
    const {world,root,parent,main,selection}=await fixture(t);
    // Inject faults independently of JDK availability. The real file lock
    // and cancellation during cleanup are exercised by session-lock.test.
    const ctrl=new AbortController();
    t.mock.method(require('../session-lock.cjs'),'withSessionLock',async(root,signal,work)=>
      work(()=>signal.throwIfAborted(),()=>{}));
    const op={...selection,mode:'in_place',signal:ctrl.signal};
    const {confirm}=await world.manageChunks({...op,action:'preview'});
    const original=await fs.readFile(main),rename=fs.rename;
    const marker=path.join(root,'.mcarcher-edit-pending.json');
    let calls=0;
    t.mock.method(fs,'rename',async(src,to)=>{
      if(++calls===2){
        if(failure==='interference')await fs.writeFile(main,'external change');
        if(failure!=='abort')throw Error('simulated rename failure');
        ctrl.abort();
      }
      return rename(src,to);
    });
    await assert.rejects(world.manageChunks({...op,action:'delete',parent,confirm}),
      {code:failure==='interference'?'RECOVERY':'ROLLBACK'});
    assert.ok(calls>=2);
    const backup=(await fs.readdir(parent)).find(s=>s.startsWith('MCarcher-Backup-'));
    const saved=path.join(parent,backup,'files',path.relative(root,main));
    assert.deepEqual(await fs.readFile(saved),original);
    if(failure==='interference'){
      assert.equal(await fs.readFile(main,'utf8'),'external change');
      assert.equal(JSON.parse(await fs.readFile(marker,'utf8')).backup,backup);
      await assert.rejects(world.manageChunks({...op,action:'preview'}),{code:'RECOVERY'});
    }else{
      await assert.rejects(fs.stat(marker),{code:'ENOENT'});
      assert.deepEqual(await fs.readFile(main),original);
      assert.equal((await world.manageChunks({...selection,action:'inspect'})).affected,3);
      for(const folder of ['region','entities','poi']){
        assert.equal((await fs.readdir(path.join(root,folder))).some(f=>f.startsWith('.mcarcher-')),false);
      }
    }
  });
}
