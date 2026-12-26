'use strict';

// node tools/sparse.cjs <parent-directory> [--benchmark]
// Always creates a new child. This synthetic Java 1.20.1 fixture exercises
// region discovery and actual block decoding, without copying an existing save.
const fs = require('node:fs/promises');
const path = require('node:path');
const zlib = require('node:zlib');
const {performance} = require('node:perf_hooks');
const {openWorld, blockAt} = require('../world/index.cjs');

const MiB = 1024 * 1024;
const SECTOR = 4096;
const VERSION = 3465;
const STAMP = 1704067200;
const SIDE = 25;  // One guard chunk around each 23x23 acceptance window.
const CENTERS = [
  [0, 0],
  [-10003, 20481],
  // Exercise the same negative-coordinate jump in the chunk API as well.
  [-10003 * 16 + 8, 20481 * 16 + 8]
];

// The writer uses only BMP characters other than NUL, so UTF-8 is identical
// to Java modified UTF-8 for every tag in this controlled fixture.
const cat = a => Buffer.concat(a);
const byte = n => [1, Buffer.from([n & 255])];
const i32 = n => {const b=Buffer.alloc(4); b.writeInt32BE(n); return b;};
const int = n => [3, i32(n)];
const long = n => {const b=Buffer.alloc(8); b.writeBigInt64BE(BigInt(n)); return [4,b];};
const str = s => {
  const b=Buffer.from(s);
  return cat([Buffer.from([b.length >>> 8,b.length & 255]),b]);
};
const string = s => [8,str(s)];
const compound = o => cat([...Object.entries(o).map(([k,[type,value]])=>cat([Buffer.from([type]),str(k),value])),Buffer.from([0])]);
const obj = o => [10,compound(o)];
const list = (type,a) => [9,cat([Buffer.from([type]),i32(a.length),...a])];
const root = o => cat([Buffer.from([10,0,0]),compound(o)]);

function level() {
  const dimensions = {};
  for(const [dim,preset] of [['overworld','overworld'],['the_nether','nether'],['the_end','end']]){
    const source=preset==='end'?{type:string('minecraft:the_end')}:
      {type:string('minecraft:multi_noise'),preset:string('minecraft:'+preset)};
    dimensions['minecraft:'+dim]=obj({type:string('minecraft:'+dim),generator:obj({
      type:string('minecraft:noise'),settings:string('minecraft:'+preset),biome_source:obj(source)
    })});
  }
  return zlib.gzipSync(root({Data:obj({
    LevelName:string('方域 · 稀疏河谷测试'),DataVersion:int(VERSION),version:int(19133),
    Version:obj({Name:string('1.20.1'),Id:int(VERSION),Series:string('main'),Snapshot:byte(0)}),
    SpawnX:int(0),SpawnY:int(65),SpawnZ:int(0),initialized:byte(1),
    LastPlayed:long(STAMP*1000),Time:long(6000),DayTime:long(6000),GameType:int(1),
    Difficulty:byte(1),hardcore:byte(0),allowCommands:byte(0),
    WorldGenSettings:obj({seed:long(68425),generate_features:byte(0),bonus_chest:byte(0),dimensions:obj(dimensions)}),
    DataPacks:obj({Enabled:list(8,[str('vanilla')]),Disabled:list(8,[])})
  })}));
}

