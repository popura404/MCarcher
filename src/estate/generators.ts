import {generatorFormat,packList,resolveGenerator,type Pack} from '../../world/packs.cjs'

// Only the selected, host-validated manifest is needed for planning. Never
// transfer design documents, files, install paths or material adapters.
export function generatorSnapshot(ref?:string):Pack[]{
 if(!ref)return []
 const packs=packList()??[],g=resolveGenerator(ref,packs)
 const selected=packs.find(p=>p.enabled&&!p.conflict&&p.manifest.format===generatorFormat&&
  p.manifest.id===g.packId&&p.manifest.version===g.packVersion&&p.digest===g.digest)
 if(!selected)throw Error('建筑包来源已变化，请重新试算')
 // Never expose the registry's mutable nested defaults under a fixed
 // digest, even before postMessage makes its own transfer copy.
 return [{manifest:structuredClone({...selected.manifest,documents:[]}),
  origin:selected.origin,enabled:true,digest:g.digest,files:{}}]
}

function object(v:unknown){
 if(!v||typeof v!=='object'||Array.isArray(v))throw Error('建筑包参数须为对象')
 return v as Record<string,unknown>
}

// The public request needs only a ref. A reviewed or saved spec carries a
// complete pin. Never silently retarget an old candidate after a pack change.
export function applyGenerator(a:Record<string,unknown>){
 const input=object(a.estate)
 if(input.generator===undefined)return a
 const pin=object(input.generator)
 if(typeof pin.ref!=='string'||Object.keys(pin).some(k=>!['ref','version','digest'].includes(k)))
  throw Error('建筑包只接受生成器引用与完整版本摘要')
 const {type,ref,packVersion:version,digest,defaults}=resolveGenerator(pin.ref)
 if(type!=='estate'&&type!=='wall'&&type!=='walkway')throw Error('小区只接受建筑包中的小区、围墙或步道生成器')
 if(('version' in pin||'digest' in pin)&&(pin.version!==version||pin.digest!==digest))
  throw Error('建筑包版本或内容已变化，请恢复对应版本再重算，或用新版本重新试算')
 const preset=defaults.estate??{}
 const estate:Record<string,unknown>={
  ...(defaults.era?{era:defaults.era}:{}),...preset,...input,generator:{ref,version,digest}
 }
 for(const k of ['building','wall','walk'] as const){
  if(preset[k]&&input[k]!==undefined)estate[k]={...preset[k],...object(input[k])}
 }
 const counts={residential:6,...defaults.counts,...(a.counts===undefined?{}:object(a.counts))}
 return {...a,counts,estate}
}
