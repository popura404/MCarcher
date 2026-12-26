'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const {temporary,archive} = require('./fixtures.cjs');
const {ModelRepository} = require('../models.cjs');

const state = (id,model=id) => ['assets/minecraft/blockstates/'+id+'.json',
  typeof model === 'string' ? {variants:{'':{model:'block/'+model}}} : model];
const model = (id,obj={textures:{particle:'block/stone'}}) => ['assets/minecraft/models/block/'+id+'.json',obj];

async function setup(t,entries) {
  const tmp = await temporary();
  t.after(tmp.cleanup);
  const file = path.join(tmp.dir,'client.jar');
  await fs.writeFile(file,archive(entries));
  const repo = new ModelRepository();
  await repo.add(file);
  return {repo,file,dir:tmp.dir};
}

test('the vanilla index uses validated identifiers, replaces stale entries and returns fresh arrays',async t=>{
  const {repo,file,dir} = await setup(t,[
    state('grass'),state('glass'),state('glass'),state('foo/../bad'),state('/abs'),
    state('..'),state('chain'),state('x'.repeat(768)),state('UpperCase'),model('glass'),
    ['assets/minecraft/lang/en_us.json',{}],['assets/example/blockstates/other.json',{}]
  ]);
  const items = repo.vanillaBlocks();
  assert.deepEqual(items,['minecraft:chain','minecraft:glass','minecraft:grass']);
  items.length = 0;
  const accessory = path.join(dir,'patch.jar');
  await fs.writeFile(accessory,archive([state('grass'),state('iron_bars')]));
  await repo.add(accessory);
  assert.equal(repo.vanillaBlocks().length,4);
  await fs.writeFile(file,archive([state('dandelion')]));
  await repo.add(file);
  assert.deepEqual(repo.vanillaBlocks(),['minecraft:dandelion','minecraft:grass','minecraft:iron_bars']);
  await fs.writeFile(file,'broken archive');
  await repo.add(file);
  assert.deepEqual(repo.vanillaBlocks(),['minecraft:grass','minecraft:iron_bars']);
  await fs.unlink(accessory);
  await repo.add(dir);
  assert.deepEqual(repo.vanillaBlocks(),[]);
});

test('a missing JAR, missing model, custom loader or pack-defined box cannot trigger a fluid stand-in',async t=>{
  const {repo} = await setup(t,[
    state('water','block'),state('lava'),model('lava',{loader:'forge:obj'}),
    state('bubble_column'),model('bubble_column',{elements:[{
      from:[1,2,3],to:[4,5,6],faces:{north:{texture:'block/custom'}}
    }]}),
    ['assets/city/blockstates/water.json',{variants:{'':{model:'city:block/water'}}}],
    ['assets/city/models/block/water.json',{}]
  ]);
  for (const id of ['water','lava','city:water','minecraft:chest']) {
    assert.equal((await repo.get(id)).parts.length,0);
  }
  const custom = await repo.get('bubble_column');
  assert.deepEqual(custom.parts[0].elements[0].from,[1,2,3]);
  assert.equal(custom.parts[0].elements[0].faces.north.texture,'minecraft:block/custom');
});

test('client-only fluids use local still sprites and preserve stacked and flowing levels',async t=>{
  const {repo} = await setup(t,[state('water'),state('bubble_column','water'),state('lava'),model('water'),model('lava')]);
  for (const [id,y] of [['water',128/9],['bubble_column[drag=true]',128/9],['water[level=7]',16/9],
    ['water[level=9]',128/9],['water[covered=true,level=0]',16],['lava[covered=true,level=3]',16]]) {
    const result=await repo.get('minecraft:'+id);
    const box=result.parts[0].elements[0];
    assert.deepEqual(box.from,[0,0,0]);
    assert.deepEqual(box.to,[16,y,16]);
    assert.equal(Object.keys(box.faces).length,6);
    const lava=id.startsWith('lava');
    for (const f of Object.values(box.faces)) {
      assert.equal(f.texture,lava?'minecraft:block/lava_still':'minecraft:block/water_still');
      assert.equal(f.tintindex,lava?undefined:0);
    }
  }
  assert.equal((await repo.get('water[level=99]')).parts.length,0);
});

test('client invisible states only disappear if their source exists and declares no static faces',async t=>{
  const {repo}=await setup(t,[state('air'),model('air',{}),state('barrier'),model('barrier'),
    state('cave_air','air'),state('light'),model('light'),state('structure_void','missing')]);
  for (const id of ['air','barrier','cave_air','light']) {
    const m=await repo.get('minecraft:'+id);
    assert.equal(m.parts.length,0);
    assert.equal(m.invisible,true);
  }
  for (const id of ['structure_void','void_air','example:barrier']) assert.equal((await repo.get(id)).invisible,undefined);
});

