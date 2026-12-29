'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path');
const fs=require('node:fs/promises');
const zlib=require('node:zlib');
const {temporary}=require('./fixtures.cjs');
const {createFlatWorld}=require('../new-world.cjs');
const {openWorld,blockAt}=require('../index.cjs');
const defaults=require('../../data/blocks-1.20.1.json').blocks;

// Independent test decoder for the small NBT subset emitted by the writer.
// The normal surface reader intentionally skips heightmaps and flat settings.
function readTree(buf){
  let offset=0;
  const u8=()=>buf[offset++];
  const count=()=>{const n=buf.readInt32BE(offset);offset+=4;return n;};
  const string=()=>{
    const len=buf.readUInt16BE(offset);
    offset+=2;
    const value=buf.toString('utf8',offset,offset+len);
    offset+=len;
    return value;
  };
  function data(type){
    if(type===1)return u8()<<24>>24;
    if(type===3)return count();
    if(type===4){const n=buf.readBigInt64BE(offset);offset+=8;return n;}
    if(type===8)return string();
    if(type===9){
      const id=u8();
      return Array.from({length:count()},()=>data(id));
    }
    if(type===10){
      const out=Object.create(null);
      for(let t=u8();t;t=u8()){
        const name=string();
        assert.equal(Object.hasOwn(out,name),false);
        out[name]=data(t);
      }
      return out;
    }
    if(type===12)return Array.from({length:count()},()=>{
      const value=buf.readBigUInt64BE(offset);
      offset+=8;
      return value;
    });
    throw Error('Unexpected tag '+type);
  }
  assert.equal(u8(),10);
  assert.equal(string(),'');
  const tree=data(10);
  assert.equal(offset,buf.length);
  return tree;
}

async function readRawChunk(root,cx,cz){
  const region=await fs.readFile(path.join(root,'region','r.'+(cx>>5)+'.'+(cz>>5)+'.mca'));
  const slot=((cz&31)*32+(cx&31))*4;
  const offset=region.readUIntBE(slot,3)*4096;
  const size=region.readUInt32BE(offset);
  assert.ok(offset>=8192&&size+4<=region[slot+3]*4096);
  assert.equal(region[offset+4],2);
  return readTree(zlib.inflateSync(region.subarray(offset+5,offset+4+size)));
}

function heightAt(chunk,col){
  return ['WORLD_SURFACE','OCEAN_FLOOR','MOTION_BLOCKING','MOTION_BLOCKING_NO_LEAVES'].map(key=>{
    const values=chunk.Heightmaps[key];
    assert.equal(values.length,37);
    const raw=values[Math.floor(col/7)]>>BigInt(9*(col%7));
    return Number(raw&511n)-65;
  });
}

async function fixture(t){
  const tmp=await temporary();
  t.after(()=>tmp.cleanup());
  const patch={format:'mc-map-patch-1',dataVersion:3465,dimension:'minecraft:overworld',
    palette:['minecraft:stone_bricks'],changes:[[0,64,0,0,-1]]};
  const args={parent:tmp.dir,ground:64,spawn:{x:0,y:65,z:0},name:'江湾 🏡',patch};
  return {args,patch,folder:tmp.dir};
}

