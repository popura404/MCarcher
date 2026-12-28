'use strict';

const fs=require('node:fs/promises');
const path=require('node:path');
const {gunzipSync}=require('node:zlib');
const {levelData,blockTag,chunkEncoder,prepareRegion,regionData}=require('./anvil-write.cjs');
const {validValue,propertyPair}=require('./state-properties.cjs');
const EDGE=29999983, MAX_CHUNKS=8192, MAX_REGISTRY=100000, MiB=1024*1024;
const integer=(n,lo,hi)=>Number.isSafeInteger(n)&&n>=lo&&n<=hi;
const inWorld=n=>integer(n,-EDGE,EDGE);

function parseState(s){
  if(typeof s!=='string'||s.length>512)throw Error('方块状态格式错误');
  const parsed=/^([a-z0-9_.-]+:[a-z0-9_./-]+)(?:\[([^[\]]+)\])?$/.exec(s);
  if(!parsed||parsed[1].split(/[:/]/).some(part=>!part||part==='.'||part==='..'))
    throw Error('无效的方块状态：'+s.slice(0,80));
  const props=new Map();
  for(const entry of parsed[2]?.split(',')??[]){
    const pair=propertyPair(entry);
    if(!pair||props.has(pair[0]))throw Error('方块属性无效或重复：'+s);
    props.set(pair[0],pair[1]);
  }
  return {id:parsed[1],props};
}

// Java 1.20.1. Checked against Heightmap.Types.isOpaque() via the independent
// NewWorldGameTests probe. Solidity is constant per block in this version.
// Waterlogging can still raise both motion heightmaps.
const nonBlocking=new Set([
  'allium','attached_melon_stem','attached_pumpkin_stem','azalea','azure_bluet','beetroots',
  'big_dripleaf','big_dripleaf_stem','blue_orchid','brown_mushroom','candle','carrots',
  'chorus_flower','chorus_plant','cobweb','cocoa','cornflower','crimson_roots',
  'dandelion','dead_bush','end_rod','fern','fire','flower_pot',
  'flowering_azalea','frogspawn','glow_lichen','grass','hanging_roots','ladder',
  'large_fern','lever','light','lilac','lily_of_the_valley','lily_pad',
  'melon_stem','nether_portal','nether_sprouts','nether_wart','oxeye_daisy','peony',
  'pink_petals','pitcher_plant','poppy','potatoes','powder_snow','pumpkin_stem',
  'rail','red_mushroom','redstone_wire','repeater','rose_bush','scaffolding',
  'sea_pickle','small_dripleaf','snow','soul_fire','spore_blossom','structure_void',
  'sugar_cane','sunflower','sweet_berry_bush','tall_grass','torch','torchflower',
  'tripwire','tripwire_hook','vine','warped_roots','wheat','wither_rose'
]);
const nonBlockingFamily=/^potted_|_(sapling|button|carpet|candle|fungus|tulip|rail|torch|vines|vines_plant|propagule|crop)$|^(tube|brain|bubble|fire|horn)_coral(_fan|_wall_fan)?$/;
function heightMask(name,props){
  if(/^(air|cave_air|void_air)$/.test(name))return 0;
  if(name.endsWith('_leaves'))return 7;
  if(/^(water|lava|bubble_column|seagrass|tall_seagrass|kelp|kelp_plant)$/.test(name))return 13;
  if(nonBlocking.has(name)||nonBlockingFamily.test(name))return props.get('waterlogged')==='true'?13:1;
  return 15;
}

function addModBlocks(entries,modBlocks){
  if(modBlocks===undefined)return;
  if(!Array.isArray(modBlocks)||modBlocks.length>MAX_REGISTRY)
    throw Error('模组目录须为 Forge 注册表的 blocks 数组，最多 100000 条');
  for(const entry of modBlocks){
    if(!entry||typeof entry.id!=='string')throw Error('模组目录缺少方块 ID');
    const id=entry.id;
    // Forge lists vanilla blocks too. Never let an imported copy change a
    // vanilla state's defaults, allowed values or block-entity protection.
    if(id.startsWith('minecraft:'))continue;
    if(entries.has(id))throw Error('模组目录含重复方块：'+id.slice(0,80));
    const {properties,blockEntity,defaultState}=entry;
    if(typeof blockEntity!=='boolean'||!properties||typeof properties!=='object'||Array.isArray(properties))
      throw Error('模组方块缺少注册信息：'+id.slice(0,80));
    const parsed=parseState(defaultState);
    if(parsed.id!==id||parsed.props.size!==Object.keys(properties).length)
      throw Error('模组方块默认状态不完整：'+id.slice(0,80));
    for(const [key,value] of parsed.props){
      const values=properties[key];
      if(!Object.hasOwn(properties,key)||!Array.isArray(values)||
         !values.includes(value)||!values.every(v=>validValue(v,512)))
        throw Error('模组方块属性目录无效：'+id+'['+key+']');
    }
    entries.set(id,entry);
  }
}

