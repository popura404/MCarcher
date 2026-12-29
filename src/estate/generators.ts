import {packList,resolveGenerator,type Pack} from '../../world/packs.cjs'

// Only the selected, host-validated manifest is needed for planning. Never
// transfer design documents, files, install paths or material adapters.
export function generatorSnapshot(ref?:string):Pack[]{
 if(!ref)return []
 const g=resolveGenerator(ref)
 return (packList()??[]).filter(p=>p.enabled&&p.manifest.id===g.packId).map(p=>({
  manifest:{...p.manifest,documents:[]},origin:p.origin,enabled:true,digest:p.digest,files:{}
 }))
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
 const {ref,packVersion:version,digest,defaults}=resolveGenerator(pin.ref)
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