// Pack each value wholly within a single 64-bit word. Use the same routine
// for 4/5-bit block IDs and 9-bit heights relative to the world's minimum Y.
function packed(values,bits){
  const per=Math.floor(64/bits), count=Math.ceil(values.length/per);
  const b=Buffer.alloc(4+8*count);
  b.writeInt32BE(count);
  for(let pos=4,i=0;i<values.length;pos+=8){
    let word=0n;
    for(let k=0;k<per&&i<values.length;k++,i++)word|=BigInt(values[i])<<BigInt(bits*k);
    b.writeBigUInt64BE(word,pos);
  }
  return [12,b];
}
const names=[
  'air','stone','dirt','grass_block','water','sand','gravel','black_concrete',
  'smooth_stone','yellow_concrete','white_concrete','stone_bricks',
  'oak_log','oak_leaves','cherry_log','cherry_leaves','spruce_log','spruce_leaves',
  'deepslate','bedrock'
];
const [
  AIR,STONE,DIRT,GRASS,WATER,SAND,GRAVEL,ROAD,WALK,YELLOW,WHITE,BRICK,
  OAK,LEAVES,CHERRY,PINK,SPRUCE,NEEDLES,SLATE,BEDROCK
]=names.map((_,i)=>i);
const palette=names.map(name=>{
  const entry={Name:string('minecraft:'+name)};
  if(name.endsWith('_log'))entry.Properties=obj({axis:string('y')});
  if(name.endsWith('_leaves'))entry.Properties=obj({persistent:string('true'),distance:string('1'),waterlogged:string('false')});
  if(name==='grass_block')entry.Properties=obj({snowy:string('false')});
  if(name==='water')entry.Properties=obj({level:string('0')});
  return compound(entry);
});
const leaves=n=>n===LEAVES||n===PINK||n===NEEDLES;
const biome=obj({palette:list(8,[str('minecraft:plains')])});
function section(y,blocks){
  const states={};
  if(typeof blocks==='number'){
    states.palette=list(10,[palette[blocks]]);
  }else{
    const ids=new Uint8Array(names.length).fill(255),entries=[];
    for(let i=0;i<4096;i++){
      const type=blocks[i];
      if(ids[type]===255){
        ids[type]=entries.length;
        entries.push(palette[type]);
      }
      blocks[i]=ids[type];
    }
    states.palette=list(10,entries);
    if(entries.length>1)states.data=packed(blocks,Math.max(4,Math.ceil(Math.log2(entries.length))));
  }
  return compound({Y:byte(y),block_states:obj(states),biomes:biome});
}

const constantSections=Array.from({length:24},(_,i)=>{
  const y=i-4;
  if(y===-4)return section(y,new Uint8Array(4096).fill(SLATE).fill(BEDROCK,0,256));
  return section(y,y<0?SLATE:y<3?STONE:AIR);
});
const extraTags={
  DataVersion:int(VERSION),yPos:int(-4),Status:string('minecraft:full'),
  LastUpdate:long(6000),InhabitedTime:long(0),isLightOn:byte(0),
  block_entities:list(10,[]),block_ticks:list(10,[]),fluid_ticks:list(10,[]),
  PostProcessing:list(9,Array(24).fill(list(2,[])[1])),
  structures:obj({starts:obj({}),References:obj({})})
};
const smooth=t=>{t=Math.min(1,Math.max(0,t));return t*t*(3-2*t);};
const mix=(a,b,t)=>a+(b-a)*smooth(t);
function hash(x,z){
  let n=Math.imul(x,1597334677)^Math.imul(z,3812015801);
  n=Math.imul(n^(n>>>16),2246822507);
  return (n^(n>>>13))>>>0;
}

// Continuous world-space functions, evaluated across chunk seams. Both
// viewpoints show a river, an elevated bridge and a junction on level ground.
const SEA=61;
function column(x,z,phase){
  const river=(phase===1?-1:1)*(35+11*Math.sin(z/32+phase)+4*Math.sin(z/11));
  const bank=Math.abs(x-river)-(9+2*Math.cos(z/24));
  const road=z-Math.round(5*Math.sin(x/39)+8*Math.sin(x/74));
  const branch=x-(phase===1?1:-1)*Math.round(38+10*Math.sin(z/44));
  const across=Math.abs(road),side=Math.abs(branch),dist=Math.min(across-5,side-3);
  const hill=68+6*Math.sin((x-z)/37+phase)+4*Math.cos(z/22)+1.6*Math.sin((2*x+z)/13);
  const slope=mix(64,hill,(dist-2)/30);
  const h=bank<0?Math.round(mix(61,56,-bank/6)):Math.round(mix(62,slope,bank/13));
  return {bank,h,across,side,dist};
}