function stateTable(modBlocks){
  const builtin=require('../data/blocks-1.20.1.json').blocks;
  const entries=new Map(builtin.map(x=>[x.id,x]));
  addModBlocks(entries,modBlocks);
  const ids=new Map(),palette=[];
  function resolve(state){
    const parsed=parseState(state),entry=entries.get(parsed.id);
    if(!entry)throw Error('方块未注册，请核对目标整合包的 Forge 方块目录：'+parsed.id);
    if(entry.blockEntity!==false)throw Error('独立世界不支持方块实体：'+parsed.id);
    const {id,props}=parseState(entry.defaultState);
    if(id!==parsed.id)throw Error('方块目录中的默认状态无效：'+parsed.id);
    for(const [key,value] of parsed.props)props.set(key,value);
    for(const [key,value] of props){
      if(!Object.hasOwn(entry.properties,key)||!entry.properties[key].includes(value))
        throw Error('无效的方块属性：'+id+'['+key+'='+value+']');
    }
    const signature=props.size?id+'['+[...props].sort().map(p=>p.join('=')).join(',')+']':id;
    const physics=entry.physics?.[signature];
    if(physics?.blockEntity===true)throw Error('独立世界不支持方块实体：'+signature);
    if(physics?.paintable===false)throw Error('目标目录禁止绘制此状态：'+signature);
    if(!ids.has(signature)){
      const modded=!id.startsWith('minecraft:');
      const name=id.slice(10),mask=modded?null:heightMask(name,props);
      const floor=mask===15&&!/(cactus|magma_block|pointed_dripstone|_wall|_fence|_door|_gate|_trapdoor|_stairs|_slab|_pressure_plate|iron_bars|chain|_pane|bamboo)$/.test(name)
        &&props.get('waterlogged')!=='true';
      ids.set(signature,palette.length);
      palette.push({tag:blockTag(id,props),mask,floor,modded});
    }
    return ids.get(signature);
  }
  function trim(size){
    for(const [state,index] of ids)if(index>=size)ids.delete(state);
    palette.length=size;
  }
  return {resolve,palette,trim};
}

function flatLayers(ground){
  const filler=ground+63, soil=Math.min(filler,3);
  return [
    {id:'minecraft:bedrock',height:1},
    {id:'minecraft:stone',height:filler-soil},
    {id:'minecraft:dirt',height:soil},
    {id:'minecraft:grass_block',height:1}
  ].filter(layer=>layer.height>0);
}

const chunkKey=(cx,cz)=>cx*4194304+cz;
function chunkFor(chunks,x,z){
  const cx=x>>4,cz=z>>4,key=chunkKey(cx,cz);
  if(!chunks.has(key))chunks.set(key,{cx,cz,edits:new Map()});
  return chunks.get(key);
}

function landingY(chunk,col,y,{base,palette}){
  // No collision guesses for unknown shapes, even outside the nominal
  // two-block clearance around the proposed spawn.
  if(chunk.modColumns?.[col])return;
  const state=h=>palette[chunk.edits.get((h+64)*256+col)??base[h+64]];
  if(y>=-63&&y<=318&&state(y-1).floor&&!state(y).mask&&!state(y+1).mask)return y;
  for(let h=319;h>=-64;h--){
    const surface=state(h);
    if(surface.mask)return h<=317&&surface.floor?h+1:undefined;
  }
}

