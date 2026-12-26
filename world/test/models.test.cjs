'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const zlib = require('node:zlib');
const {crc32} = require('../crc.cjs');
const {temporary,archive} = require('./fixtures.cjs');
const {ModelRepository} = require('../models.cjs');
const {scanMods} = require('../mods.cjs');

// Synthetic RGBA PNG and ZIP fixtures only. No sample mod assets are written.
const concat = Buffer.concat;
function u32(n) {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n);
  return b;
}
function chunk(key,data) {
  const body = concat([Buffer.from(key),data]);
  return concat([u32(data.length),body,u32(crc32(body))]);
}
function png(w=1,h=1) {
  const header = concat([u32(w),u32(h),Buffer.from([8,6,0,0,0])]);
  return concat([
    Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',header),
    chunk('IDAT',zlib.deflateSync(Buffer.from([0,12,34,56,255]))),chunk('IEND',Buffer.alloc(0))
  ]);
}

// fixtures.archive writes JSON or text. Replace equal-length stored
// placeholders with test image bytes and update local and directory CRCs.
function jar(entries) {
  const zip = archive(entries.map(e => Buffer.isBuffer(e[1]) ? [e[0],'X'.repeat(e[1].length),0] : e));
  let p = zip.readUInt32LE(zip.length-6);
  for (const [,raw] of entries) {
    const bytes = zip.readUInt16LE(p+28);
    if (Buffer.isBuffer(raw)) {
      const local = zip.readUInt32LE(p+42);
      raw.copy(zip,local+30+bytes);
      zip.writeUInt32LE(crc32(raw),local+14);
      zip.writeUInt32LE(crc32(raw),p+16);
    }
    p += 46+bytes;
  }
  return zip;
}

const state = (id,variant) => ['assets/city/blockstates/'+id+'.json',{variants:{'':{model:'city:block/'+variant}}}];
const model = (id,data) => ['assets/city/models/block/'+id+'.json',data];
const image = (id,data=png()) => ['assets/city/textures/'+id+'.png',data];
const cube = id => ({parent:'minecraft:block/cube_all',textures:{all:id}});
async function fixture(t,entries) {
  const {dir,cleanup} = await temporary();
  t.after(cleanup);
  const file = path.join(dir,'city.jar'),bytes = jar(entries);
  await fs.writeFile(file,bytes);
  return {dir,file,bytes};
}

test('JAR hints and model selection agree on mod resource values with plus signs',async t=>{
  const {file}=await fixture(t,[
    ['assets/city/blockstates/panel.json',{variants:{
      'material=city:paint/blue+1':{model:'city:block/panel',y:90},
      'material=city:paint/red+2':{model:'city:block/panel',y:180}
    }}],
    model('panel',cube('city:block/panel')),image('block/panel')
  ]);
  const {blocks}=await scanMods(file);
  assert.equal(blocks[0].defaultState,'city:panel[material=city:paint/blue+1]');
  const repo=new ModelRepository();
  await repo.add(file);
  const result=await repo.get('city:panel[material=city:paint/red+2]');
  assert.deepEqual(result.warnings,[]);
  assert.equal(result.parts[0].y,180);
});

test('selects by actual properties and resolves nested child overrides before applying UV and rotations',async t=>{
  const rotation = {origin:[8,9,10],axis:'x',angle:-22.5,rescale:true};
  const leaf = {from:[-4,0,3],to:[24,16,15],rotation,faces:{
    east:{texture:'#front',uv:[16,0,0,8],rotation:90,tintindex:2,cullface:'east'},
    up:{texture:'city:block/sign'}
  }};
  const {file,bytes,dir} = await fixture(t,[
    ['assets/city/blockstates/sign.json',{variants:{
      'facing=north,lit=false':{model:'city:block/missing'},
      'lit=true,facing=west':{model:'city:block/sign',x:-90,y:270,uvlock:true}
    }}],
    model('sign',{parent:'city:block/binding',textures:{panel:'city:block/sign'}}),
    model('binding',{parent:'city:block/geometry',textures:{front:'#panel'}}),
    model('geometry',{elements:[leaf],textures:{panel:'city:block/unused',particle:'city:block/missing'}}),
    image('block/sign'),['assets/city/textures/block/unused.png','not a bitmap'],
    ['Main.class','throw new Error("never run")']
  ]);
  const repo = new ModelRepository();
  assert.equal((await repo.add(file)).added,1);
  assert.equal((await repo.add(file)).added,0);
  const key = 'city:sign[waterlogged=false,facing=west,lit=true]';
  const result = await repo.get(key);
  assert.deepEqual(result.warnings,[]);
  assert.deepEqual(result.parts,[{x:270,y:270,uvlock:true,elements:[
    {from:leaf.from,to:leaf.to,rotation,faces:{
      east:{texture:'city:block/sign',uv:[16,0,0,8],rotation:90,tintindex:2},
      up:{texture:'city:block/sign'}
    }}
  ]}]);
  assert.deepEqual(Object.keys(result.textures),['city:block/sign']);
  const texture = result.textures['city:block/sign'];
  assert.ok(texture instanceof Uint8Array);
  assert.equal(texture.buffer.byteLength,texture.byteLength);
  assert.deepEqual(Buffer.from(texture),png());
  texture[0] = 0;
  result.parts[0].elements[0].from[0] = 77;
  const fresh = await repo.get(key);
  assert.equal(fresh.textures['city:block/sign'][0],137);
  assert.equal(fresh.parts[0].elements[0].from[0],-4);
  assert.deepEqual((await repo.get('city:sign[facing=east,lit=true]')).parts,[]);
  assert.deepEqual(await fs.readFile(file),bytes);
  assert.deepEqual(await fs.readdir(dir),['city.jar']);
});

