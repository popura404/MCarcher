import {canonicalState} from '../../engine/states.ts'
import {validateNatureTool} from './tool-schema'
import {validateSource} from './source-spec'
import type {Bounds,Terrain,CatalogData} from '../model'
import type {NatureLayer} from './types'
import {containsCell,NO_SURFACE} from './store'

/** Verify snapshots at the archive boundary. A missing mod is a reason to
 * stop a new export, never to silently rebuild or discard an existing tile. */
function exact(o:unknown,fields:string[]){
 if(!o||typeof o!=='object'||Array.isArray(o)||Object.keys(o).length!==fields.length||
    !fields.every(k=>Object.hasOwn(o,k)))throw Error('自然图层字段缺失或版本不支持')
}
export function checkArea(a:Bounds){
 exact(a,['minX','maxX','minY','maxY','minZ','maxZ'])
 const w=a.maxX-a.minX+1,d=a.maxZ-a.minZ+1
 if(!Object.values(a).every(Number.isSafeInteger)||w<1||d<1||w>1024||d>1024||w*d>393216||
    a.minY>a.maxY||a.minY< -2048||a.maxY>2047||
    Math.max(Math.abs(a.minX),Math.abs(a.maxX),Math.abs(a.minZ),Math.abs(a.maxZ))>29_999_983)
  throw Error('自然选区须为有效整数范围，每边至多 1024 格，面积至多 393216 格')
}
function inColumn(a:Bounds,x:number,z:number){return x>=a.minX&&x<=a.maxX&&z>=a.minZ&&z<=a.maxZ}
export function validateLayer(o:Terrain){
 const n=o.nature!
 exact(n,['version','operation','seed','revision','area','parameters','chunks'])
 if(n.version!==1||!Number.isSafeInteger(n.seed)||!Number.isSafeInteger(n.revision)||n.revision<1||
    typeof n.operation!=='string'||!n.parameters||n.operation!==n.parameters.kind||!Array.isArray(n.chunks)||!n.chunks.length||n.chunks.length>2048)
  throw Error('自然图层版本、来源或修订无效')
 checkArea(n.area)
 if(o.x!==n.area.minX||o.z!==n.area.minZ||o.min!==n.area.minY||o.max!==n.area.maxY||o.y!==o.min||
    o.width!==n.area.maxX-o.x+1||o.depth!==n.area.maxZ-o.z+1||o.heights.length!==1||o.water||o.invert)
  throw Error('自然图层的坐标与来源范围不一致，请在自然环境中重新试算')
 const snapshot=n.operation==='snapshot'||n.operation==='surface'||n.operation==='heightmap'
 let last=-Infinity
 for(const t of n.chunks){
  exact(t,['cx','cz','columns','palette','rules','biomes','biomePalette',...(t.originals?['originals']:[]),...(t.originalBiomes?['originalBiomes']:[])])
  const {cx,cz,columns:a,palette,rules,biomes:b,biomePalette:ids}=t
  const order=cz*4194304+cx
  if(!Number.isSafeInteger(cx)||!Number.isSafeInteger(cz)||cx<(n.area.minX>>4)||cx>(n.area.maxX>>4)||
    cz<(n.area.minZ>>4)||cz>(n.area.maxZ>>4)||order<=last||!(a instanceof Int32Array)||a.length<257||
    a[0]!==257||a[256]!==a.length||!(b instanceof Int32Array)||b.length%3!==0||a.length===257&&!b.length)
   throw Error('自然区块索引重复或损坏')
  last=order
  for(const list of [palette,rules,ids])if(!Array.isArray(list)||list.length>65536||
    list.some(s=>typeof s!=='string'||s.length>1024)||new Set(list).size!==list.length)throw Error('自然区块调色板无效')
  for(const s of palette)if(canonicalState(s)!==s)throw Error('地层材料状态无效')
  if(ids.some(s=>!/^[-a-z0-9_.]+:[a-z0-9_./-]+$/.test(s)))throw Error('群系 ID 无效')
  let writes=0
  for(let i=0;i<256;i++){
   const x=cx*16+(i&15),z=cz*16+(i>>4),start=a[i],end=a[i+1]
   if(start===end)continue
   if(!inColumn(n.area,x,z)||end>a.length||end-start<7||(end-start-3)%4!==0)throw Error('地形列超界或缺少数据')
   for(let k=start;k<start+3;k++)if(a[k]!==NO_SURFACE&&Math.abs(a[k])>4096)throw Error('地形高程损坏')
   let prev=n.area.minY-1
   for(let k=start+3;k<end;k+=4){
    if(a[k]<=prev||a[k+1]<a[k]||a[k+1]>n.area.maxY||!palette[a[k+2]]||rules[a[k+3]]===undefined)
     throw Error('地层范围、顺序或材料引用损坏')
    writes+=a[k+1]-a[k]+1
    prev=a[k+1]
   }
  }
  // Only source snapshots can contain a complete volume without an
  // accompanying delta. Edits require one original per actual write.
  if(!snapshot&&writes&&!t.originals)throw Error('自然图层缺少笔触原值')
  if(!snapshot&&b.length&&!t.originalBiomes)throw Error('自然图层缺少群系原值')
  if(t.originals){
   const r=t.originals
   if(!(r instanceof Int32Array)||!r.length||r.length%2)throw Error('笔触原值长度无效')
   let covered=0
   for(let k=0;k<r.length;k+=2){
    if(r[k]<=0||!palette[r[k+1]])throw Error('笔触原值索引无效')
    covered+=r[k]
   }
   if(covered!==writes)throw Error('笔触原值与改动范围不一致')
  }
  if(t.originalBiomes&&(!(t.originalBiomes instanceof Int32Array)||t.originalBiomes.length!==b.length/3||
    t.originalBiomes.some(i=>!ids[i])))throw Error('群系原值与改动范围不一致')
  for(let k=0;k<b.length;k+=3){
   const i=b[k],qy=b[k+1]
   if(i<0||i>=16||!ids[b[k+2]]||k&&(i<b[k-3]||i===b[k-3]&&qy<=b[k-2])||
      !containsCell(n.area,cx*16+(i&3)*4,qy*4,cz*16+(i>>2)*4))throw Error('群系单元超界、重复或引用无效')
  }
 }
}