test('flat generation settings, palette properties and all four heightmaps survive a round trip',async t=>{
  const {args,patch}=await fixture(t);
  patch.palette.push('minecraft:water','minecraft:air','minecraft:oak_leaves[persistent=true]',
    'minecraft:oak_stairs[facing=east]','minecraft:torch','minecraft:oak_log[axis=x]');
  patch.changes.push([1,66,0,1,-1],[1,65,0,1,-1],[2,64,0,2,-1],[3,80,0,3,-1],
    [4,65,0,4,-1],[5,65,0,5,-1],[15,319,15,6,-1],[-1,-63,-1,6,-1],[-10003,90,20481,6,-1]);
  const snapshot=JSON.stringify(args);
  const output=await createFlatWorld({...args,patch:JSON.stringify(patch),defaults});
  assert.equal(JSON.stringify(args),snapshot);
  assert.equal(output.changes,patch.changes.length);
  assert.equal(output.chunks,3);
  assert.equal(output.regions,3);
  assert.ok(output.bytes<64*1024);
  const compressed=await fs.readFile(path.join(output.path,'level.dat'));
  assert.equal(compressed[9],10,'level.dat uses the same gzip OS field on every host');
  const level=readTree(zlib.gunzipSync(compressed)).Data;
  assert.equal(level.DataVersion,3465);
  assert.equal(level.GameType,1);
  assert.equal(level.GameRules.spawnRadius,'0');
  assert.deepEqual({...level.DragonFight},{NeedsStateScanning:1,DragonKilled:0,PreviouslyKilled:0});
  const generator=level.WorldGenSettings.dimensions['minecraft:overworld'].generator;
  assert.equal(generator.type,'minecraft:flat');
  assert.deepEqual(generator.settings.layers.map(l=>[l.block,l.height]),
    [['minecraft:bedrock',1],['minecraft:stone',124],['minecraft:dirt',3],['minecraft:grass_block',1]]);
  assert.deepEqual(generator.settings.structure_overrides,[]);
  const chunk=await readRawChunk(output.path,0,0);
  assert.equal(chunk.yPos,-4);
  assert.equal(chunk.isLightOn,0);
  assert.equal(chunk.sections.length,24);
  assert.ok(chunk.sections.every((s,i)=>s.Y===i-4&&s.biomes.palette[0]==='minecraft:plains'));
  assert.deepEqual(heightAt(chunk,0),[64,64,64,64]);
  assert.deepEqual(heightAt(chunk,1),[66,64,66,66]);
  assert.deepEqual(heightAt(chunk,2),[63,63,63,63]);
  assert.deepEqual(heightAt(chunk,3),[80,80,80,64]);
  assert.deepEqual(heightAt(chunk,5),[65,64,64,64]);
  assert.deepEqual(heightAt(chunk,255),[319,319,319,319]);
  const w=await openWorld(output.path);
  try{
    assert.equal(w.info.name,args.name);
    assert.deepEqual(w.info.spawn,args.spawn);
    assert.deepEqual(w.info.dimensions,['minecraft:overworld','minecraft:the_nether','minecraft:the_end']);
    const [here,neg,remote,gap]=await w.getChunks([[0,0],[-1,-1],[-10003>>4,20481>>4],[20,20]],true);
    assert.equal(gap,null);
    assert.equal(blockAt(here,1,65,0),'minecraft:water[level=0]');
    assert.equal(blockAt(here,2,64,0),'minecraft:air');
    assert.equal(blockAt(here,3,80,0),'minecraft:oak_leaves[distance=7,persistent=true,waterlogged=false]');
    assert.equal(blockAt(here,4,65,0),'minecraft:oak_stairs[facing=east,half=bottom,shape=straight,waterlogged=false]');
    assert.equal(blockAt(here,15,319,15),'minecraft:oak_log[axis=x]');
    assert.equal(blockAt(neg,-1,-63,-1),'minecraft:oak_log[axis=x]');
    assert.equal(blockAt(neg,-1,-64,-1),'minecraft:bedrock');
    assert.equal(blockAt(remote,-10003,90,20481),'minecraft:oak_log[axis=x]');
    for(let y=-64;y<=319;y++){
      const id=y===-64?'bedrock':y<=60?'stone':y<=63?'dirt':y===64?'grass_block[snowy=false]':'air';
      assert.equal(blockAt(here,8,y,8),'minecraft:'+id);
    }
  }finally{await w.close();}
});