// Keep the supplied feet position where possible. When it would be inside
// a roof, water, air or an excavation, find a safe landing without changing
// any of the design's blocks. A spare flat chunk is a last resort.
function spawnPoint(at,plan){
  const {ground,chunks}=plan;
  const {x,y,z}=at;
  function landing(x,z){
    if(!inWorld(x)||!inWorld(z))return;
    const chunk=chunks.get(chunkKey(x>>4,z>>4));
    if(!chunk)return {x,y:ground+1,z};
    const col=(z&15)*16+(x&15);
    const feet=chunk.body?chunk.landings[col]:landingY(chunk,col,y,plan);
    if(feet!==undefined)return {x,y:feet,z};
  }
  for(let r=0;r<=16;r++){
    for(let a=-r;a<=r;a++){
      const q=landing(x+a,z-r)||landing(x+a,z+r)||landing(x-r,z+a)||landing(x+r,z+a);
      if(q)return q;
    }
  }
  // At most 8,192 touched chunks. Even near a world corner, one of these
  // chunks must be untouched. Do not allocate the intervening rectangles.
  for(let r=1;r<=96;r++)for(let a=-r;a<=r;a++){
    for(const [dx,dz] of [[a,-r],[a,r],[-r,a],[r,a]]){
      const u=x+dx*16,v=z+dz*16;
      if(inWorld(u)&&inWorld(v)&&!chunks.has(chunkKey(u>>4,v>>4)))return {x:u,y:ground+1,z:v};
    }
  }
  throw Error('没有可用出生点，请改选工程旁的平坦位置');
}

function readPatch(patch){
  const objectInput=typeof patch!=='string'&&!(patch instanceof Uint8Array);
  if(patch instanceof Uint8Array){
    if(patch.byteLength>64*MiB)throw Error('施工包超过 64 MiB');
    try{patch=gunzipSync(patch,{maxOutputLength:64*MiB}).toString('utf8');}
    catch(error){throw Error('分区施工包解压失败或超过 64 MiB',{cause:error});}
  }
  if(typeof patch==='string'){
    if(Buffer.byteLength(patch)>64*MiB)throw Error('施工包超过 64 MiB');
    try{patch=JSON.parse(patch);}catch{throw Error('施工包 JSON 格式无效');}
  }
  const mixed=patch?.format==='mc-map-patch-2';
  if((!mixed&&patch?.format!=='mc-map-patch-1')||patch.dataVersion!==3465||patch.dimension!=='minecraft:overworld')
    throw Error('需要面向 Java 1.20.1 主世界的平地工程施工包');
  if(mixed){
    if(!Array.isArray(patch.biomeChanges)||!patch.biomeChanges.length||
       !Array.isArray(patch.biomePalette)||!integer(patch.biomePalette.length,1,65536))
      throw Error('第二版施工包需要群系变更与有效的群系调色板');
  }else if('biomePalette' in patch||'biomeChanges' in patch)throw Error('含群系时必须使用第二版施工包');
  if(!Array.isArray(patch.changes)||!integer(patch.changes.length+(patch.biomeChanges?.length??0),1,500000))
    throw Error('单包需要 1 至 50 万处方块及群系变更');
  if(!Array.isArray(patch.palette)||!integer(patch.palette.length,patch.changes.length?1:0,65536))
    throw Error('施工包调色板无效');
  if(objectInput&&Buffer.byteLength(JSON.stringify(patch))>64*MiB)throw Error('施工包超过 64 MiB');
  return patch;
}

function biomeTable(modBiomes=[]){
  if(!Array.isArray(modBiomes)||modBiomes.length>65536||new Set(modBiomes).size!==modBiomes.length)
    throw Error('群系目录格式无效、重复或超过 65536 项');
  const biomes=new Set(require('../data/biomes-1.20.1.json'));
  for(const id of modBiomes){
    if(typeof id!=='string'||id.length>2048||!/^[a-z0-9_.-]+:[a-z0-9_./-]+$/.test(id)||
       id.split(/[:/]/).some(part=>!part||part==='.'||part==='..'))throw Error('无效的群系 ID');
    if(id.startsWith('minecraft:')&&!biomes.has(id))throw Error('原版群系未注册：'+id);
    biomes.add(id);
  }
  return biomes;
}

