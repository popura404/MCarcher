'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const {archive, temporary} = require('./fixtures.cjs');
const {adapterList, installAdapters} = require('../adapters.cjs');
const {scanMods} = require('../mods.cjs');
const {ModelRepository} = require('../models.cjs');

const pack = (namespace, options) => ({
  format:'mcarcher-adapter-1', namespace, title:'测试工坊', ...options
});
const naming = ns => ({
  templates:'data/'+ns+'/catalog/forms.json', materials:'data/'+ns+'/catalog/textures.json',
  templateKind:'shape', materialKind:'surface', trim:'样式'
});
const state = (ns,id,data={}) => ['assets/'+ns+'/blockstates/'+id+'.json',data];
const index = result => new Map(result.blocks.map(b => [b.id,b]));

async function fixture(t,packs,entries) {
  const old = adapterList();
  t.after(() => installAdapters(old));
  installAdapters(packs);
  const {dir,cleanup} = await temporary();
  t.after(cleanup);
  const file = path.join(dir,'sample.jar');
  await fs.writeFile(file,archive(entries));
  return {dir,file};
}

test('adapter rules combine existing labels, templates and search keywords only inside their own namespace',async t => {
  const loft = pack('loft',{
    naming:{...naming('loft'),listField:'forms',kindField:'category',idField:'key',labelType:'block'},
    keywords:{grille_linen:['格栅','亚麻窗'],linen:['浅色'],missing:['缺少方块'],raw:['原材料']}
  });
  const stone = pack('quarry',{naming:naming('quarry')});
  const {file} = await fixture(t,[loft,stone],[
    state('loft','grille_linen'),state('loft','grille_stone'),state('loft','linen'),
    state('loft','raw'),state('loft','constructor'),state('loft','grille_steel'),
    state('quarry','grille_linen'),state('quarry','linen'),state('quarry','grille_stone'),
    state('plain','grille_linen'),
    ['assets/loft/lang/en_us.json',{'block.loft.grille_linen':'Linen grille'}],
    ['assets/loft/lang/zh_cn.json',{'block.loft.grille':'窗 样式','block.loft.linen':'亚麻',
      'block.loft.steel':'钢','block.quarry.linen':'跨模组'}],
    ['assets/quarry/lang/zh_cn.json',{'item.quarry.grille':'砖样式','block.quarry.linen':'麻布'}],
    [loft.naming.templates,{forms:[null,{category:'shape',key:'grille'}]}],
    [loft.naming.materials,{forms:[{category:'surface',key:'minecraft:stone'}]}],
    [stone.naming.templates,{entries:[{type:'shape',id:'grille'}]}],
    ['data/quarry/catalog/ignored.json','bad JSON']
  ]);
  const scan = await scanMods(file), blocks = index(scan);
  assert.equal(blocks.size,10);
  assert.deepEqual(blocks.get('loft:grille_linen'),{
    id:'loft:grille_linen',name:'Linen grille',source:'en_us',aliases:['亚麻窗','格栅']
  });
  assert.equal(blocks.get('loft:grille_stone').name,'石头窗');
  assert.deepEqual(blocks.get('loft:linen').aliases,['浅色']);
  assert.deepEqual(blocks.get('loft:raw'),{id:'loft:raw',aliases:['原材料']});
  assert.equal(blocks.get('loft:constructor').aliases,undefined);
  assert.equal(blocks.get('loft:grille_steel').name,undefined);
  assert.equal(blocks.get('quarry:grille_linen').name,'麻布砖');
  assert.equal(blocks.get('quarry:grille_stone').name,undefined);
  assert.equal(blocks.get('plain:grille_linen').name,undefined);
  assert.equal(blocks.has('loft:missing'),false);
  assert.ok(!scan.warnings.some(s => s.includes('损坏')));
  installAdapters([]);
  const plain = index(await scanMods(file));
  assert.equal(plain.get('loft:grille_linen').name,'Linen grille');
  assert.equal(plain.get('loft:grille_linen').aliases,undefined);
  assert.equal(plain.get('loft:grille_stone').name,undefined);
});

test('damaged declarations cannot affect other adapters or borrow resources from a different JAR',async t => {
  const packs = ['porch','hall'].map(ns => pack(ns,{naming:naming(ns)}));
  const forms = {entries:[{type:'shape',id:'arch'}]};
  const {dir} = await fixture(t,packs,packs.flatMap(({namespace:ns,naming}) => [
    state(ns,'clay'),state(ns,'arch_clay'),
    ['assets/'+ns+'/lang/zh_cn.json',{['item.'+ns+'.arch']:'拱门样式',['block.'+ns+'.clay']:'陶'}],
    [naming.templates,forms,8,ns==='porch']
  ]));
  await fs.writeFile(path.join(dir,'extra.zip'),archive([[naming('porch').templates,forms]]));
  const scan = await scanMods(dir), blocks = index(scan);
  assert.ok(scan.warnings.some(s => s.includes('损坏或不支持的资源 1')));
  assert.equal(blocks.get('hall:arch_clay').name,'陶拱门');
  assert.equal(blocks.get('porch:arch_clay').name,undefined);
  assert.equal(blocks.get('porch:clay').name,'陶');
});

test('adapter variant hints and model selection agree, preserving explicit values and actual resource combinations',async t => {
  const rule = {prefix:'mesh_',defaults:{gap:'single',facing:'south'}};
  const shape = y => ({model:'loom:block/grate',y});
  const variants = {
    'gap=none,facing=north':shape(0), 'facing=south,gap=single':shape(90),
    'gap=single,facing=north':shape(180), 'facing=south,gap=none':shape(270)
  };
  const {file} = await fixture(t,[pack('loom',{variants:[rule]})],[
    state('loom','mesh_grate',{variants}),state('loom','panel',{variants}),state('plain','mesh_grate',{variants}),
    state('loom','mesh_limited',{variants:{'gap=none,facing=north':shape(0)}}),
    ['assets/loom/models/block/grate.json',{elements:[{from:[0,0,0],to:[16,4,16],faces:{up:{texture:'loom:sheet'}}}]}]
  ]);
  const blocks = index(await scanMods(file));
  const repo = new ModelRepository();
  await repo.add(file);
  const angle = async state => (await repo.get(state)).parts[0].y;
  const id = 'loom:mesh_grate';
  assert.equal(blocks.get(id).defaultState,id+'[facing=south,gap=single]');
  assert.equal(await angle(id),90);
  assert.equal(await angle(id+'[waterlogged=true]'),90);
  assert.equal(await angle(id+'[facing=north]'),180);
  assert.equal(await angle(id+'[gap=none]'),270);
  assert.equal(await angle(id+'[gap=none,facing=north]'),0);
  assert.ok((await repo.get(id)).warnings.some(w => w.includes('属性不完整')));
  assert.ok((await repo.get(id+'[facing=north]')).warnings.every(w => !w.includes('属性不完整')));
  for(const raw of ['loom:mesh_limited','plain:mesh_grate','loom:panel']){
    assert.equal(blocks.get(raw).defaultState,raw+'[facing=north,gap=none]');
    assert.equal(await angle(raw),0);
  }
});