test('independent unique output, no overwrites or nested saves, safe relocated feet and ground extremes',async t=>{
  const {args,folder,patch}=await fixture(t);
  const sentinel=path.join(folder,'keep.txt');
  await fs.writeFile(sentinel,'unrelated');
  args.name='../public/..\\*';
  patch.palette.push('minecraft:lava');
  patch.changes.push([0,65,0,1,-1]);
  const outputs=await Promise.all([createFlatWorld(args),createFlatWorld(args)]);
  assert.notEqual(outputs[0].path,outputs[1].path);
  for(const out of outputs){
    assert.equal(path.dirname(out.path),folder);
    assert.notDeepEqual(out.spawn,args.spawn);
    const w=await openWorld(out.path);
    try{
      const {x,y,z}=out.spawn;
      const chunk=await w.getChunk(x>>4,z>>4,true);
      assert.equal(blockAt(chunk,x,y-1,z),'minecraft:grass_block[snowy=false]');
      assert.equal(blockAt(chunk,x,y,z),'minecraft:air');
      assert.equal(blockAt(chunk,x,y+1,z),'minecraft:air');
    }finally{await w.close();}
    await assert.rejects(createFlatWorld({...args,parent:path.join(out.path,'region')}),/已有世界/);
    assert.deepEqual((await fs.readdir(out.path)).sort(),['level.dat','region']);
  }
  for(const ground of [-63,-62,0,317]){
    const out=await createFlatWorld({...args,ground,spawn:{x:16,z:16}});
    const c=await readRawChunk(out.path,1,1);
    const d=readTree(zlib.gunzipSync(await fs.readFile(path.join(out.path,'level.dat'))));
    const layers=d.Data.WorldGenSettings.dimensions['minecraft:overworld'].generator.settings.layers;
    assert.ok(layers.every(({height})=>height>0));
    assert.equal(layers.reduce((n,l)=>n+l.height,0),ground+65);
    assert.deepEqual(heightAt(c,0),Array(4).fill(ground));
    assert.equal(out.spawn.y,ground+1);
  }
  assert.equal(await fs.readFile(sentinel,'utf8'),'unrelated');
});

test('wide terrain palettes and multi-sector zlib records decode correctly',async t=>{
  const {args,patch}=await fixture(t);
  const states=defaults.filter(e=>!e.blockEntity).map(e=>e.defaultState);
  patch.palette=states;
  patch.changes=Array.from({length:4096},(_,i)=>[i&15,80+(i>>8),(i>>4)&15,i%states.length,-1]);
  const out=await createFlatWorld(args);
  const c=await readRawChunk(out.path,0,0);
  const state=c.sections.find(s=>s.Y===5).block_states;
  assert.equal(state.palette.length,states.length);
  assert.equal(state.data.length,Math.ceil(4096/6));
  assert.ok(out.bytes>16384);
  const w=await openWorld(out.path);
  try{
    const chunk=await w.getChunk(0,0,true);
    for(const [x,y,z,i] of patch.changes)assert.equal(blockAt(chunk,x,y,z),states[i]);
  }finally{await w.close();}
});

function vanillaStates(limit=Infinity){
  const states=[];
  for(const b of defaults){
    if(b.blockEntity)continue;
    const keys=Object.keys(b.properties).sort();
    function collect(i,parts){
      if(states.length>=limit)return;
      if(i===keys.length){
        states.push(parts.length?b.id+'['+parts.join(',')+']':b.id);
        return;
      }
      const k=keys[i];
      for(const value of b.properties[k])collect(i+1,parts.concat(k+'='+value));
    }
    collect(0,[]);
    if(states.length===limit)break;
  }
  return states;
}

test('all 4–12 bit disk palette widths preserve indices crossing the 32-bit seam',async t=>{
  const {args,patch}=await fixture(t);
  const states=vanillaStates(4096);
  assert.equal(new Set(states).size,4096);
  patch.palette=states;
  patch.changes=[];
  for(let bits=4;bits<=12;bits++){
    const count=1<<bits;
    for(let i=0;i<4096;i++)patch.changes.push([16*bits+(i&15),80+(i>>8),(i>>4)&15,i%count,-1]);
  }
  const out=await createFlatWorld(args);
  const w=await openWorld(out.path);
  try{
    for(let bits=4;bits<=12;bits++){
      const c=await w.getChunk(bits,0,true);
      for(let i=0;i<4096;i++){
        assert.equal(blockAt(c,16*bits+(i&15),80+(i>>8),(i>>4)&15),states[i%(1<<bits)]);
      }
    }
  }finally{await w.close();}
});