function landscape(x0,z0,phase){
  // Bedrock through Y=47 and the upper air sections are shared. Only the
  // surface, shoreline and canopy change between chunks.
  const cells=new Uint8Array(4096*3);
  const set=(x,y,z,id)=>{cells[(y-48)*256+z*16+x]=id;};
  for(let z=0;z<16;z++)for(let x=0;x<16;x++){
    const X=x0+x,Z=z0+z;
    const {bank,h,across,side,dist}=column(X,Z,phase);
    const beach=bank<2.5;
    for(let y=48;y<h;y++)set(x,y,z,y<h-3?STONE:beach?SAND:DIRT);
    set(x,h,z,beach?(hash(X,Z)%7===0?GRAVEL:SAND):GRASS);
    for(let y=h+1;y<=SEA;y++)set(x,y,z,WATER);
    if(dist>0)continue;
    const main=across<=5,d=main?across:side;
    const edge=main?4:3,join=across<=5&&side<=3;
    let tile=ROAD;
    if(!join){
      if(d>=edge)tile=WALK;
      else if(d===edge-1)tile=WHITE;
      else if(d===0&&((main?X:Z)&7)<4)tile=YELLOW;
    }
    if(bank<4&&across===5)set(x,65,z,BRICK);
    if(bank<0&&across>=3&&(X&7)===0)for(let y=h+1;y<=62;y++)set(x,y,z,BRICK);
    set(x,63,z,BRICK);
    set(x,64,z,tile);
  }
  // Consider trees rooted in adjacent chunks as well as in this one.
  for(let gz=Math.floor((z0-3)/8);gz<=Math.floor((z0+18)/8);gz++)
    for(let gx=Math.floor((x0-3)/8);gx<=Math.floor((x0+18)/8);gx++){
      const r=hash(gx, gz+phase*77);
      const x=gx*8+2+(r&3),z=gz*8+2+((r>>>2)&3);
      if((r>>>4)%100>44+23*Math.sin((x+z)/21))continue;
      const {h,bank,dist}=column(x,z,phase);
      if(dist<4||bank<4||h<=SEA)continue;
      const wood=r%9===0?CHERRY:r%3===1?SPRUCE:OAK;
      const top=h+4+(r>>>12)%3;
      for(let dz=-2;dz<=2;dz++)for(let dx=-2;dx<=2;dx++){
        const X=x+dx-x0,Z=z+dz-z0;
        if(X<0||X>15||Z<0||Z>15)continue;
        if(!dx&&!dz)for(let y=h+1;y<=top;y++)set(X,y,Z,wood);
        for(let dy=-2;dy<=2;dy++){
          if(!dx&&!dz&&dy<=0)continue;
          const radius=wood===SPRUCE?[5,2,4,1,0][dy+2]:[4,5,5,4,1][dy+2];
          if(dx*dx+dz*dz<=radius)set(X,top+dy,Z,wood+1);
        }
      }
    }
  const surface=new Uint16Array(256),dry=new Uint16Array(256),floor=new Uint16Array(256);
  for(let i=0;i<256;i++)for(let j=47;j>=0;j--){
    const id=cells[j*256+i];
    if(id===AIR)continue;
    const encoded=48+j+1+64;
    if(!surface[i])surface[i]=encoded;
    if(!dry[i]&&!leaves(id))dry[i]=encoded;
    if(!floor[i]&&id!==WATER)floor[i]=encoded;
    if(dry[i]&&floor[i])break;
  }
  const sections=constantSections.slice();
  for(let i=0;i<3;i++)sections[7+i]=section(i+3,cells.subarray(i*4096,(i+1)*4096));
  const heights=packed(surface,9);
  return {sections:list(10,sections),Heightmaps:obj({
    WORLD_SURFACE:heights,MOTION_BLOCKING:heights,OCEAN_FLOOR:packed(floor,9),MOTION_BLOCKING_NO_LEAVES:packed(dry,9)
  })};
}

function districtRegions(){
  const result=new Map();
  for(const [phase,[x,z]] of CENTERS.entries()){
    const r=(SIDE-1)/2;
    for(let dz=-r;dz<=r;dz++)for(let dx=-r;dx<=r;dx++){
      const cx=Math.floor(x/16)+dx,cz=Math.floor(z/16)+dz;
      const rx=Math.floor(cx/32),rz=Math.floor(cz/32),key=rx+','+rz;
      if(!result.has(key))result.set(key,{rx,rz,chunks:[]});
      result.get(key).chunks.push({cx,cz,x0:cx*16-x,z0:cz*16-z,phase});
    }
  }
  return [...result.values()];
}

