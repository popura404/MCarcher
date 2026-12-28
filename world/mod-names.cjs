'use strict';

const {adapterList,getAdapter}=require('./adapters.cjs');
const HAN=/[\u3400-\u9fff]/u;

// Match exact archive keys only. Keep selection constant-time per entry,
// including when many installed adapters are unrelated to the current JAR.
function nameResourceFilter(){
  const paths=new Set();
  for(const {naming} of adapterList()){
    if(!naming)continue;
    paths.add(naming.templates);
    if(naming.materials)paths.add(naming.materials);
  }
  return (name,standard)=>Boolean(standard)||paths.has(name);
}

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

function* definitions(data,kind,{listField='entries',kindField='type',idField='id'}){
  if(!data||!Object.hasOwn(data,listField)||!Array.isArray(data[listField]))return;
  for(const row of data[listField]){
    if(!row||!Object.hasOwn(row,kindField)||row[kindField]!==kind||!Object.hasOwn(row,idField))continue;
    const name=row[idField];
    if(typeof name==='string'&&name.length<=128)yield name;
  }
}

async function inferNames(namespace,group,zh,naming,declarations,read){
  const templateFile=declarations.get(naming.templates);
  if(!templateFile)return;
  const templates=new Map();
  for(const name of definitions(await read(templateFile),naming.templateKind,naming)){
    if(!/^[a-z0-9_]+$/.test(name))continue;
    let label=text(zh,(naming.labelType??'item')+'.'+namespace+'.'+name);
    if(naming.trim&&label?.endsWith(naming.trim))label=label.slice(0,-naming.trim.length).trimEnd();
    if(label&&HAN.test(label))templates.set(name,label);
  }
  if(!templates.size)return;
  const vanilla=new Map(),direct=new Map();
  const nativeFile=declarations.get(naming.materials);
  if(nativeFile){
    for(const name of definitions(await read(nativeFile),naming.materialKind,naming)){
      if(!/^minecraft:[a-z0-9_]+$/.test(name))continue;
      const suffix=name.slice('minecraft:'.length),label=materialAlias(suffix);
      if(label)vanilla.set(suffix,label);
    }
  }
  // Snapshot genuine block keys from this archive before deriving anything.
  // This avoids chaining guesses or mixing translations from different JARs.
  for(const b of group){
    const key=b.id.slice(namespace.length+1);
    if(b.source==='zh_cn'&&HAN.test(b.name)&&Object.hasOwn(zh,'block.'+namespace+'.'+key))
      direct.set(key,b.name);
  }
  for(const b of group){
    if(b.name&&HAN.test(b.name))continue;
    const key=b.id.slice(namespace.length+1);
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
      }else if(suffix===naming.testSuffix){
        name=shape+'（测试）';
        source='template-test';
      }
      if(name)break;
    }
    if(!name&&naming.combinePairs){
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

// Process each namespace independently. Never retain all language JSON at
// once or borrow a shape, translation or material from another namespace/JAR.
async function applyNames(blocks,selected,read){
  const groups=new Map(),declarations=new Map();
  for(const block of blocks.values()){
    const ns=block.id.slice(0,block.id.indexOf(':'));
    if(!groups.has(ns))groups.set(ns,{items:[],zh_cn:[],en_us:[]});
    groups.get(ns).items.push(block);
  }
  for(const entry of selected){
    if(entry.lang)groups.get(entry.name.split('/')[1])?.[entry.lang].push(entry);
    else if(!entry.id&&!declarations.has(entry.name))declarations.set(entry.name,entry);
  }
  for(const [ns,group] of groups){
    const {naming,keywords}=getAdapter(ns)??{};
    let zh;
    for(const locale of ['zh_cn','en_us']){
      for(const entry of group[locale]){
        if(group.items.every(b=>b.name))break;
        const lang=await read(entry);
        if(!lang)continue;
        if(locale==='zh_cn'&&naming)zh??=lang;
        for(const b of group.items){
          const translated=!b.name&&displayName(lang,b.id);
          if(translated){
            b.name=translated;
            b.source=locale;
          }
        }
      }
    }
    if(zh)await inferNames(ns,group.items,zh,naming,declarations,read);
    // Explicit keywords augment the labels of already discovered blockstates.
    // They never register new IDs, grant permissions or replace translations.
    if(keywords)for(const b of group.items){
      const key=b.id.slice(ns.length+1);
      if(Object.hasOwn(keywords,key))b.aliases=[...new Set([...(b.aliases||[]),...keywords[key]])];
    }
  }
}

module.exports={nameResourceFilter,applyNames};