// After running forge/test/new-world.mjs, the local Java probe lets us check
// all four emitted heightmaps against Minecraft's actual per-state predicates.
const probe=path.resolve(__dirname,'../../forge/build/verification/new-world/host/height-predicates.json');
if(require('node:fs').existsSync(probe)){
  test('Java 1.20.1 height predicates agree for every supported vanilla state',async t=>{
    const {args,patch}=await fixture(t);
    const {defaultMasks,variantMasks}=JSON.parse(await fs.readFile(probe,'utf8'));
    patch.palette=vanillaStates();
    patch.changes=patch.palette.map((_,i)=>[(i>>>8)*16+(i&15),67,(i>>>4)&15,i,-1]);
    const output=await createFlatWorld(args);
    for(let i=0;i<patch.palette.length;i+=256){
      const c=await readRawChunk(output.path,i>>>8,0);
      for(let j=0;j<256&&i+j<patch.palette.length;j++){
        const state=patch.palette[i+j];
        const mask=variantMasks[state]??defaultMasks[state.split('[')[0]];
        assert.ok(Number.isInteger(mask),state);
        assert.deepEqual(heightAt(c,j),[1,2,4,8].map(bit=>(mask&bit)?67:64),state);
      }
    }
    t.diagnostic(patch.palette.length+' vanilla states verified against Java');
  });
}

test('bad or linked patches and excessive ranges fail before a directory is created',async t=>{
  const {args,patch,folder}=await fixture(t);
  for(const props of [
    {format:'unknown'},{dataVersion:9999},{dimension:'minecraft:the_nether'},
    {changes:[]},{changes:Array(500001).fill(patch.changes[0])},
    {changes:[...patch.changes,...patch.changes]},
    {changes:Array.from({length:8193},(_,i)=>[i*16,65,0,0,-1])},
    ...[[0,-64,0,0,-1],[0,320,0,0,-1],[1.5,3,4,0,-1],[29999984,0,0,0,-1],
      [0,0,0,0,0],[0,0,0,1,-1],[0,0,0,0]].map(row=>({changes:[row]})),
    ...['foo:block','minecraft:unknown','minecraft:chest','minecraft:command_block',
      'minecraft:air{}','minecraft:grass_block[snowy=no]','minecraft:oak_log[axis=north]',
      'minecraft:oak_log[bad=x]','minecraft:oak_log[axis=z,axis=x]'].map(id=>({palette:[id]}))
  ])await assert.rejects(createFlatWorld({...args,patch:{...patch,...props}}));
  for(const opts of [{ground:-64},{ground:318},{ground:63.5},{spawn:{}},{name:'\n'},{patch:'{{'}])
    await assert.rejects(createFlatWorld({...args,...opts}));
  assert.deepEqual(await fs.readdir(folder),[]);
});

test('low space and interrupted publication leave existing data intact',async t=>{
  const {args,folder}=await fixture(t);
  const old=path.join(folder,'existing');
  await fs.mkdir(old);
  await fs.writeFile(path.join(old,'level.dat'),'existing world');
  const limited=t.mock.method(fs,'statfs',async()=>({bsize:4096,bavail:1}));
  await assert.rejects(createFlatWorld(args),/磁盘空间不足/);
  limited.mock.restore();
  const original=fs.open;
  const failure=t.mock.method(fs,'open',async(file,flags)=>{
    assert.equal(flags,'wx');
    if(path.basename(file)==='level.dat')throw Error('simulated write failure');
    return original(file,flags);
  });
  await assert.rejects(createFlatWorld(args),/simulated write failure/);
  failure.mock.restore();
  assert.deepEqual(await fs.readdir(folder),['existing']);
  assert.equal(await fs.readFile(path.join(old,'level.dat'),'utf8'),'existing world');
});

test('an unexpected file appearing during output is never replaced or deleted',async t=>{
  const {args,folder}=await fixture(t);
  const original=fs.open;
  let foreign;
  const intercept=t.mock.method(fs,'open',async(file,flags)=>{
    if(path.basename(file)==='level.dat'){
      foreign=file;
      const f=await original(file,'wx');
      try{await f.writeFile('do not replace');}finally{await f.close();}
    }
    return original(file,flags);
  });
  await assert.rejects(createFlatWorld(args),/新世界写入失败/);
  intercept.mock.restore();
  assert.equal(path.dirname(path.dirname(foreign)),folder);
  assert.equal(await fs.readFile(foreign,'utf8'),'do not replace');
  assert.deepEqual(await fs.readdir(path.dirname(foreign)),['level.dat']);
});

const sampleBlock={
  id:'demo.town:kerb/stone',
  defaultState:'demo.town:kerb/stone[facing=north,waterlogged=false]',
  properties:{facing:['north','east','south','west'],waterlogged:['true','false']},
  blockEntity:false
};