test('Yuushya quarter slabs default to one layer in both JAR hints and direct model lookups',async t=>{
  const layer = (name,from,to) => model(name,{elements:[{
    from:[0,from,0],to:[16,to,16],faces:{up:{texture:'city:base'}}
  }]});
  const variants = {
    'type=bottom,other=bottom':{model:'city:block/lower_pair'},
    'type=bottom,other=none':{model:'city:block/bottom'},
    'type=top,other=top':{model:'city:block/upper_pair'},
    'other=none,type=top':{model:'city:block/top'},
    'type=none,other=bottom':{model:'city:block/inner'}
  };
  const {file} = await fixture(t,[
    ['assets/yuushya/blockstates/half_slab_tile.json',{variants}],
    ['assets/city/blockstates/half_slab_tile.json',{variants}],
    ['assets/yuushya/blockstates/half_side_slab_tile.json',{variants}],
    ['assets/yuushya/blockstates/half_slab_limited.json',{variants:{
      'type=bottom,other=bottom':variants['type=bottom,other=bottom']
    }}],
    layer('lower_pair',0,8),layer('bottom',0,4),layer('upper_pair',8,16),
    layer('top',12,16),layer('inner',4,8),image('base')
  ]);
  const {blocks} = await scanMods(file);
  const repo = new ModelRepository();
  await repo.add(file);
  const extent = async state => {
    const {parts} = await repo.get(state);
    assert.equal(parts.length,1,state);
    const {from,to} = parts[0].elements[0];
    return [from[1],to[1]];
  };
  const id = 'yuushya:half_slab_tile';
  const hint = name => blocks.find(block=>block.id===name).defaultState;
  assert.equal(hint(id),id+'[other=none,type=bottom]');
  for (const state of [id,hint(id),id+'[type=bottom]',id+'[waterlogged=true]']) {
    assert.deepEqual(await extent(state),[0,4],state);
  }
  assert.deepEqual(await extent(id+'[type=top]'),[12,16]);
  assert.deepEqual(await extent(id+'[other=bottom]'),[0,8]);
  assert.deepEqual(await extent(id+'[other=top,type=top]'),[8,16]);
  assert.deepEqual(await extent(id+'[type=none,other=bottom]'),[4,8]);
  for (const other of ['city:half_slab_tile','yuushya:half_side_slab_tile','yuushya:half_slab_limited']) {
    assert.equal(hint(other),other+'[other=bottom,type=bottom]');
    assert.deepEqual(await extent(other),[0,8],other);
  }
});

test('multipart handles AND, OR, piped alternatives, negation and deterministic weighted choices',async t=>{
  const {file} = await fixture(t,[
    ['assets/city/blockstates/gate.json',{multipart:[
      {apply:{model:'city:block/base'}},
      {when:{AND:[{north:'low|tall'},{OR:[{axis:'x'},{axis:'z'}]}]},
        apply:[{model:'city:block/absent',weight:1},{model:'city:block/top',weight:7,y:90}]},
      {when:{locked:'!true'},apply:{model:'city:block/top',y:180}},
      {when:{powered:true},apply:{model:'city:block/other'}}
    ]}],
    model('base',cube('city:base')),model('top',cube('city:top')),image('base'),image('top')
  ]);
  const repo = new ModelRepository();
  await repo.add(file);
  const [a,b] = await Promise.all([
    repo.get('city:gate[north=tall,axis=z,locked=false,powered=false]'),
    repo.get('city:gate[north=none,axis=x,locked=true,powered=false]')
  ]);
  assert.deepEqual(a.parts.map(v=>v.y),[0,90,180]);
  assert.ok(a.warnings.some(w=>w.includes('权重')));
  assert.deepEqual(Object.keys(a.textures),['city:base','city:top']);
  assert.deepEqual(b.parts.map(v=>v.y),[0]);
  assert.equal(b.parts[0].elements[0].faces.south.texture,'city:base');
  assert.deepEqual(b.warnings,[]);
});