function addPatch(patch,{chunks,palette,biomes},resolve){
  const table=Array.from(patch.palette,resolve),batch=[];
  for(const row of patch.changes){
    if(!Array.isArray(row)||row.length!==5||row[4]!==-1)throw Error('仅接受独立平地工程，请勿导入关联现有存档的施工包');
    const [x,y,z,next]=row;
    if(!inWorld(x)||!inWorld(z)||!integer(y,-63,319))throw Error('施工坐标越界或覆盖 Y=-64 基岩层');
    if(!integer(next,0,table.length-1))throw Error('施工包引用了无效方块索引');
    const chunk=chunkFor(chunks,x,z);
    if(chunks.size>MAX_CHUNKS)throw Error('单次独立世界最多支持 8192 个施工区块，请缩小范围');
    if(chunk.body)throw Error('分区施工包的区块重叠：'+[chunk.cx,chunk.cz]);
    if(!chunk.edits.size)batch.push(chunk);
    const pos=(y+64)*256+(z&15)*16+(x&15);
    if(chunk.edits.has(pos))throw Error('施工包有重复位置：'+[x,y,z]);
    chunk.edits.set(pos,table[next]);
    if(palette[table[next]].modded){
      chunk.modColumns??=new Uint8Array(256);
      chunk.modColumns[pos&255]=1;
    }
  }
  if(patch.biomeChanges){
    for(const id of patch.biomePalette)if(!biomes.has(id))
      throw Error('群系未注册，请核对目标整合包的 Forge 群系目录：'+String(id).slice(0,80));
    for(const row of patch.biomeChanges){
      if(!Array.isArray(row)||row.length!==5||row[4]!==-1)
        throw Error('独立世界群系变更的原值必须为 -1');
      const [qx,qy,qz,next]=row;
      if(!integer(qx,Math.ceil(-EDGE/4),Math.floor((EDGE-3)/4))||
         !integer(qz,Math.ceil(-EDGE/4),Math.floor((EDGE-3)/4))||!integer(qy,-16,79))
        throw Error('群系单元坐标越界');
      if(!integer(next,0,patch.biomePalette.length-1))throw Error('施工包引用了无效群系索引');
      const chunk=chunkFor(chunks,qx*4,qz*4);
      if(chunks.size>MAX_CHUNKS)throw Error('单次独立世界最多支持 8192 个施工区块，请缩小范围');
      if(chunk.body)throw Error('分区施工包的区块重叠：'+[chunk.cx,chunk.cz]);
      if(!chunk.edits.size&&!chunk.biomes)batch.push(chunk);
      chunk.biomes??=new Map();
      const s=(qy>>2)+4, index=(qy&3)*16+(qz&3)*4+(qx&3);
      if(!chunk.biomes.has(s))chunk.biomes.set(s,new Array(64));
      const cells=chunk.biomes.get(s);
      if(cells[index]!==undefined)throw Error('重复群系单元：'+[qx,qy,qz]);
      cells[index]=patch.biomePalette[next];
    }
  }
  return batch;
}

function planWorld({name,ground,spawn,patch,modBlocks,modBiomes,spawnRadius=0,signal,now=Date.now()}){
  if(!integer(now,0,0xffffffff*1000+999))throw Error('世界时间戳须为区域文件支持的非负毫秒数');
  if(typeof name!=='string'||!name.trim()||name.length>128||/[\x00-\x1f\x7f]/.test(name))throw Error('世界名称须为 1 至 128 个可见字符');
  if(!integer(ground,-63,317))throw Error('独立世界地面 Y 须为 -63 到 317，预留基岩层和出生空间');
  if(!integer(spawnRadius,0,12))throw Error('出生点预生成半径须为 0 至 12 个区块');
  const parts=Array.isArray(patch)?patch:[patch];
  if(!integer(parts.length,1,MAX_CHUNKS))throw Error('独立世界需要 1 至 8192 个分区施工包');
  const {resolve,palette,trim}=stateTable(modBlocks);
  const layers=flatLayers(ground),base=new Uint32Array(384).fill(resolve('minecraft:air'));
  let top=0;
  for(const layer of layers){
    base.fill(resolve(layer.id),top,top+layer.height);
    top+=layer.height;
  }
  const chunks=new Map(),baseSize=palette.length;
  const plan={name:name.trim(),ground,base,palette,layers,chunks,now,changes:0,
    biomes:biomeTable(modBiomes),biomeChanges:0};
  const encode=chunkEncoder(plan);
  let compressed=0;
  for(const [index,part] of parts.entries()){
    signal?.throwIfAborted();
    if(Array.isArray(patch)&&typeof part!=='string'&&!(part instanceof Uint8Array))
      throw Error('分区施工包须为 JSON 文本或 gzip 数据');
    const data=readPatch(part);
    const batch=addPatch(data,plan,resolve);
    const biomeCount=data.biomeChanges?.length??0;
    plan.biomeChanges+=biomeCount;
    plan.changes+=data.changes.length+biomeCount;
    if(index===0){
      const [firstX,,firstZ]=data.changes[0]??data.biomeChanges[0].map(q=>q*4);
      const {x,y=ground+1,z}=spawn??{x:firstX,z:firstZ};
      if(!inWorld(x)||!inWorld(z)||!integer(y,-64,319))throw Error('出生点超出主世界范围');
      spawn={x,y,z};
    }
    // The last (or only) batch goes directly to prepare. Earlier batches
    // retain only compressed Anvil bodies and landing heights in the 3x3
    // search window. Reuse the flat-layer palette and encoder each time.
    if(index===parts.length-1)break;
    for(const chunk of batch){
      const {cx,cz}=chunk,body=encode(chunk);
      compressed+=body.length;
      if(compressed>256*MiB)throw Error('独立存档预计超过 256 MiB，请分区缩小设计范围');
      const record={cx,cz,body};
      if(Math.abs(cx-(spawn.x>>4))<=1&&Math.abs(cz-(spawn.z>>4))<=1)
        record.landings=Array.from({length:256},(_,col)=>landingY(chunk,col,spawn.y,plan));
      chunks.set(chunkKey(cx,cz),record);
    }
    trim(baseSize);
  }
  plan.spawn=spawnPoint(spawn,plan);
  // Optional editing space around spawn only, never a bounding rectangle
  // extending to arbitrary project coordinates.
  for(let dz=-spawnRadius;dz<=spawnRadius;dz++)for(let dx=-spawnRadius;dx<=spawnRadius;dx++){
    const x=plan.spawn.x+dx*16,z=plan.spawn.z+dz*16;
    if(inWorld(x)&&inWorld(z))chunkFor(chunks,x,z);
  }
  if(chunks.size>MAX_CHUNKS)throw Error('加上出生点预生成范围后超过 8192 个区块，请缩小半径或修改出生点');
  return {plan,encode};
}