// Reuse a selection of actual landscape samples for distant one-chunk regions.
// Every record still has its own correct coordinates and zlib stream.
function isolated(i,samples){
  const rx=(i-2048)*23+10,rz=(i*15239%91009)-45504;
  const cx=rx*32+(i&31),cz=rz*32+((i>>>5)&31);
  return {rx,rz,chunks:[{cx,cz,sample:samples[i%samples.length]}]};
}
function regionBytes({rx,rz,chunks}){
  const file=Buffer.alloc((2+chunks.length)*SECTOR);
  for(let i=0;i<chunks.length;i++){
    const {cx,cz,sample,x0,z0,phase}=chunks[i];
    if((cx>>5)!==rx||(cz>>5)!==rz)throw Error('合成区块索引错误');
    const slot=((cz&31)*32+(cx&31))*4,sector=i+2,offset=sector*SECTOR;
    const raw=root({...extraTags,xPos:int(cx),zPos:int(cz),...(sample??landscape(x0,z0,phase))});
    const bytes=zlib.deflateSync(raw);
    // A fixed one-sector payload permits a strict preflight disk bound.
    if(bytes.length+5>SECTOR||file[slot+3])throw Error('合成区块大小或索引异常');
    file.writeUIntBE(sector,slot,3);
    file[slot+3]=1;
    file.writeUInt32BE(STAMP,SECTOR+slot);
    file.writeUInt32BE(bytes.length+1,offset);
    file[offset+4]=2;
    bytes.copy(file,offset+5);
  }
  return file;
}

async function prepare(dir){
  if(typeof dir!=='string'||!dir.trim())throw Error('请指定测试输出的父目录');
  const target=path.resolve(dir);
  // Never create a fixture in a user's existing save, even under a symlink.
  let parent=target;
  while(true){
    try{parent=await fs.realpath(parent);break;}
    catch(e){
      if(e.code!=='ENOENT'||parent===path.dirname(parent))throw e;
      parent=path.dirname(parent);
    }
  }
  for(let current=parent;;current=path.dirname(current)){
    const entry=await fs.lstat(path.join(current,'level.dat')).catch(e=>{
      if(e.code!=='ENOENT')throw e;
    });
    if(entry)throw Error('输出路径位于已有存档中，请选择独立的测试目录');
    if(current===path.dirname(current))break;
  }
  const {bsize,bavail}=await fs.statfs(parent);
  if(!(bsize>0&&bsize*bavail>=192*MiB))throw Error('剩余空间不足 192 MiB，取消合成世界生成');
  await fs.mkdir(target,{recursive:true});
  return {base:await fs.realpath(target),bsize};
}

async function sparse(dir){
  const {base,bsize}=await prepare(dir);
  const groups=districtRegions();
  const dat=level(),allocate=n=>Math.ceil(n/bsize)*bsize;
  const fixed=allocate(dat.length)+groups.reduce((sum,r)=>sum+allocate((2+r.chunks.length)*SECTOR),0);
  const count=[4096,3072,2048].find(n=>fixed+(n-groups.length)*allocate(3*SECTOR)<90*MiB);
  if(!count)throw Error('磁盘分配单元过大，无法在 100 MiB 内安全创建两千个有效区域文件');
  const samples=Array.from({length:16},(_,i)=>landscape((i%4-1)*16,((i>>2)-2)*16,i%3));
  for(let i=0;groups.length<count;i++)groups.push(isolated(i,samples));

  const folder=await fs.mkdtemp(path.join(base,'mc-map-sparse-'));
  const region=path.join(folder,'region');
  try{
    await fs.mkdir(region);
    for(let i=0;i<groups.length;i+=8){
      const results=await Promise.allSettled(groups.slice(i,i+8).map(async group=>{
        const name='r.'+group.rx+'.'+group.rz+'.mca';
        await fs.writeFile(path.join(region,name),regionBytes(group),{flag:'wx'});
      }));
      const failed=results.find(r=>r.status==='rejected');
      if(failed)throw failed.reason;
    }
    // Publish metadata last. A partially written fixture cannot be opened as
    // a valid world while generation is in progress.
    await fs.writeFile(path.join(folder,'level.dat'),dat,{flag:'wx'});
    return folder;
  }catch(error){
    const real=await fs.realpath(folder).catch(()=>null);
    if(real===folder&&path.dirname(real)===base&&/^mc-map-sparse-[a-z0-9]{6}$/i.test(path.basename(real)))
      await fs.rm(real,{recursive:true,force:false,maxRetries:3});
    throw error;
  }
}

