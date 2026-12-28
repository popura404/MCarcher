'use strict';
require('../../tests/isolate-profile.cjs');

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const {archive, world} = require('./fixtures.cjs');
const {scanMods} = require('../mods.cjs');

test('reads stored and deflated blockstates, translations, and variant suggestions only', async t => {
  const folder=await world(t);
  const file=path.join(folder,'city.jar');
  const bytes=archive([
    ['assets/town/lang/zh_cn.json',{'block.town.ramps.narrow':'窄坡道'}],
    ['assets/town/lang/en_us.json',{'block.town.ramps.narrow':'Ramp','block.town.street':'Street'},0],
    ['assets/town/blockstates/street.json',{variants:{'':{model:'town:block/street'}}},0],
    ['assets/town/blockstates/ramps/narrow.json',{variants:{
      'waterlogged=true,facing=west':{},'waterlogged=false,facing=north':{}
    }}],
    ['assets/town/blockstates/column.json',{multipart:[{when:{north:'true'},apply:{}}]}],
    ['assets/town/models/block/extra.json',{}],
    ['assets/town/blockstates/../outside.json',{}],
    ['assets/town/blockstates/corrupt.json',{},8,true],
    ['assets/town/blockstates/broken.json','broken JSON',0],
    ['META-INF/mods.toml','not evaluated'],
    ['Main.class','not evaluated']
  ],'ZIP comment');
  await fs.writeFile(file,bytes);
  const result=await scanMods(file);
  assert.deepEqual(result.blocks,[
    {id:'town:column'},
    {id:'town:ramps/narrow',name:'窄坡道',source:'zh_cn',defaultState:'town:ramps/narrow[facing=north,waterlogged=false]'},
    {id:'town:street',name:'Street',source:'en_us',defaultState:'town:street'}
  ]);
  assert.ok(result.warnings.some(v=>v.includes('资源 2')));
  assert.deepEqual(await fs.readFile(file),bytes);
  assert.deepEqual((await fs.readdir(folder)).sort(),['city.jar','level.dat']);
});

test('folder scan skips corrupt archives, oversize JSON and duplicate IDs', async t=>{
  const dir=await world(t);
  const original=archive([['assets/demo/blockstates/a.json',{}]]);
  await fs.writeFile(path.join(dir,'a.jar'),original);
  await fs.writeFile(path.join(dir,'b.zip'),archive([
    ['assets/demo/blockstates/a.json',{}],
    ['assets/demo/blockstates/b.json',{variants:{'level=0':{}}}],
    ['assets/demo/blockstates/large.json',{tag:'a'.repeat(600000)}]
  ]));
  await fs.writeFile(path.join(dir,'c.jar'),'not a zip');
  const scanned=await scanMods(dir);
  assert.deepEqual(scanned.blocks,[{id:'demo:a'},{id:'demo:b',defaultState:'demo:b[level=0]'}]);
  assert.ok(scanned.warnings.some(v=>v.includes('重复项 1')));
  assert.ok(scanned.warnings.some(v=>v.includes('c.jar')));
  await assert.rejects(scanMods(path.join(dir,'level.dat')),{code:'MOD_FILE'});
});

async function checkWorkshop(source){
  const {blocks}=await scanMods(source);
  assert.ok(blocks.some(b=>b.id==='tacz:gun_smith_table'&&b.name==='枪械工作台'));
  assert.ok(blocks.some(b=>b.id==='tacz:target'));
  return blocks;
}

