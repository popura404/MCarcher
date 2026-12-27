'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const zlib=require('node:zlib');
const {temporary,chunk,section,biomeSection}=require('./fixtures.cjs');
const {decodeChunk}=require('../chunk.cjs');
const {createFlatWorld}=require('../new-world.cjs');
const {openWorld,blockAt,biomeAt}=require('../index.cjs');
const vanilla=require('../../data/biomes-1.20.1.json');
const plains='minecraft:plains',river='minecraft:river';
const packet=(biomeChanges,biomePalette=[river])=>({
  format:'mc-map-patch-2',dataVersion:3465,dimension:'minecraft:overworld',
  palette:[],changes:[],biomePalette,biomeChanges
});
async function fixture(t){
  const tmp=await temporary();
  t.after(()=>tmp.cleanup());
  return {parent:tmp.dir,name:'群系测试',ground:64};
}

test('biome-only section decoding supports 1–6 bit padded words and negative quart coordinates',()=>{
  assert.equal(new Set(vanilla).size,64);
  const parse=(s,status)=>decodeChunk(chunk(-1,-1,[s],{status}),-1,-1,0,-64,true);
  for(const n of [1,2,3,4,5,8,9,16,17,32,33,64]){
    const value=i=>(13*i+1)%n;
    const c=parse(biomeSection(-2,vanilla.slice(0,n),n===1?null:value));
    assert.equal(c.sections.length,0);
    for(let i=0;i<64;i++){
      const x=-16+4*(i&3),y=-32+4*(i>>4),z=-16+4*((i>>2)&3);
      for(const d of [0,3])assert.equal(biomeAt(c,x+d,y+d,z+d),vanilla[value(i)]);
    }
    assert.equal(biomeAt(c,-1,-16,-1),undefined);
    assert.throws(()=>biomeAt(c,0,-20,-1),{code:'COORD_MISMATCH'});
  }
  assert.equal(biomeAt(parse(section(-1,['minecraft:stone'])),-1,-1,-1),undefined);
  assert.equal(biomeAt(parse(biomeSection(-1,[plains]),'biomes'),-1,-1,-1),undefined);
  for(const palette of [[],['bad id'],Array(65).fill(plains)])
    assert.throws(()=>parse(biomeSection(-1,palette)),{code:'BIOME_PALETTE'});
  assert.throws(()=>parse(biomeSection(-1,[plains,river])),{code:'BIOME_COUNT'});
  assert.throws(()=>parse(biomeSection(-1,[plains,river,'demo:valley'],i=>i===63?3:0)),{code:'BIOME_INDEX'});
});

test('T10: 8 river quart cells leave 56 neighbours and all 4096 blocks intact, including cache copies',async t=>{
  const opts=await fixture(t),rows=[];
  for(let y=16;y<18;y++)for(let z=-4;z<-2;z++)for(let x=-4;x<-2;x++)rows.push([x,y,z,0,-1]);
  const saved=await createFlatWorld({...opts,patch:packet(rows)});
  assert.deepEqual(saved.spawn,{x:-16,y:65,z:-16});
  assert.deepEqual([saved.changes,saved.biomeChanges,saved.chunks],[8,8,1]);
  const w=await openWorld(saved.path);
  try{
    const c=await w.getChunk(-1,-1,true);
    assert.equal(c.biomes.length,24);
    let changed=0;
    for(let y=64;y<80;y++)for(let z=-16;z<0;z++)for(let x=-16;x<0;x++){
      assert.equal(blockAt(c,x,y,z),y===64?'minecraft:grass_block[snowy=false]':'minecraft:air');
      const id=biomeAt(c,x,y,z);
      assert.equal(id,(x<-8&&y<72&&z<-8)?river:plains);
      if(id===river&&!(x&3)&&!(y&3)&&!(z&3))changed++;
    }
    assert.equal(changed,8);
    c.biomes[8].palette.fill('demo:unexpected');
    structuredClone(c,{transfer:[c.biomes[8].cells.buffer]});
    assert.equal((await w.getChunk(-1,-1)).biomes,undefined);
    assert.equal(biomeAt(await w.getChunk(-1,-1,true),-16,64,-16),river);
  }finally{await w.close();}
});