const round=n=>Math.round(n*100)/100;
const now=()=>performance.now();
function square([x,z],radius){
  const out=[];
  for(let j=-radius;j<=radius;j++)for(let i=-radius;i<=radius;i++)out.push([Math.floor(x/16)+i,Math.floor(z/16)+j]);
  return out;
}
async function visit(w,coords,detail){
  const t=now();
  for(let i=0;i<coords.length;i+=24){
    const chunks=await w.getChunks(coords.slice(i,i+24),detail);
    for(const c of chunks){
      if(!c||c.partial)throw Error('测试区块缺失或未完整生成');
      if(detail&&blockAt(c,c.cx*16,c.heights[0],c.cz*16)!==c.palette[c.top[0]])throw Error('区块表面与详细方块不一致');
    }
  }
  return round(now()-t);
}

// Cold means no decoded-chunk cache entry. The OS file cache may be warm.
// Timings include reads, inflation, NBT parsing, decoding and return copies,
// and do not include Electron IPC, meshing, GPU rendering or save generation.
async function benchmark(dir){
  const start=now();
  const w=await openWorld(path.resolve(dir));
  const result={node:process.version,openMs:round(now()-start),regions:w.info.regionCount};
  try{
    const listed=now();
    const regions=w.regions();
    result.listMs=round(now()-listed);
    if(w.stats().decoded!==0||w.stats().regionReads!==0)throw Error('打开存档时意外进行了区块解码或区域读取');
    const districts=districtRegions();
    const sparseCount=regions.length-districts.length;
    if(w.info.name!=='方域 · 稀疏河谷测试'||sparseCount<2000)throw Error('请使用本脚本生成的稀疏测试世界');
    result.views=[];
    for(const center of CENTERS){
      const coords=square(center,4);
      const cold81DetailMs=await visit(w,coords,true);
      const warm=[];
      for(let i=0;i<7;i++)warm.push(await visit(w,coords,true));
      result.views.push({center,cold81DetailMs,warm81MedianMs:warm.sort((a,b)=>a-b)[3]});
    }
    await w.invalidate();
    for(const view of result.views){
      const coords=square(view.center,11);
      view.surface529Ms=await visit(w,coords,false);
      view.detail529Ms=await visit(w,coords,true);
    }
    const ids=regions.filter(([x,z])=>!districts.some(g=>g.rx===x&&g.rz===z)).slice(0,128);
    const t=now(),coords=[];
    for(let i=0;i<ids.length;i+=8){
      const part=ids.slice(i,i+8);
      const masks=await Promise.all(part.map(([x,z])=>w.regionMask(x,z)));
      for(let j=0;j<masks.length;j++){
        const k=masks[j].indexOf(1);
        if(k<0)throw Error('远处区域缺少有效区块');
        coords.push([part[j][0]*32+(k&31),part[j][1]*32+(k>>5)]);
      }
    }
    result.sparseMasks128Ms=round(now()-t);
    result.sparseDetail128Ms=await visit(w,coords,true);
    const stats=w.stats();
    result.cache={decoded:stats.decoded,retained:stats.cached,regions:stats.regions,estimatedMiB:round(stats.bytes/MiB)};
    // Account for actual region lengths only after the timed passes, to avoid
    // pre-warming file metadata for the distant-region benchmark.
    let regionBytes=0;
    for(let i=0;i<regions.length;i+=32){
      const entries=await Promise.all(regions.slice(i,i+32).map(([rx,rz])=>
        fs.stat(path.resolve(dir,'region','r.'+rx+'.'+rz+'.mca'))));
      for(const item of entries)regionBytes+=item.size;
    }
    result.logicalMiB=round((regionBytes+(await fs.stat(path.resolve(dir,'level.dat'))).size)/MiB);
    result.fullChunks=regionBytes/SECTOR-2*regions.length;
    if(result.fullChunks!==sparseCount+CENTERS.length*SIDE*SIDE||result.logicalMiB>=100)
      throw Error('合成区域文件总量异常');
    return result;
  }finally{await w.close();}
}

module.exports=sparse;
module.exports.sparse=sparse;
module.exports.benchmark=benchmark;

async function main(argv){
  const args=argv.filter(a=>a!=='--benchmark');
  if(args.length!==1||args[0].startsWith('--'))throw Error('用法：node tools/sparse.cjs <测试父目录> [--benchmark]');
  const t=now();
  const dir=await sparse(args[0]);
  console.log(JSON.stringify({dir,generationMs:round(now()-t)},null,2));
  if(argv.includes('--benchmark'))console.log(JSON.stringify(await benchmark(dir),null,2));
}
if(require.main===module)main(process.argv.slice(2)).catch(e=>{console.error(e);process.exitCode=1;});