test('disjoint compressed and plain batches share one save and resolve the spawn across a seam',async t=>{
  const {args,folder,patch}=await fixture(t);
  const west={...patch,changes:[[15,65,0,0,-1]]};
  const east={...patch,palette:[sampleBlock.id],changes:[[16,65,1,0,-1]]};
  const other={...patch,palette:['minecraft:bricks'],changes:[[-1,65,0,0,-1]]};
  const zip=input=>new Uint8Array(zlib.gzipSync(JSON.stringify(input)));
  const options={...args,patch:[zip(west),JSON.stringify(east),zip(other)],modBlocks:[sampleBlock]};
  const preview=await createFlatWorld({...options,parent:undefined,dryRun:true,spawn:undefined});
  assert.equal(preview.path,'');
  assert.deepEqual(preview.spawn,{x:15,y:66,z:0});
  assert.deepEqual(await fs.readdir(folder),[]);

  // The requested modded column cannot be used. Its first safe neighbour
  // belongs to another batch, whose blocks have already been compressed.
  const out=await createFlatWorld({...options,spawn:{x:16,z:1},folder:'combined'});
  assert.deepEqual(out.spawn,preview.spawn);
  for(const result of [preview,out]){
    assert.deepEqual([result.changes,result.chunks,result.regions],[3,3,2]);
  }
  const w=await openWorld(out.path);
  try{
    assert.deepEqual(w.info.spawn,out.spawn);
    const [a,b,c]=await w.getChunks([[0,0],[1,0],[-1,0]],true);
    assert.equal(blockAt(a,15,65,0),'minecraft:stone_bricks');
    assert.equal(blockAt(b,16,65,1),sampleBlock.defaultState);
    assert.equal(blockAt(c,-1,65,0),'minecraft:bricks');
    assert.deepEqual(heightAt(await readRawChunk(out.path,0,0),15),[65,65,65,65]);
    assert.equal(Object.hasOwn(await readRawChunk(out.path,1,0),'Heightmaps'),false);
  }finally{await w.close();}
  await assert.rejects(createFlatWorld({...options,folder:'combined'}),{code:'EEXIST'});
});

test('batch validation rejects chunk overlap, malformed input and oversize spawn before publication',async t=>{
  const {args,folder,patch}=await fixture(t);
  const first=JSON.stringify(patch);
  const attempt=(parts,extra)=>createFlatWorld({...args,patch:parts,...extra});
  await assert.rejects(attempt([]),/分区施工包/);
  await assert.rejects(attempt([first,patch]),/JSON/);
  await assert.rejects(attempt([first,new Uint8Array([1,2,3])]),/解压/);
  await assert.rejects(attempt([first,JSON.stringify({...patch,changes:[[15,66,8,0,-1]]})]),/区块重叠/);
  await assert.rejects(attempt([first,JSON.stringify({...patch,changes:[[-1,66,8,0,0]]})]),/独立平地/);
  await assert.rejects(attempt([first,JSON.stringify({...patch,palette:[sampleBlock.id]})]),/未注册/);
  const changes=Array.from({length:8191},(_,i)=>[(i+1)*16,64,0,0,-1]);
  const last=JSON.stringify({...patch,changes});
  await assert.rejects(attempt([first,last],{spawn:{x:-16,z:0},spawnRadius:0}),/8192/);
  await assert.rejects(attempt([first,last],{spawnRadius:1}),/8192/);
  changes.push([8192*16,64,0,0,-1]);
  await assert.rejects(attempt([first,JSON.stringify({...patch,changes})]),/8192/);
  assert.deepEqual(await fs.readdir(folder),[]);
});

