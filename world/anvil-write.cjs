'use strict';

// Minecraft Java 1.20.1 output for a new, independent flat world only.
// This module has no filesystem access or region-replacement operations.
const zlib=require('node:zlib');
const VERSION=3465, SECTOR=4096;
const cat = a => Buffer.concat(a);
const byte = n => [1, Buffer.from([n & 255])];
const i32 = n => {const b=Buffer.alloc(4); b.writeInt32BE(n); return b;};
const int = n => [3, i32(n)];
const long = n => {const b=Buffer.alloc(8); b.writeBigInt64BE(BigInt(n)); return [4,b];};
// Java modified UTF-8 encodes both halves of surrogate pairs separately.
function str(s){
  const b=Buffer.alloc(2+s.length*3);
  let j=2;
  for(let i=0;i<s.length;i++){
    const c=s.charCodeAt(i);
    if(c&&c<=127)b[j++]=c;
    else if(c<=2047){b[j++]=192|(c>>>6);b[j++]=128|(c&63);}
    else{b[j++]=224|(c>>>12);b[j++]=128|((c>>>6)&63);b[j++]=128|(c&63);}
  }
  b.writeUInt16BE(j-2);
  return b.subarray(0,j);
}
const string = s => [8,str(s)];
const compound = o => cat([...Object.entries(o).map(([k,[type,value]])=>cat([Buffer.from([type]),str(k),value])),Buffer.from([0])]);
const obj = o => [10,compound(o)];
const list = (type,a) => [9,cat([Buffer.from([type]),i32(a.length),...a])];
const root = o => cat([Buffer.from([10,0,0]),compound(o)]);

function levelData({name,spawn,layers,now}) {
  const dimensions={
    'minecraft:overworld':obj({
      type:string('minecraft:overworld'),
      generator:obj({type:string('minecraft:flat'),settings:obj({
        biome:string('minecraft:plains'),features:byte(0),lakes:byte(0),
        structure_overrides:list(8,[]),
        layers:list(10,layers.map(({id,height})=>compound({block:string(id),height:int(height)})))
      })})
    })
  };
  for(const [dim,preset] of [['the_nether','nether'],['the_end','end']]){
    const source=preset==='end'?{type:string('minecraft:the_end')}:
      {type:string('minecraft:multi_noise'),preset:string('minecraft:'+preset)};
    dimensions['minecraft:'+dim]=obj({type:string('minecraft:'+dim),generator:obj({
      type:string('minecraft:noise'),settings:string('minecraft:'+preset),biome_source:obj(source)
    })});
  }
  const compressed=zlib.gzipSync(root({Data:obj({
    LevelName:string(name),DataVersion:int(VERSION),version:int(19133),
    Version:obj({Name:string('1.20.1'),Id:int(VERSION),Series:string('main'),Snapshot:byte(0)}),
    SpawnX:int(spawn.x),SpawnY:int(spawn.y),SpawnZ:int(spawn.z),initialized:byte(1),
    LastPlayed:long(now),Time:long(6000),DayTime:long(6000),GameType:int(1),
    Difficulty:byte(0),hardcore:byte(0),allowCommands:byte(0),
    GameRules:obj({spawnRadius:string('0')}),
    DragonFight:obj({NeedsStateScanning:byte(1),DragonKilled:byte(0),PreviouslyKilled:byte(0)}),
    WorldGenSettings:obj({seed:long(68425),generate_features:byte(0),bonus_chest:byte(0),dimensions:obj(dimensions)}),
    DataPacks:obj({Enabled:list(8,[str('vanilla')]),Disabled:list(8,[])})
  })}));
  // Match the original Windows example archives on every host. Only the
  // gzip OS field varies here. It is outside the NBT payload and its CRC.
  compressed[9]=10;
  return compressed;
}

// Pack each value wholly within a single 64-bit word. Use the same routine
// for 4–12-bit block IDs, 1–6-bit biome IDs and 9-bit relative heights.
function packed(values,bits){
  const per=Math.floor(64/bits), count=Math.ceil(values.length/per);
  const b=Buffer.alloc(4+8*count);
  b.writeInt32BE(count);
  for(let pos=4,i=0;i<values.length;pos+=8){
    // Keep 32-bit halves so an export spanning thousands of chunks does
    // not allocate a BigInt per block. Entries may cross the 32-bit seam.
    let lo=0,hi=0;
    for(let k=0;k<per&&i<values.length;k++,i++){
      const shift=bits*k,v=values[i];
      if(shift>=32)hi|=v<<(shift-32);
      else{
        lo|=v<<shift;
        if(shift+bits>32)hi|=v>>>(32-shift);
      }
    }
    b.writeUInt32BE(hi>>>0,pos);
    b.writeUInt32BE(lo>>>0,pos+4);
  }
  return [12,b];
}
function blockTag(name,props){
  const data={Name:string(name)};
  if(props.size)data.Properties=obj(Object.fromEntries([...props].map(([k,v])=>[k,string(v)])));
  return compound(data);
}
const plains='minecraft:plains',defaultBiome=obj({palette:list(8,[str(plains)])});

