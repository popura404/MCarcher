'use strict';

// Some Yuushya blockstates have no per-block language entry. The mod defines
// shapes as template items and combines them with named material resources.
// Read only the two small declaration files needed to interpret existing IDs.
// Never generate a Cartesian product of possible or unregistered blocks.
const TEMPLATE='data/yuushya/register/template.json';
const VANILLA='data/yuushya/register/texture_remain.json';
const selectNameResource=(name,standard)=>Boolean(standard)||name===TEMPLATE||name===VANILLA;
const HAN=/[\u3400-\u9fff]/u;

function text(lang,key){
  if(!Object.hasOwn(lang,key)||typeof lang[key]!=='string')return;
  const s=lang[key].slice(0,512).replace(/§[a-z0-9]/gi,'')
    .replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069<>]/g,'').trim().slice(0,100);
  return s||undefined;
}

function displayName(lang,id){
  const suffix=id.replace(':','.').replaceAll('/','.');
  return text(lang,'block.'+suffix)||text(lang,'item.'+suffix);
}

// Our own search terms for vanilla materials, used only when the mod declares
// a texture referring to the corresponding minecraft: ID. These are aliases.
const colors={
  white:'白色',orange:'橙色',magenta:'品红色',light_blue:'浅蓝色',
  yellow:'黄色',lime:'黄绿色',pink:'粉色',gray:'灰色',
  light_gray:'浅灰色',cyan:'青色',purple:'紫色',blue:'蓝色',
  brown:'棕色',green:'绿色',red:'红色',black:'黑色'
};
const species={
  oak:'橡木',spruce:'云杉木',birch:'白桦木',jungle:'丛林木',acacia:'金合欢木',
  dark_oak:'深色橡木',cherry:'樱花木',mangrove:'红树木',bamboo:'竹',
  crimson:'绯红',warped:'诡异'
};
function materialAlias(name){
  if(name==='stone')return '石头';
  if(name==='cobblestone')return '圆石';
  if(name==='bricks')return '红砖';
  const colored=/^([a-z_]+)_(concrete|wool)$/.exec(name);
  if(colored&&Object.hasOwn(colors,colored[1]))
    return colors[colored[1]]+(colored[2]==='concrete'?'混凝土':'羊毛');
  const wood=/^(stripped_)?([a-z_]+)_(planks|wood|stem)$/.exec(name);
  if(wood&&Object.hasOwn(species,wood[2]))
    return (wood[1]?'去皮':'')+species[wood[2]]+(wood[3]==='planks'?'板':wood[3]==='stem'?'菌柄':'');
}

// Keep short original labels such as EXIT and PS4 intact. Additional Chinese
// keywords are explicitly separate from the source label and never official.
const keywords=new Map([
  ['yuushya:jellie',['猫摆件']],
  ['yuushya:ps4',['游戏机','主机']],
  ['yuushya:switch',['游戏机','掌机']],
  ['doomsday_decoration:exit',['出口标志']],
  ['doomsday_decoration:stop',['停车标志','停止']],
  ['doomsday_decoration:apecube',['方块']]
]);
function extraKeywords(block){
  if(block.name&&!HAN.test(block.name)&&keywords.has(block.id))block.aliases=keywords.get(block.id).slice();
}

function definitions(data,kind){
  if(!Array.isArray(data?.block))return [];
  return data.block.filter(row=>row?.class_type===kind&&typeof row.name==='string'&&row.name.length<=128);
}

async function inferYuushya(group,zh,selected,read){
  if(!group||!zh)return;
  const templateFile=selected.find(e=>e.name===TEMPLATE);
  if(!templateFile)return;
  const templates=new Map();
  for(const {name} of definitions(await read(templateFile),'template')){
    if(!/^[a-z0-9_]+$/.test(name))continue;
    const label=text(zh,'item.yuushya.'+name)?.replace(/\s*模板$/u,'').trim();
    if(label&&HAN.test(label))templates.set(name,label);
  }
  if(!templates.size)return;
  const vanilla=new Map(),direct=new Map();
  const nativeFile=selected.find(e=>e.name===VANILLA);
  if(nativeFile){
    for(const {name} of definitions(await read(nativeFile),'remain')){
      if(!/^minecraft:[a-z0-9_]+$/.test(name))continue;
      const suffix=name.slice('minecraft:'.length),label=materialAlias(suffix);
      if(label)vanilla.set(suffix,label);
    }
  }
  // Snapshot genuine block keys from this archive before deriving anything.
  // This avoids chaining guesses or mixing translations from different JARs.
  for(const b of group){
    const key=b.id.slice('yuushya:'.length);
    if(b.source==='zh_cn'&&HAN.test(b.name)&&Object.hasOwn(zh,'block.yuushya.'+key))
      direct.set(key,b.name);
  }
  for(const b of group){
    if(b.name&&HAN.test(b.name))continue;
    const key=b.id.slice('yuushya:'.length);
    if(key.length>192||!/^[a-z0-9_]+$/.test(key))continue;
    let name,source;
    // A template can itself contain underscores. Prefer the longest complete
    // prefix having a recognized suffix, never a partial substring match.
    for(let cut=key.lastIndexOf('_');cut>0;cut=key.lastIndexOf('_',cut-1)){
      const prefix=key.slice(0,cut),suffix=key.slice(cut+1);
      const shape=templates.get(prefix);
      if(!shape)continue;
      const material=direct.get(suffix)||vanilla.get(suffix);
      if(material){
        name=material+shape;
        source=direct.has(suffix)?'template':'template-vanilla';
      }else if(suffix==='test'){
        name=shape+'（测试）';
        source='template-test';
      }
      if(name)break;
    }
    if(!name){
      // Two independent named blocks can also form a small compound, such
      // as a food served on a plate. Only combine exact localized tokens.
      const parts=key.split('_');
      if(parts.length===2&&direct.has(parts[0])&&direct.has(parts[1])){
        name=direct.get(parts[0])+direct.get(parts[1]);
        source='parts';
      }
    }
    if(!name)continue;
    name=name.slice(0,100);
    if(b.name)b.aliases=[name];
    else Object.assign(b,{name,inferred:true,source});
  }
}

module.exports={selectNameResource,displayName,extraKeywords,inferYuushya};