export function encodeLayer(n:NatureLayer,encode:(a:Uint16Array|Int32Array)=>string){
 const parameters=JSON.parse(JSON.stringify(n.parameters,(_,v)=>v instanceof Uint16Array?{u16:encode(v)}:v))
 return {...n,parameters,chunks:n.chunks.map(t=>({...t,columns:encode(t.columns),biomes:encode(t.biomes),
  ...(t.originals?{originals:encode(t.originals)}:{}),...(t.originalBiomes?{originalBiomes:encode(t.originalBiomes)}:{})}))}
}
export function decodeLayer(value:unknown,decode:(s:string)=>Uint16Array,catalog?:CatalogData):NatureLayer{
 const n=value as NatureLayer
 if(!Array.isArray(n?.chunks)||n.chunks.length>2048)throw Error('自然图层缺失区块')
 function unpack(data:unknown){
  if(typeof data!=='string'||data.length>32*1024*1024)throw Error('地形区块编码损坏')
  const a=decode(data)
  if(a.byteLength%4)throw Error('地形区块长度损坏')
  return new Int32Array(a.buffer,a.byteOffset,a.byteLength/4)
 }
 for(const t of n.chunks){
  t.columns=unpack(t.columns)
  t.biomes=unpack(t.biomes)
  if(t.originals!==undefined)t.originals=unpack(t.originals)
  if(t.originalBiomes!==undefined)t.originalBiomes=unpack(t.originalBiomes)
 }
 if(!n.parameters||typeof n.parameters!=='object')throw Error('自然图层参数缺失')
 n.parameters=JSON.parse(JSON.stringify(n.parameters),(_,v)=>v&&typeof v==='object'&&Object.hasOwn(v,'u16')&&
  Object.keys(v).length===1?decode(v.u16):v)
 if(['heightmap','strata','snapshot','surface','extension'].includes(n.operation))validateSource(n.parameters,catalog)
 else validateNatureTool(n.parameters,catalog,true)
 return n
}