test('a bare multiblock ID prefers visible geometry but an explicit empty half is respected',async t=>{
  const {file} = await fixture(t,[
    ['assets/city/blockstates/sign.json',{variants:{
      'half=lower':{model:'city:block/blank'},'half=upper':{model:'city:block/visible'}
    }}],
    model('blank',{}),model('visible',cube('city:base')),image('base')
  ]);
  const repo = new ModelRepository();
  await repo.add(file);
  const bare = await repo.get('city:sign');
  assert.equal(bare.parts.length,1);
  assert.ok(bare.warnings.some(w=>w.includes('属性不完整')));
  const half = await repo.get('city:sign[half=lower]');
  assert.deepEqual(half.parts,[]);
  assert.ok(half.warnings.some(w=>w.includes('half=upper')));
});

test('a selected folder supports model and texture dependencies in other JARs, without scanning subfolders',async t=>{
  const {dir,file} = await fixture(t,[
    state('tile','tile'),model('tile',{parent:'kit:slab',textures:{top:'skin:wood'}})
  ]);
  await fs.writeFile(path.join(dir,'base.JAR'),archive([
    ['assets/kit/models/slab.json',{parent:'block/slab',textures:{bottom:'#top',side:'#top'}}]
  ]));
  await fs.writeFile(path.join(dir,'skin.jar'),jar([['assets/skin/textures/wood.png',png()]]));
  await fs.writeFile(path.join(dir,'bad.jar'),'not a zip');
  await fs.writeFile(path.join(dir,'ignored.zip'),archive([state('zip','tile')]));
  await fs.mkdir(path.join(dir,'sub'));
  await fs.writeFile(path.join(dir,'sub','other.jar'),archive([state('nested','tile')]));
  const repo = new ModelRepository();
  const info = await repo.add(dir);
  assert.equal(info.added,3);
  assert.ok(info.warnings.length>0);
  const {parts,textures,warnings} = await repo.get('city:tile');
  assert.deepEqual(parts[0].elements[0].to,[16,8,16]);
  assert.deepEqual(Object.keys(textures),['skin:wood']);
  assert.ok(warnings.some(s=>s.includes('近似')));
  for (const id of ['city:zip','city:nested']) assert.deepEqual((await repo.get(id)).parts,[]);
  await fs.writeFile(file,archive([state('new_tile','stone'),model('stone',cube('skin:wood'))]));
  const stale = await repo.get('city:tile');
  assert.deepEqual(stale.parts,[]);
  assert.ok(stale.warnings.some(w=>w.includes('重新导入')));
  await repo.add(file);
  assert.equal((await repo.get('city:new_tile')).parts.length,1);
});

test('rejects loader execution, unsafe references, cyclic models, broken archives and incomplete JSON',async t=>{
  const {file} = await fixture(t,[
    state('dynamic','dynamic'),model('dynamic',{loader:'forge:obj',path:'../../private',...cube('city:x')}),
    state('a','a'),model('a',{parent:'city:block/b'}),model('b',{parent:'city:block/a'}),
    state('loop','loop'),model('loop',{parent:'block/cube_all',textures:{all:'#bad',bad:'#all'}}),
    state('escape','../secret'),model('../secret',cube('city:x')),
    state('bad_json','bad_json'),model('bad_json','{...'),
    state('bad_crc','bad_crc'),[...model('bad_crc',cube('city:x')),8,true],
    state('missing','no_file'),['assets/city/blockstates/../secret.json',{}],
    state('large','large'),model('large',{...cube('city:x'),junk:'Z'.repeat(1024*1024)}),
    state('many','many'),model('many',{elements:Array.from({length:2049},()=>({}))}),
    ['assets/city/blockstates/multipart.json',{multipart:Array.from({length:65},()=>({apply:{model:'city:block/a'}}))}],
    state('bad_texture','bad_texture'),model('bad_texture',cube('city:../secret')),
    state('ok','ok'),model('ok',cube('city:x')),image('x')
  ]);
  const repo = new ModelRepository();
  await repo.add(file);
  for (const id of ['dynamic','a','loop','escape','bad_json','bad_crc','missing','large','many',
      'multipart','bad_texture','../secret','ok[bad]','ok[a=b,a=c]','ok[bad=1','ok?tok=foo']){
    const result = await repo.get('city:'+id);
    assert.deepEqual(result.parts,[],id);
    assert.deepEqual(result.textures,{});
    assert.ok(result.warnings.length>0 && result.warnings.length<=8,id);
    assert.ok(!result.warnings.join('').includes(file));
  }
  assert.equal((await repo.get('city:ok')).parts.length,1);
  await assert.rejects(repo.add('relative.jar'),{code:'MOD_PATH'});
});