async function destination(parent){
  if(typeof parent!=='string'||!path.isAbsolute(parent))throw Error('请选择已有的存档父目录');
  const root=await fs.realpath(parent);
  if(!(await fs.stat(root)).isDirectory())throw Error('新世界输出位置必须是文件夹');
  // Test only for the existence of save markers in ancestors. No directory
  // scans, world reads or copying from other saves are involved.
  for(let dir=root;;dir=path.dirname(dir)){
    for(const marker of ['level.dat','level.dat_old','session.lock']){
      const exists=await fs.lstat(path.join(dir,marker)).catch(e=>{if(e.code!=='ENOENT')throw e;});
      if(exists)throw Error('请勿在已有世界内创建存档，改选其上一级文件夹');
    }
    if(dir===path.dirname(dir))break;
  }
  return root;
}

function prepare(plan,encode){
  const groups=new Map();
  for(const chunk of plan.chunks.values()){
    const rx=chunk.cx>>5,rz=chunk.cz>>5,key=chunkKey(rx,rz);
    if(!groups.has(key))groups.set(key,{rx,rz,chunks:[]});
    groups.get(key).chunks.push(chunk);
  }
  const level=levelData(plan);
  const regions=[];
  let bytes=level.length;
  for(const group of groups.values()){
    const region=prepareRegion(group,chunk=>chunk.body??encode(chunk));
    bytes+=region.length;
    if(bytes>256*MiB)throw Error('独立存档预计超过 256 MiB，请分区缩小设计范围');
    regions.push(region);
  }
  return {level,regions,bytes};
}

