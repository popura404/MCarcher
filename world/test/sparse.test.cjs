'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs/promises');
const {openWorld,blockAt} = require('../index.cjs');
const {temporary,world} = require('./fixtures.cjs');
const {sparse} = require('../../tools/sparse.cjs');

test('sparse fixture rejects an existing save and its descendants without writing', async t=>{
  const root=await world(t), original=await fs.readFile(path.join(root,'level.dat'));
  await assert.rejects(sparse(''),/父目录/);
  await assert.rejects(sparse(root),/已有存档/);
  await assert.rejects(sparse(path.join(root,'not-created','children')),/已有存档/);
  assert.deepEqual(await fs.readdir(root),['level.dat']);
  assert.deepEqual(await fs.readFile(path.join(root,'level.dat')),original);
});

async function verifyWindow(w,x,z){
  const qx=Math.floor(x/16),qz=Math.floor(z/16);
  const surfaces=new Set();
  let min=Infinity,max=-Infinity,loaded=0;
  for(let j=-11;j<=11;j++){
    const row=Array.from({length:23},(_,i)=>[qx+i-11,qz+j]);
    const chunks=await w.getChunks(row,true);
    for(const [i,c] of chunks.entries()){
      assert.deepEqual([c.cx,c.cz],row[i]);
      assert.equal(c.status,'minecraft:full');
      assert.equal(c.dataVersion,3465);
      assert.equal(blockAt(c,c.cx*16,-64,c.cz*16),'minecraft:bedrock');
      for(let k=0;k<256;k++){
        const h=c.heights[k],state=c.palette[c.top[k]];
        assert.equal(blockAt(c,c.cx*16+(k&15),h,c.cz*16+(k>>4)),state);
        assert.ok(h>=61&&h<96);
        min=Math.min(min,h);max=Math.max(max,h);
        surfaces.add(state.split('[')[0]);
      }
      loaded++;
    }
  }
  assert.equal(loaded,529);
  assert.ok(max-min>=12);
  for(const id of ['oak_leaves','cherry_leaves','spruce_leaves','grass_block','water',
      'sand','black_concrete','smooth_stone','yellow_concrete','white_concrete','stone_bricks']){
    assert.ok(surfaces.has('minecraft:'+id),'missing surface '+id+' near '+[x,z]);
  }
  const center=await w.getChunk(qx,qz,true);
  assert.match(blockAt(center,x,64,z),/^minecraft:(black|yellow)_concrete$/);
  assert.equal(blockAt(center,x,65,z),'minecraft:air');
}

test('sparse world uses real Anvil sectors, fully populated windows and bounded disk space', async t=>{
  const tmp=await temporary();
  t.after(()=>tmp.cleanup());
  const space=await fs.statfs(tmp.dir);
  if(space.bsize>32768||space.bavail*space.bsize<192*1048576){
    t.skip('A temporary filesystem with small allocation units and 192 MiB free is required');
    return;
  }
  const marker=path.join(tmp.dir,'existing.txt');
  await fs.writeFile(marker,'untouched');
  const root=await sparse(tmp.dir);
  assert.ok(path.isAbsolute(root));
  assert.equal(path.dirname(root),tmp.dir);
  assert.match(path.basename(root),/^mc-map-sparse-[a-z0-9]{6}$/i);
  assert.equal(await fs.readFile(marker,'utf8'),'untouched');
  const region=path.join(root,'region');
  const before=await fs.readFile(path.join(region,'r.-1.-1.mca'));
  const w=await openWorld(root,'minecraft:overworld',{cacheMiB:12,regionLimit:12});
  try{
    assert.equal(w.info.dataVersion,3465);
    assert.deepEqual(w.info.spawn,{x:0,y:65,z:0});
    const ids=w.regions();
    assert.ok([4096,3072,2048].includes(ids.length));
    assert.equal(w.stats().regionReads,0);
    assert.equal(w.stats().decoded,0);
    assert.deepEqual(await w.getChunk(250,250),null);
    let total=0,single=0,bytes=(await fs.stat(path.join(root,'level.dat'))).size;
    for(let i=0;i<ids.length;i+=8){
      const batch=ids.slice(i,i+8),coords=[];
      await Promise.all(batch.map(async ([rx,rz])=>{
        const [mask,stat]=await Promise.all([
          w.regionMask(rx,rz),fs.stat(path.join(region,'r.'+rx+'.'+rz+'.mca'))
        ]);
        let n=0;
        for(let k=0;k<mask.length;k++){
          if(!mask[k])continue;
          assert.equal(mask[k],1);
          n++;
          coords.push([rx*32+(k&31),rz*32+(k>>5)]);
        }
        assert.ok(n>0);
        if(n===1)single++;
        assert.equal(stat.size,(2+n)*4096);
        bytes+=stat.size;
      }));
      for(const chunk of await w.getChunks(coords)){
        assert.equal(chunk.status,'minecraft:full');
        assert.ok(!chunk.partial);
        total++;
      }
    }
    assert.ok(bytes<100*1048576);
    assert.ok(single>=2000);
    assert.equal(total,single+3*25*25);
    assert.equal(w.stats().decoded,total);
    for(const [x,z] of [[0,0],[-10003,20481],[-160040,327704]])await verifyWindow(w,x,z);
    assert.ok(w.stats().bytes<=12*1048576);
    assert.ok(w.stats().regions<=12);
    t.diagnostic(ids.length+' regions, '+total+' full chunks, '+(bytes/1048576).toFixed(2)+' MiB');
  }finally{await w.close();}
  assert.deepEqual(await fs.readFile(path.join(region,'r.-1.-1.mca')),before);
});
