'use strict';

// Read-only timing. Default to a disposable superflat fixture, or use --stress
// for a sparse fixture. Only read a saved world if explicitly passed a path.
const path = require('node:path');
const fs = require('node:fs/promises');
const {performance} = require('node:perf_hooks');
const {openWorld, blockAt} = require('./index.cjs');

const mib = n => Math.round(n * 100 / 1048576) / 100;
const now = () => performance.now();
const ms = n => Math.round(n * 100) / 100;
function percentile(values, p) {
  const sorted = values.slice().sort((a,b)=>a-b);
  return ms(sorted[Math.max(0,Math.ceil(p*sorted.length)-1)]);
}
const area = (x,z,r) => {
  const coords = [];
  for (let i=-r; i<=r; i++) for (let j=-r; j<=r; j++) coords.push([x+i,z+j]);
  return coords;
};
async function visit(w, coords, detail, step = 32) {
  let loaded = 0, full = 0, verified = 0, sections = 0;
  const t = now();
  for(let i=0;i<coords.length;i+=step){
    const batch=await w.getChunks(coords.slice(i,i+step),detail);
    for(const c of batch){
      if (!c) continue;
      loaded++;
      if(!c.partial)full++;
      if(detail) {
        sections+=c.sections.length;
        if(c.top[0] && blockAt(c,c.cx*16,c.heights[0],c.cz*16)!==c.palette[c.top[0]])throw Error('Top mismatch');
        verified++;
      }
    }
  }
  return {ms:ms(now()-t),requested:coords.length,loaded,full,verified,sections};
}

async function benchmark(dir, mode) {
  const stress=mode==='sparse-synthetic';
  const t=now();
  const w=await openWorld(dir,'minecraft:overworld',{regionLimit:16,cacheMiB:stress?12:96,concurrency:5});
  const result={mode,openMs:ms(now()-t),node:process.version,regions:w.info.regionCount};
  try {
    const x=stress?7:Math.floor(w.info.spawn.x/16),z=stress?7:Math.floor(w.info.spawn.z/16);
    const view=area(x,z,4);
    result.first81Detailed=await visit(w,view,true);
    const warm=[];
    for(let i=0;i<11;++i)warm.push((await visit(w,view,true)).ms);
    result.warm81MedianMs=percentile(warm,.5);
    result.warm81P95Ms=percentile(warm,.95);
    await w.invalidate();
    const indexTime=now();
    const regions=w.regions();
    const all=[];
    const sampleCount=Math.min(regions.length,stress?4096:48);
    for(let k=0;k<sampleCount;k+=8) {
      const slice=regions.slice(k,Math.min(k+8,sampleCount));
      const masks=await Promise.all(slice.map(([rx,rz])=>w.regionMask(rx,rz)));
      for(const [n,[rx,rz]] of slice.entries()){
        for(let i=0;i<1024&&all.length<8192;i++)if(masks[n][i]===1)all.push([rx*32+i%32,rz*32+(i>>5)]);
      }
    }
    result.regionIndex={ms:ms(now()-indexTime),sampleCount,entries:all.length};
    result.surface=await visit(w,all,false);
    result.detail=await visit(w,all,true);
    const stats=w.stats();
    result.cache={chunks:stats.cached,retainedRegions:stats.regions,estimatedMiB:mib(stats.bytes),entriesDecoded:stats.decoded};
    result.heapMiB=mib(process.memoryUsage().heapUsed);
    result.rssMiB=mib(process.memoryUsage().rss);
    if(stress && (stats.bytes>12*1048576 || stats.regions>16 || result.detail.full!==all.length))throw Error('Cache/sampling assertion failed');
    return result;
  } finally {await w.close();}
}

async function stress() {
  const {temporary,metadata,region,chunk,section}=require('./test/fixtures.cjs');
  const temp=await temporary();
  const f=path.join(temp.dir,'region');
  try {
    await fs.writeFile(path.join(temp.dir,'level.dat'),metadata());
    const materials=['minecraft:air','minecraft:stone','minecraft:bricks','minecraft:gold_block','minecraft:iron_block',
      'minecraft:grass_block','minecraft:glass','minecraft:gravel','minecraft:sand','minecraft:oak_planks',
      'minecraft:water','minecraft:stone_bricks','minecraft:dirt','minecraft:clay','minecraft:andesite',
      'minecraft:glass_pane','minecraft:birch_planks','minecraft:terracotta','minecraft:obsidian'];
    const packed=Array.from({length:10},(_,n)=>section(n-4,materials,p=>{
      if(n<3)return 1+(p%9===0?(p+n)%15:0);
      const x=p&15,z=(p>>4)&15,y=p>>8;
      if(x<2||z<2||x>13||z>13)return 0;
      return (x===2||z===2||x===13||z===13||!(y%5))?1+((x+y+z+n)%18):0;
    }));
    const dense=[];
    for(let z=0;z<16;z++)for(let x=0;x<16;x++)dense.push({cx:x,cz:z,raw:chunk(x,z,packed)});
    await region(f,0,0,dense);
    // 512 widely separated region files. The gaps are not populated or
    // allocated. Which region is being looked at cannot affect cache size.
    for(let k=0;k<512;k+=8){
      const tasks=[];
      for(let i=k;i<k+8;i++){
        const rx=(i-256)*137,rz=(i%15)*41+11;
        const cx=rx*32+(i&31),cz=rz*32+(i>>5);
        tasks.push(region(f,rx,rz,[{cx,cz,raw:chunk(cx,cz,packed)}]));
      }
      await Promise.all(tasks);
    }
    return await benchmark(temp.dir,'sparse-synthetic');
  } finally {await temp.cleanup();}
}

async function main(){
  const args=process.argv.slice(2);
  const custom=args.find(v=>!v.startsWith('--'));
  if(custom){
    console.log(JSON.stringify(await benchmark(path.resolve(custom),'local-read-only'),null,2));
  } else if(!args.length) {
    const temp=await require('./test/fixtures.cjs').superflat();
    try {
      console.log(JSON.stringify(await benchmark(temp.dir,'superflat-synthetic'),null,2));
    } finally {await temp.cleanup();}
  } else if(!args.includes('--stress')) {
    throw Error('请指定已有存档的完整目录，或传 --stress 运行稀疏区块测试。');
  }
  if(args.includes('--stress')) console.log(JSON.stringify(await stress(),null,2));
}
if(require.main===module)main().catch(e=>{console.error(e);process.exitCode=1;});