test('synthetic workshop labels stay within their own JAR in a multi-mod scan',async t=>{
  const dir=await world(t);
  const file=path.join(dir,'workshop.jar');
  const assets=archive([
    ['assets/tacz/blockstates/gun_smith_table.json',{variants:{'':{model:'tacz:block/workbench'}}}],
    ['assets/tacz/blockstates/target.json',{multipart:[{apply:{model:'tacz:block/target'}}]}],
    ['assets/tacz/lang/en_us.json',{'block.tacz.gun_smith_table':'Test workbench'}],
    ['assets/tacz/lang/zh_cn.json',{'block.tacz.gun_smith_table':'枪械工作台'},0]
  ]);
  await fs.writeFile(file,assets);
  await fs.writeFile(path.join(dir,'second.jar'),archive([
    ['assets/tacz/blockstates/lamp.json',{}],
    ['assets/tacz/lang/zh_cn.json',{'block.tacz.lamp':'路灯','block.tacz.target':'外部标签'}]
  ]));
  assert.equal((await checkWorkshop(file)).length,2);
  const blocks=await checkWorkshop(dir);
  assert.equal(blocks.find(b=>b.id==='tacz:target').name,undefined);
  assert.equal(blocks.find(b=>b.id==='tacz:lamp').name,'路灯');
  assert.deepEqual(await fs.readFile(file),assets);
});

test('real TaCZ 1.20.1 test resources (when available)',async t=>{
  if(!process.env.MCARCHER_TACZ_JAR)return t.skip('set MCARCHER_TACZ_JAR to a TaCZ JAR or dedicated test mods directory');
  await checkWorkshop(path.resolve(process.env.MCARCHER_TACZ_JAR));
});

test('Yuushya declaration files provide search labels for existing blockstates only',async t=>{
  const dir=await world(t);
  const file=path.join(dir,'synthetic.jar');
  const names=[
    'tile_pine_surface','tile_lime_wool','large_tile_stripped_oak_wood','tile_white_concrete',
    'large_tile_stone','tile_stone','tile_test','pine_surface','fruit','dish','fruit_dish','tile_missing'
  ];
  const entries=[
    ...names.map(id=>['assets/yuushya/blockstates/'+id+'.json',{}]),
    ['assets/other/blockstates/tile_stone.json',{}],
    ['assets/yuushya/lang/zh_cn.json',{
      'item.yuushya.tile':'§6砖片 模板','item.yuushya.large_tile':'加长砖片 模板',
      'block.yuushya.large_tile_stone':'真实名称优先',
      'block.yuushya.pine_surface':'松木纹','block.yuushya.fruit':'水果',
      'block.yuushya.dish':'碟子','block.yuushya.missing':'没有方块状态的名称'
    }],
    ['assets/yuushya/lang/en_us.json',{'block.yuushya.tile_stone':'Test tile'}],
    ['data/yuushya/register/template.json',{block:[
      {name:'tile',class_type:'template'},{name:'large_tile',class_type:'template'},
      {name:'invalid',class_type:'_comment'},{name:'../gap',class_type:'template'}
    ]}],
    ['data/yuushya/register/texture_remain.json',{block:[
      {name:'minecraft:lime_wool',class_type:'remain'},{name:'minecraft:stone',class_type:'remain'},
      {name:'minecraft:stripped_oak_wood',class_type:'remain'},{name:'untrusted:white_concrete',class_type:'remain'}
    ]}],
    ['data/yuushya/register/extra.json','invalid'],
    ['assets/yuushya/models/block/unregistered.json',{}]
  ];
  const raw=archive(entries);
  await fs.writeFile(file,raw);
  const {blocks,warnings}=await scanMods(file);
  assert.equal(blocks.length,names.length+1);
  const find=key=>blocks.find(b=>b.id==='yuushya:'+key);
  const inferred=(id,name,source)=>assert.deepEqual(find(id),{id:'yuushya:'+id,name,source,inferred:true});
  inferred('tile_pine_surface','松木纹砖片','template');
  inferred('tile_lime_wool','黄绿色羊毛砖片','template-vanilla');
  inferred('large_tile_stripped_oak_wood','去皮橡木加长砖片','template-vanilla');
  inferred('tile_test','砖片（测试）','template-test');
  inferred('fruit_dish','水果碟子','parts');
  assert.deepEqual(find('large_tile_stone'),{id:'yuushya:large_tile_stone',name:'真实名称优先',source:'zh_cn'});
  assert.deepEqual(find('tile_stone'),{id:'yuushya:tile_stone',name:'Test tile',source:'en_us',aliases:['石头砖片']});
  assert.equal(find('tile_white_concrete').name,undefined);
  assert.equal(find('tile_missing').name,undefined);
  assert.equal(blocks.find(b=>b.id==='other:tile_stone').name,undefined);
  assert.ok(warnings.some(v=>v.includes('5 项使用推导')));
  assert.ok(warnings.every(v=>!v.includes('损坏')));
  assert.deepEqual(await fs.readFile(file),raw);
});