test('mod export fills defaults, avoids modded spawn columns and defers only affected heightmaps',async t=>{
  const {args,patch}=await fixture(t);
  const fakeVanilla={id:'minecraft:grass_block',defaultState:'minecraft:grass_block[snowy=true]',
    properties:{snowy:['true']},blockEntity:false};
  const modBlocks=[sampleBlock,fakeVanilla];
  patch.palette.push(sampleBlock.id+'[facing=west]','minecraft:grass_block',sampleBlock.id);
  patch.changes=[[0,64,0,1,-1],[1,65,0,3,-1],[16,64,0,2,-1],[-17,40,-17,3,-1]];
  const saved=await createFlatWorld({...args,modBlocks});
  assert.notDeepEqual(saved.spawn,args.spawn);
  const changed=await readRawChunk(saved.path,0,0);
  assert.equal(changed.Status,'minecraft:full');
  assert.deepEqual(changed.block_entities,[]);
  assert.equal(Object.hasOwn(changed,'Heightmaps'),false);
  assert.equal(Object.hasOwn(await readRawChunk(saved.path,-2,-2),'Heightmaps'),false);
  const plain=await readRawChunk(saved.path,1,0);
  assert.deepEqual(heightAt(plain,0),[64,64,64,64]);
  const w=await openWorld(saved.path);
  try{
    const [near,other]=await w.getChunks([[0,0],[1,0]],true);
    assert.equal(blockAt(near,0,64,0),sampleBlock.id+'[facing=west,waterlogged=false]');
    assert.equal(blockAt(near,1,65,0),sampleBlock.defaultState);
    assert.equal(blockAt(other,16,64,0),'minecraft:grass_block[snowy=false]');
    assert.equal(near.heights[1],65);
    const {x,y,z}=saved.spawn;
    const spawn=await w.getChunk(x>>4,z>>4,true);
    assert.equal(blockAt(spawn,x,y-1,z),'minecraft:grass_block[snowy=false]');
  }finally{await w.close();}
});

test('resource-valued properties round trip through Anvil only when declared by the target registry',async t=>{
  const {args,patch}=await fixture(t);
  const block={id:'demo:panel',defaultState:'demo:panel[material=city:paint/oak+2]',
    properties:{material:['city:paint/oak+2','city:steel/blue+1']},blockEntity:false};
  const write=(state,record=block)=>createFlatWorld({...args,modBlocks:[record],patch:{...patch,palette:[state]}});
  await assert.rejects(write('demo:panel[material=city:steel/blue+3]'),/无效的方块属性/);
  for(const bad of ['x=y','x,open=true','x{data:1}','x|y','a b','x]','+1\n']){
    await assert.rejects(write(block.id,{...block,properties:{material:[...block.properties.material,bad]}}),/属性目录无效/);
  }
  const state='demo:panel[material=city:steel/blue+1]';
  const out=await write(state);
  const raw=await readRawChunk(out.path,0,0);
  const section=raw.sections.find(s=>s.Y===4);
  assert.equal(section.block_states.palette.find(p=>p.Name===block.id).Properties.material,'city:steel/blue+1');
  const w=await openWorld(out.path);
  try{assert.equal(blockAt(await w.getChunk(0,0,true),0,64,0),state);}
  finally{await w.close();}
});

test('static candidates, invalid registries, commands, NBT and spoofed vanilla entries cannot authorize writes',async t=>{
  const {args,patch,folder}=await fixture(t);
  const b=sampleBlock;
  const output=(state,modBlocks,other={})=>createFlatWorld({...args,...other,modBlocks,patch:{...patch,palette:[state]}});
  await assert.rejects(output(b.id,undefined),/未注册/);
  await assert.rejects(output(b.id,[]),/未注册/);
  await assert.rejects(output(b.id,{blocks:[b]}),/blocks 数组/);
  await assert.rejects(output(b.id,Array(100001)),/100000/);
  for(const entries of [
    [b,b],[{id:b.id,defaultState:b.defaultState}],[{...b,blockEntity:true}],[{...b,blockEntity:0}],
    [{...b,properties:{facing:'north',waterlogged:['false']}}],[{...b,defaultState:b.id}],
    [{...b,defaultState:b.id+'[facing=bogus,waterlogged=false]'}],[{...b,defaultState:'demo:other'}]
  ])await assert.rejects(output(b.id,entries));
  for(const s of [
    b.id+'[missing=west]',b.id+'[facing=left]',b.id+'[facing=east,facing=west]',
    b.id+'[facing=north]{Text:1}',b.id+'{Command:"say test"}','/setblock 1 2 3 minecraft:stone',
    'demo.town:kerb/unknown','minecraft:grass_block[snowy=invalid]'
  ])await assert.rejects(output(s,[b]));
  for(const id of ['minecraft:command_block','minecraft:chest','minecraft:invented']){
    const fake={id,defaultState:id,properties:{},blockEntity:false};
    await assert.rejects(output(id,[fake],{defaults:[...defaults,fake]}));
  }
  assert.deepEqual(await fs.readdir(folder),[]);
});