function biomeTag(section){
  if(!section)return defaultBiome;
  const entries=[],indices=new Map(),cells=new Uint8Array(64);
  for(let i=0;i<64;i++){
    const id=section[i]??plains;
    if(!indices.has(id)){
      indices.set(id,entries.length);
      entries.push(str(id));
    }
    cells[i]=indices.get(id);
  }
  const tag={palette:list(8,entries)};
  if(entries.length>1)tag.data=packed(cells,Math.ceil(Math.log2(entries.length)));
  return obj(tag);
}
const extraTags={
  DataVersion:int(VERSION),yPos:int(-4),Status:string('minecraft:full'),
  LastUpdate:long(6000),InhabitedTime:long(0),isLightOn:byte(0),
  block_entities:list(10,[]),block_ticks:list(10,[]),fluid_ticks:list(10,[]),
  PostProcessing:list(9,Array(24).fill(list(2,[])[1])),
  structures:obj({starts:obj({}),References:obj({})})
};

function encodeSection(s,blocks,palette,biomes){
  const indices=new Map(),entries=[];
  for(let i=0;i<blocks.length;i++){
    const type=blocks[i];
    let n=indices.get(type);
    if(n===undefined){
      n=entries.length;
      indices.set(type,n);
      entries.push(palette[type].tag);
    }
    blocks[i]=n;
  }
  const states={palette:list(10,entries)};
  if(entries.length>1)states.data=packed(blocks,Math.max(4,Math.ceil(Math.log2(entries.length))));
  return compound({Y:byte(s-4),block_states:obj(states),biomes:biomeTag(biomes)});
}

function heightmaps(chunk,columns,base,palette,ground){
  // Height values are first-free Y relative to -64, not the surface block Y.
  const plain=ground+65;
  const surface=new Uint16Array(256).fill(plain);
  const floor=surface.slice(),motion=surface.slice(),dry=surface.slice();
  for(let col=0;col<256;col++){
    if(!columns[col])continue;
    let need=15;
    for(let h=Math.max(plain,columns[col]);need&&h>0;h--){
      const k=(h-1)*256+col;
      const mask=palette[chunk.edits.get(k)??base[h-1]].mask&need;
      if(mask&1)surface[col]=h;
      if(mask&2)floor[col]=h;
      if(mask&4)motion[col]=h;
      if(mask&8)dry[col]=h;
      need&=~mask;
    }
    if(need)throw Error('新世界基岩层不完整');
  }
  return obj({
    WORLD_SURFACE:packed(surface,9),OCEAN_FLOOR:packed(floor,9),
    MOTION_BLOCKING:packed(motion,9),MOTION_BLOCKING_NO_LEAVES:packed(dry,9)
  });
}

function chunkEncoder({base,palette,ground}){
  const sectionBlocks=s=>{
    const cells=new Uint32Array(4096);
    for(let y=0;y<16;y++)cells.fill(base[s*16+y],256*y,256*(y+1));
    return cells;
  };
  // A road tile generally edits one section. Share the other 23 as immutable
  // encoded NBT and only allocate buffers for modified sections.
  const templates=Array.from({length:24},(_,s)=>encodeSection(s,sectionBlocks(s),palette));
  return chunk=>{
    // A Forge registry export lists properties, not the motion predicates of
    // a modded block. Omit all four maps for these chunks so Minecraft primes
    // them on load using the installed mods. Pure vanilla chunks keep theirs.
    const columns=chunk.modColumns?null:new Uint16Array(256),dirty=new Map();
    for(const [k,id] of chunk.edits){
      const s=k>>>12;
      if(!dirty.has(s))dirty.set(s,sectionBlocks(s));
      dirty.get(s)[k&4095]=id;
      if(columns)columns[k&255]=Math.max(columns[k&255],(k>>>8)+1);
    }
    for(const s of chunk.biomes?.keys()??[])if(!dirty.has(s))dirty.set(s,sectionBlocks(s));
    const sections=templates.slice();
    for(const [s,blocks] of dirty)sections[s]=encodeSection(s,blocks,palette,chunk.biomes?.get(s));
    const tags={...extraTags,xPos:int(chunk.cx),zPos:int(chunk.cz),sections:list(10,sections)};
    if(columns)tags.Heightmaps=heightmaps(chunk,columns,base,palette,ground);
    const raw=root(tags);
    if(raw.length>32*1024*1024)throw Error('单个区块解压后超过 32 MiB，请减少不同方块状态');
    // Detach short payloads from zlib's larger output slab while the other
    // regions are being preflighted for available disk capacity.
    const body=Buffer.from(zlib.deflateSync(raw));
    if(body.length+5>255*SECTOR)throw Error('单个区块超出 Anvil 内部扇区上限，请减少不同方块状态');
    return body;
  };
}

function prepareRegion(group,encode){
  const records=[];
  let sectors=2;
  for(const chunk of group.chunks){
    const body=encode(chunk);
    const slot=((chunk.cz&31)*32+(chunk.cx&31))*4;
    const count=Math.ceil((5+body.length)/SECTOR);
    records.push({slot,body,start:sectors,count});
    sectors+=count;
  }
  return {file:'r.'+group.rx+'.'+group.rz+'.mca',records,length:sectors*SECTOR};
}
function regionData({length,records},now){
  const bytes=Buffer.alloc(length);
  for(const {slot,body,start,count} of records){
    bytes.writeUIntBE(start,slot,3);
    bytes[slot+3]=count;
    bytes.writeUInt32BE(Math.floor(now/1000),SECTOR+slot);
    const offset=start*SECTOR;
    bytes.writeUInt32BE(body.length+1,offset);
    bytes[offset+4]=2;
    body.copy(bytes,offset+5);
  }
  return bytes;
}

module.exports={levelData,blockTag,chunkEncoder,prepareRegion,regionData};