test('malformed or oversized declarations cannot override real names or create blocks',async t=>{
  const dir=await world(t);
  const file=path.join(dir,'broken.jar');
  await fs.writeFile(file,archive([
    ['assets/yuushya/blockstates/part.json',{}],
    ['assets/yuushya/blockstates/panel_part.json',{}],
    ['assets/yuushya/lang/zh_cn.json',{'block.yuushya.part':'零件','item.yuushya.panel':'局部面板 模板'}],
    ['data/yuushya/register/template.json',{block:[{class_type:'template',name:'panel'}]},8,true],
    ['data/yuushya/register/texture_remain.json',{note:'x'.repeat(600000)}]
  ]));
  const first=await scanMods(file);
  assert.ok(first.warnings.some(v=>v.includes('资源 1')));
  assert.deepEqual(first.blocks,[{id:'yuushya:panel_part'},{id:'yuushya:part',name:'零件',source:'zh_cn'}]);
  await fs.writeFile(file,archive([
    ['assets/yuushya/blockstates/panel_stone.json',{}],
    ['assets/yuushya/lang/zh_cn.json',{'item.yuushya.panel':'面板 模板'}],
    ['data/yuushya/register/template.json',{block:[{class_type:'template',name:'panel'}]}],
    ['data/yuushya/register/texture_remain.json',{note:'x'.repeat(600000)}]
  ]));
  const second=await scanMods(file);
  assert.ok(second.warnings.some(v=>v.includes('超出预算 1')));
  assert.deepEqual(second.blocks,[{id:'yuushya:panel_stone'}]);
});

test('Doomsday decoration preserves direct en_us labels while adding separate Chinese search terms',async t=>{
  const folder=await world(t);
  const jar=path.join(folder,'fixture.jar');
  await fs.writeFile(jar,archive([
    ['assets/doomsday_decoration/blockstates/test.json',{}],
    ['assets/doomsday_decoration/blockstates/exit.json',{}],
    ['assets/doomsday_decoration/lang/en_us.json',{
      'block.doomsday_decoration.test':'中文条目','block.doomsday_decoration.exit':'Exit sign'
    }]
  ]));
  const {blocks}=await scanMods(jar);
  assert.deepEqual(blocks,[
    {id:'doomsday_decoration:exit',name:'Exit sign',source:'en_us',aliases:['出口标志']},
    {id:'doomsday_decoration:test',name:'中文条目',source:'en_us'}
  ]);
});

for(const {key,file,jar,total,original,source} of require('./optional-jars.cjs')){
  test('static Chinese search coverage for '+file+' (when available)',async t=>{
    if(!jar)return t.skip('set '+key+' to a local '+file);
    const before=await fs.stat(jar);
    assert.ok(before.isFile(),'Expected a local JAR file');
    const {blocks}=await scanMods(jar);
    assert.equal(blocks.length,total);
    assert.equal(new Set(blocks.map(b=>b.id)).size,total);
    assert.equal(blocks.filter(b=>b.source===source&&b.name&&!b.inferred).length,original);
    assert.equal(blocks.filter(b=>b.inferred).length,total-original);
    assert.equal(blocks.filter(b=>b.aliases?.length).length,3);
    for(const b of blocks){
      assert.ok(b.name&&b.source,b.id);
      assert.ok(/[\u3400-\u9fff]/.test([b.name,...(b.aliases||[])].join(' ')),b.id);
      assert.equal(!!b.inferred,!['zh_cn','en_us'].includes(b.source),b.id);
    }
    const after=await fs.stat(jar);
    assert.equal(before.size,after.size);
    assert.equal(before.mtimeMs,after.mtimeMs);
    t.diagnostic(total+' candidates, '+original+' resource labels, '+(total-original)+' inferred labels');
  });
}