const modCatalog=path.resolve(__dirname,'../../forge/build/verification/mods-sample/host/config/mapstudio/catalog.json');
const modDesign=path.resolve(__dirname,'../../forge/build/verification/mods-electron/host/config/mapstudio/build.json');
if(require('node:fs').existsSync(modCatalog)&&require('node:fs').existsSync(modDesign)){
  test('offline round trip of the two-mod Electron design with a Forge registry',async t=>{
    const {args}=await fixture(t);
    const {blocks}=JSON.parse(await fs.readFile(modCatalog,'utf8'));
    const patch=JSON.parse(await fs.readFile(modDesign,'utf8'));
    await assert.rejects(createFlatWorld({...args,patch}),/未注册/);
    const out=await createFlatWorld({...args,patch,modBlocks:blocks});
    const w=await openWorld(out.path);
    const byChunk=new Map(),counts=new Map();
    for(const row of patch.changes){
      const key=(row[0]>>4)+','+(row[2]>>4);
      if(!byChunk.has(key))byChunk.set(key,[]);
      byChunk.get(key).push(row);
    }
    let affected=0;
    try{
      for(const group of byChunk.values()){
        const cx=group[0][0]>>4,cz=group[0][2]>>4;
        const c=await w.getChunk(cx,cz,true);
        let modded=false;
        for(const [x,y,z,i] of group){
          const s=patch.palette[i];
          assert.equal(blockAt(c,x,y,z),s);
          if(!s.startsWith('minecraft:')){
            counts.set(s,(counts.get(s)||0)+1);
            modded=true;
          }
        }
        if(modded)affected++;
        assert.equal(Object.hasOwn(await readRawChunk(out.path,cx,cz),'Heightmaps'),!modded);
      }
    }finally{await w.close();}
    assert.ok(counts.has('yuushya:asphalt'));
    assert.ok(counts.has('doomsday_decoration:cement'));
    t.diagnostic(out.changes+' cells read back, '+affected+' modded chunks, '+out.bytes+' bytes');
  });
}

// Optional acceptance run at both public limits. It uses a temporary 32 MiB
// output and a few hundred MiB of process memory, so keep routine CI light.
if(process.env.MAP_STUDIO_WORLD_LIMIT_TEST==='1'){
  test('500,000 edits across exactly 8,192 chunks, verified block-by-block',async t=>{
    const {args,patch}=await fixture(t);
    const palette=patch.palette=['minecraft:stone_bricks','minecraft:oak_log[axis=x]',
      'minecraft:yellow_concrete','minecraft:white_concrete','minecraft:air','minecraft:dirt','minecraft:water[level=0]'];
    const rows=Array.from({length:8192},()=>[]);
    patch.changes=Array.from({length:500000},(_,i)=>{
      const ix=i&8191,col=i>>>13;
      const x=((ix&127)-64)*16+(col&15),z=((ix>>>7)-32)*16+(col>>>4);
      const row=[x,64,z,i%palette.length,-1];
      rows[ix].push(row);
      return row;
    });
    const start=performance.now();
    const out=await createFlatWorld({...args,spawn:{x:4,y:65,z:15}});
    const saved=performance.now();
    assert.equal(out.chunks,8192);
    assert.equal(out.changes,500000);
    assert.equal(out.regions,8);
    const w=await openWorld(out.path,'minecraft:overworld',{cacheMiB:16});
    let checked=0;
    try{
      for(let i=0;i<rows.length;i+=24){
        const group=rows.slice(i,i+24);
        const chunks=await w.getChunks(group.map(r=>[r[0][0]>>4,r[0][2]>>4]),true);
        for(const [j,c] of chunks.entries())for(const [x,y,z,id] of group[j]){
          assert.equal(blockAt(c,x,y,z),palette[id]);
          checked++;
        }
      }
      assert.equal(checked,500000);
      t.diagnostic('Write '+Math.round(saved-start)+' ms, re-open and verify '+
        Math.round(performance.now()-saved)+' ms, '+out.bytes+' bytes');
    }finally{await w.close();}
  });
}