test('PNG header, CRC and decoded pixel limits apply independently from ZIP compression',async t=>{
  const corrupt = png();
  corrupt[25] ^= 0x02;
  const {file} = await fixture(t,[
    state('huge','huge'),model('huge',cube('city:huge')),image('huge',png(8192,8192)),
    state('bad','bad'),model('bad',cube('city:bad')),image('bad',Buffer.from('<svg/>')),
    state('crc','crc'),model('crc',cube('city:crc')),image('crc',corrupt),
    state('unknown','unknown'),model('unknown',cube('minecraft:block/missing')),
    state('large','large'),model('large',cube('city:large')),image('large',Buffer.alloc(2*1024*1024+1))
  ]);
  const repo = new ModelRepository();
  await repo.add(file);
  for (const id of ['huge','bad','crc','large']) {
    const result = await repo.get('city:'+id);
    assert.deepEqual(result.textures,{});
    assert.ok(result.warnings.length);
  }
  const unknown = await repo.get('city:unknown');
  assert.equal(unknown.parts[0].elements[0].faces.north.texture,'minecraft:block/missing');
  assert.deepEqual(unknown.textures,{});
  assert.ok(unknown.warnings.some(w=>w.includes('缺少')));
});

test('aggregate resource cap limits otherwise valid parent chains and resets between requests',async t=>{
  const padded = Array.from({length:4},(_,i)=>model('m'+i,{
    parent:'city:block/m'+(i+1),unused:'x'.repeat(820000)
  }));
  const {file} = await fixture(t,[
    state('long','m0'),state('short','m3'),...padded,model('m4',cube('city:base')),image('base')
  ]);
  const repo = new ModelRepository();
  await repo.add(file);
  const heavy = await repo.get('city:long');
  assert.deepEqual(heavy.parts,[]);
  assert.ok(heavy.warnings.some(w=>w.includes('上限')));
  assert.equal((await repo.get('city:short')).parts.length,1);
});

test('local Yuushya and Doomsday examples resolve complete textured geometry in four directions',async t=>{
  const dir = path.resolve(__dirname,'../../.qa/fixtures/models/mods');
  const files = ['yuushya-1.20.1-forge-2.3.0.jar','doomsday_decoration-1.1.3-forge-1.20.1.jar']
    .map(name=>path.join(dir,name));
  const before = await Promise.all(files.map(f=>fs.stat(f).catch(()=>null)));
  if (!before.every(s=>s?.isFile())) return t.skip('local JARs unavailable');
  const repo = new ModelRepository();
  for (const f of files) assert.equal((await repo.add(f)).added,1);
  for (const id of ['yuushya:bicycle_black_concrete','doomsday_decoration:wheelchair']) {
    const turns = new Set();
    for (const dir of ['north','east','south','west']) {
      const result = await repo.get(id+'[facing='+dir+']');
      assert.equal(result.parts.length,1);
      assert.equal(result.warnings.length,0);
      const part = result.parts[0];
      turns.add(part.y);
      assert.ok(part.elements.length>=60);
      for (const el of part.elements) for (const face of Object.values(el.faces)) {
        const array = result.textures[face.texture];
        assert.ok(array instanceof Uint8Array && array[0]===137);
      }
    }
    assert.equal(turns.size,4);
  }
  const pane = await repo.get('yuushya:gray_framed_acrylic[xpos=none,ypos=none,zpos=none]');
  assert.ok(pane.parts.length>1);
  assert.ok(Object.keys(pane.textures).length);
  for (const [i,file] of files.entries()) assert.equal((await fs.stat(file)).mtimeMs,before[i].mtimeMs);
});