test('multipart defaults distinguish disconnected bars from vines, bamboo and pink petals',async t=>{
  const modelBox={elements:[{from:[7,0,0],to:[9,16,8],faces:{north:{texture:'block/test'}}}]};
  const multi=rules=>({multipart:rules.map(([when,y])=>({when,apply:{model:'block/stem',y}}))});
  const {repo}=await setup(t,[model('stem',modelBox),
    state('iron_bars',multi([[{north:'false',east:'false'},0],[{north:'true'},180],[{east:'true'},90]])),
    state('vine',multi([[{north:'true'},0],[{up:'true'},90]])),
    state('bamboo',multi([[{age:'0'},90],[{age:'1'},180]])),
    state('pink_petals',multi([[{facing:'north',flower_amount:'1|2'},0],[{facing:'north',flower_amount:'2'},180]]))
  ]);
  const directions=async id=>(await repo.get('minecraft:'+id)).parts.map(p=>p.y);
  assert.deepEqual(await directions('iron_bars'),[0]);
  assert.deepEqual(await directions('iron_bars[east=true]'),[90]);
  assert.deepEqual(await directions('iron_bars[east=true,north=true]'),[180,90]);
  assert.deepEqual(await directions('vine[north=true]'),[0]);
  assert.deepEqual(await directions('bamboo'),[90]);
  assert.deepEqual(await directions('bamboo[age=1]'),[180]);
  assert.deepEqual(await directions('pink_petals'),[0]);
  assert.deepEqual(await directions('pink_petals[flower_amount=2]'),[0,180]);
});

test('client-only block entities preserve orientation, double chest seams, two bed halves and sign offsets',async t=>{
  const ids=['chest','pink_bed','cherry_wall_sign','oak_sign','red_wall_banner','white_shulker_box','zombie_head','decorated_pot'];
  const {repo}=await setup(t,ids.flatMap(id=>[state(id),model(id)]));
  const read=async id=>(await repo.get('minecraft:'+id)).parts[0];
  const left=await read('chest[type=left,facing=east]'),right=await read('chest[type=right,facing=east]');
  assert.equal(left.y,90);
  assert.equal(right.y,90);
  assert.deepEqual(left.elements[0].to,[16,10,15]);
  assert.equal(left.elements[0].faces.east,undefined);
  assert.deepEqual(right.elements[0].from,[0,0,1]);
  assert.equal(right.elements[0].faces.west,undefined);
  assert.equal(left.elements[0].faces.north.texture,'minecraft:entity/chest/normal_left');
  const head=await read('pink_bed[part=head]'),foot=await read('pink_bed[part=foot]');
  assert.equal(head.elements[1].from[2],0);
  assert.equal(foot.elements[1].from[2],13);
  assert.notDeepEqual(head.elements[0].faces.up.uv,foot.elements[0].faces.up.uv);
  const sign=await read('cherry_wall_sign[facing=west]');
  assert.equal(sign.y,270);
  assert.equal(sign.elements.length,1);
  assert.equal(sign.elements[0].faces.north.texture,'minecraft:entity/signs/cherry');
  assert.equal((await read('oak_sign[rotation=3]')).elements[0].rotation.angle,112.5);
  assert.equal((await read('red_wall_banner[facing=south]')).elements[1].faces.north.texture,'minecraft:block/red_wool');
  for (const id of ids) {
    const item=await read(id);
    for (const el of item.elements) for (const face of Object.values(el.faces)) {
      if (face.uv) assert.ok(face.uv.every(v=>v>=0&&v<=16),id);
    }
  }
});

test('real Java client renders cutouts, tinted overlays, chains, oriented panes and bars when provided',async t=>{
  const file=process.env.MCARCHER_CLIENT_JAR;
  if (!file) { t.skip('set MCARCHER_CLIENT_JAR to a local 1.20.1 Java client JAR'); return; }
  const repo=new ModelRepository();
  await repo.add(path.resolve(file));
  const ids=repo.vanillaBlocks();
  const read=async state=>{
    assert.ok(ids.includes('minecraft:'+state.split('[')[0]),state);
    const m=await repo.get('minecraft:'+state);
    assert.ok(m.parts.length,state);
    for (const p of m.parts) for (const el of p.elements) for (const f of Object.values(el.faces)) {
      assert.ok(m.textures[f.texture]?.length,state+' '+f.texture);
    }
    return m.parts;
  };
  for (const state of ['grass','tall_grass[half=lower]','poppy','dandelion','glass','cherry_wall_sign','chest',
    'pink_bed[part=head]','white_shulker_box','water[level=0]','bubble_column','vine[north=true]','bamboo','pink_petals']) await read(state);
  assert.equal((await read('grass_block[snowy=false]'))[0].elements[0].faces.up.tintindex,0);
  assert.deepEqual((await read('chain[axis=x]')).map(p=>[p.x,p.y]),[[90,90]]);
  assert.deepEqual((await read('chain[axis=z]')).map(p=>[p.x,p.y]),[[90,0]]);
  assert.deepEqual((await read('chain[axis=y]')).map(p=>[p.x,p.y]),[[0,0]]);
  for (const id of ['iron_bars','glass_pane','cyan_stained_glass_pane']) {
    for (let n=0;n<16;n++) await read(id+'['+['north','east','south','west'].map((dir,i)=>dir+'='+!!(n&(1<<i))).join(',')+']');
  }
});