function safePrefix(name){
  const plain=Array.from(name.replace(/[\\/:*?"<>|]/g,'_')).slice(0,40).join('').replace(/^[. ]+|[. ]+$/g,'');
  return 'MapStudio-'+(plain||'World')+'-';
}

// Track identities from exclusively created files. On error, remove only
// files belonging to this attempt and only if the paths still match. Never
// recursively delete, rename over a destination, or remove a foreign entry.
async function same(file,stat){
  const now=await fs.lstat(file,{bigint:true}).catch(()=>null);
  return !!now&&now.ino===stat.ino&&now.dev===stat.dev&&!now.isSymbolicLink();
}

async function writeExclusive(root,plan,prepared,folder,signal){
  const stat=await fs.statfs(root);
  const allocated=n=>Math.ceil(n/stat.bsize)*stat.bsize;
  const need=prepared.regions.reduce((n,r)=>n+allocated(r.length),allocated(prepared.level.length));
  if(!(stat.bavail*stat.bsize>=need+64*MiB))throw Error('目标磁盘空间不足，请至少留出 '+Math.ceil(need/MiB+64)+' MiB');

  signal?.throwIfAborted();
  // A named MCP output must be a single new child, never a reused directory.
  let dir;
  if(folder===undefined)dir=await fs.mkdtemp(path.join(root,safePrefix(plan.name)));
  else{
    if(typeof folder!=='string'||!folder||folder!==path.basename(folder)||/[\\/:*?"<>|\x00-\x1f]|[. ]$/.test(folder))
      throw Error('新世界目录名无效');
    dir=path.join(root,folder);
    await fs.mkdir(dir);
  }
  const region=path.join(dir,'region');
  const created=[],owner=await fs.lstat(dir,{bigint:true});
  if(!owner.isDirectory()||owner.isSymbolicLink())throw Error('新世界目录意外变更，已停止导出');
  let subfolder;
  async function write(file,bytes){
    signal?.throwIfAborted();
    if(!await same(dir,owner)||!await same(region,subfolder))throw Error('新世界目录意外变更，已停止导出');
    const f=await fs.open(file,'wx');
    try{
      created.push([file,await f.stat({bigint:true})]);
      await f.writeFile(bytes);
      await f.sync();
    }finally{await f.close();}
  }
  try{
    await fs.mkdir(region);
    subfolder=await fs.lstat(region,{bigint:true});
    if(!subfolder.isDirectory()||subfolder.isSymbolicLink())throw Error('区域目录意外变更');
    for(const part of prepared.regions){
      await write(path.join(region,part.file),regionData(part,plan.now));
    }
    // Publish level.dat only after all region files are complete and synced.
    await write(path.join(dir,'level.dat'),prepared.level);
    return dir;
  }catch(error){
    if(await same(dir,owner)&&subfolder&&await same(region,subfolder)){
      for(const [file,stat] of created.reverse()){
        if(await same(file,stat))await fs.unlink(file).catch(()=>{});
      }
      if(await same(region,subfolder))await fs.rmdir(region).catch(()=>{});
    }
    if(await same(dir,owner))await fs.rmdir(dir).catch(()=>{});
    throw Error('新世界写入失败（'+dir+'）：'+error.message,{cause:error});
  }
}

/**
 * Convert one or more standalone patch batches into a fresh Java 1.20.1 save.
 * All changes must have original index -1. No existing world is used as a
 * template. The superflat generator and emitted sections share one layer plan.
 * Run this CPU-heavy encoder in an I/O worker, outside the UI thread.
 *
 * @param {object} options
 * @param {string} [options.parent] Existing absolute parent directory, required for writing.
 * @param {string} [options.folder] Optional name for an exclusively created child.
 * @param {boolean} [options.dryRun] Validate and encode without filesystem access.
 * @param {AbortSignal} [options.signal] Check cancellation between region writes.
 * @param {string} options.name Display name, separate from unique folder name.
 * @param {number} options.ground Surface grass block Y, inclusive -63..317.
 * @param {{x:number,z:number,y?:number}} [options.spawn] Desired feet location.
 * @param {number} [options.spawnRadius] Optional radius in chunks, 0 through 12.
 * @param {number} [options.now] Unix time in ms for reproducible sample exports. Defaults to the current time.
 * @param {string|{format:string,dimension:string,dataVersion:number,palette:string[],changes:number[][],biomePalette?:string[],biomeChanges?:number[][]}|Array<string|Uint8Array>} options.patch Single patch or chunk-disjoint JSON/gzipped JSON batches.
 * @param {string[]} [options.modBiomes] Extra biome identifiers from the target registry.
 * @param {Array<{id:string,defaultState:string,blockEntity:boolean,properties:Record<string,string[]>}>} [options.modBlocks] Explicit Forge 1.20.1 registry records. Vanilla entries are ignored.
 * @returns {Promise<{path:string,name:string,ground:number,spawn:{x:number,y:number,z:number},changes:number,biomeChanges:number,chunks:number,regions:number,bytes:number}>}
 */
async function createFlatWorld(options){
  options?.signal?.throwIfAborted();
  const root=options?.dryRun===true?undefined:await destination(options?.parent);
  const {plan,encode}=planWorld(options);
  const prepared=prepare(plan,encode);
  const dir=root===undefined?'':await writeExclusive(root,plan,prepared,options.folder,options.signal);
  return {path:dir,name:plan.name,ground:plan.ground,spawn:plan.spawn,changes:plan.changes,
    biomeChanges:plan.biomeChanges,chunks:plan.chunks.size,regions:prepared.regions.length,bytes:prepared.bytes};
}

module.exports={createFlatWorld};
