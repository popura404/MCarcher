import type {SamplingContext} from '../agent-sample'
import {key,type Chunk} from '../model'
import type {DistrictCandidate,PlanOptions} from './types'

type Raw=Chunk|null|{error:string}
type Evidence=DistrictCandidate['evidence']

// Hash original chunk data before historical layers are restored. Anvil file
// timestamps alone can miss writes within the same second or on a copied world.
async function fingerprint(raw:Raw){
 if(!raw||'error' in raw)return 'unknown'
 const {cx,cz,status,partial,dataVersion,palette,blockEntities,sections}=raw
 if(!sections)return 'incomplete'
 const header=new TextEncoder().encode(JSON.stringify([cx,cz,status,partial,dataVersion,palette,blockEntities,sections.map(s=>s.y),raw.biomes?.map(b=>[b.y,b.palette])]))
 const arrays=[raw.heights,raw.top,...sections.map(s=>s.blocks),...(raw.biomes??[]).map(b=>b.cells)]
 if(arrays.some(a=>!a||!ArrayBuffer.isView(a)))return 'invalid'
 const bytes=new Uint8Array(header.length+arrays.reduce((n,a)=>n+a.byteLength,0))
 bytes.set(header)
 let pos=header.length
 for(const a of arrays){
  bytes.set(new Uint8Array(a.buffer,a.byteOffset,a.byteLength),pos)
  pos+=a.byteLength
 }
 const hash=new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))
 return [...hash].map(n=>n.toString(16).padStart(2,'0')).join('')
}

export function watchSite(source:SamplingContext,signal?:AbortSignal){
 const {project,world}=source,{objects,zones,ground,patches,catalog,stylePresets}=project,serial=world?.serial
 const seen=new Map<string,Evidence[number]>()
 let invalid=false
 function check(){
  signal?.throwIfAborted()
  if(invalid||source.project!==project||source.world!==world||world?.serial!==serial||project.objects!==objects||
     project.zones!==zones||project.ground!==ground||project.catalog!==catalog||project.patches!==patches||
     project.stylePresets!==stylePresets)
   throw Error('试算期间工程或底图已变化，请重新预览')
 }
 const ctx:SamplingContext={
  project,world,get index(){check();return source.index},
  restore(chunk){check();source.restore(chunk)},
  async readChunks(coords,detail){
   check()
   const group=await source.readChunks(coords,detail).catch(()=>coords.map(()=>null))
   check()
   if(!detail)return group
   try{
    const hashes=await Promise.all(coords.map((_,i)=>fingerprint(group[i])))
    coords.forEach(([x,z],i)=>{
     const k=key(x,z),hash=hashes[i],prev=seen.get(k)
     if(prev&&prev[2]!==hash)invalid=true
     else seen.set(k,[x,z,hash])
    })
   }catch{invalid=true}
   check()
   return group
  }
 }
 return {ctx,check,evidence:():Evidence=>[...seen.values()]}
}

export async function verifySite(ctx:SamplingContext,evidence:Evidence,options:PlanOptions={}){
 const {signal,onProgress}=options
 signal?.throwIfAborted()
 if(ctx.project.world&&!ctx.world)throw Error('关联存档离线，请重新关联后再规划')
 if(Boolean(ctx.world)!==Boolean(evidence.length))throw Error('关联存档与预览不一致，请重新规划')
 const watched=watchSite(ctx,signal)
 for(let i=0;i<evidence.length;i+=8){
  const group=evidence.slice(i,i+8)
  onProgress?.('核对底图',i,evidence.length)
  await watched.ctx.readChunks(group.map(([x,z])=>[x,z]),true)
  watched.check()
 }
 const actual=watched.evidence()
 for(const [i,[x,z,hash]] of evidence.entries()){
  if(hash!==actual[i]?.[2])throw Error('底图区块 ('+x+', '+z+') 已变化，请重新规划')
 }
 if(evidence.length)onProgress?.('核对底图',evidence.length,evidence.length)
 watched.check()
}