test('biome-only batches and mixed edits round-trip 64 biome IDs in a section with mod biomes and seam cells',async t=>{
  const opts=await fixture(t),id='test:high/valley';
  const rows=Array.from({length:64},(_,i)=>[(i&3),-16+(i>>4),((i>>2)&3),i,-1]);
  const west=packet([[-1,-1,-1,0,-1],[-1,0,-1,1,-1],[-1,79,-1,0,-1]],[id,river]);
  const east={...packet(rows,vanilla),palette:['minecraft:stone'],changes:[[0,65,0,0,-1]]};
  await assert.rejects(createFlatWorld({...opts,patch:west}),/群系未注册/);
  const saved=await createFlatWorld({...opts,modBiomes:[...vanilla,id],
    patch:[zlib.gzipSync(JSON.stringify(west)),JSON.stringify(east)]});
  assert.deepEqual([saved.changes,saved.biomeChanges,saved.chunks,saved.regions],[68,67,2,2]);
  const w=await openWorld(saved.path);
  try{
    const [a,b]=await w.getChunks([[-1,-1],[0,0]],true);
    assert.equal(biomeAt(a,-1,-1,-1),id);
    assert.equal(biomeAt(a,-1,0,-1),river);
    assert.equal(biomeAt(a,-1,319,-1),id);
    assert.equal(biomeAt(a,-1,315,-1),plains);
    assert.equal(blockAt(b,0,65,0),'minecraft:stone');
    for(const [x,y,z,n] of rows)assert.equal(biomeAt(b,4*x,4*y,4*z),vanilla[n]);
  }finally{await w.close();}
});

test('last legal biome palette index resolves through the full target registry',async t=>{
  const catalog=vanilla.concat(Array.from({length:65536-vanilla.length},(_,i)=>'qa:meadow_'+i));
  const patch=packet([[-1,-1,-1,65535,-1]],catalog);
  const saved=await createFlatWorld({...await fixture(t),patch,modBiomes:catalog});
  const world=await openWorld(saved.path);
  try{
    const c=await world.getChunk(-1,-1,true);
    assert.equal(biomeAt(c,-1,-1,-1),catalog[65535]);
    assert.equal(biomeAt(c,-1,-1,-5),plains);
    assert.equal(c.biomes.find(s=>s.y===-1).palette.length,2);
  }finally{await world.close();}
});

test('malformed, linked, oversized and protocol-downgraded biome batches fail before any world files',async t=>{
  const opts=await fixture(t),row=[0,0,0,0,-1],valid=packet([row]);
  const bad=patch=>assert.rejects(createFlatWorld({...opts,patch}));
  for(const p of [packet([]),packet([row,row]),packet([row],[]),packet([row],Array(65537).fill(plains)),
    {...valid,format:'mc-map-patch-1',changes:[row],palette:['minecraft:stone']},
    {...valid,changes:Array(500000).fill(row),palette:['minecraft:stone']},
    ...[[0,0,0,0,0],[0,-17,0,0,-1],[0,80,0,0,-1],[0,3,0,1,-1],[0,3,0,-1,-1],
      [0,0.5,0,0,-1],[0,0,0,0],[7500000,0,0,0,-1],[-7499996,0,0,0,-1]].map(r=>packet([r]))])await bad(p);
  await bad([JSON.stringify(valid),JSON.stringify({...valid,biomeChanges:[[3,0,3,0,-1]]})]);
  await bad(packet(Array.from({length:8193},(_,i)=>[4*i,0,0,0,-1])));
  for(const id of ['minecraft:invented','mod:../valley','bad-id'])await assert.rejects(
    createFlatWorld({...opts,patch:packet([row],[id]),modBiomes:[id]}));
  for(const ids of [[plains,plains],Array(65537).fill(river)])
    await assert.rejects(createFlatWorld({...opts,patch:valid,modBiomes:ids}),/群系目录/);
  assert.deepEqual(await fs.readdir(opts.parent),[]);
});

test('registered mod blocks still honour exact per-state entity and paint restrictions',async t=>{
  const opts=await fixture(t),id='test:beam',state=id+'[axis=x]';
  const beam={id,defaultState:state,blockEntity:false,properties:{axis:['x','y','z']}};
  for(const [properties,label] of [[{paintable:false},/禁止绘制/],[{blockEntity:true},/方块实体/]]){
    const modBlocks=[{...beam,physics:{[state]:properties}}];
    const patch={...packet([[0,16,0,0,-1]]),palette:[id],changes:[[0,65,0,0,-1]]};
    await assert.rejects(createFlatWorld({...opts,patch,modBlocks}),label);
    patch.palette=[id+'[axis=z]'];
    assert.equal((await createFlatWorld({...opts,dryRun:true,patch,modBlocks})).changes,2);
  }
  assert.deepEqual(await fs.readdir(opts.parent),[]);
});
