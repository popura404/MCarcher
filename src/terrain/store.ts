import type {Emit} from '../../engine/model.ts'
import type {Bounds,Item,Terrain,Chunk} from '../model'
import type {NatureChunk,NatureLayer,GroundColumn} from './types'

export const NO_SURFACE=-8192
export function readBiome(c:Chunk,x:number,y:number,z:number){
 const section=c.biomes?.find(s=>s.y===(y>>4))
 return section?.palette[section.cells[(y>>2&3)*16+(z>>2&3)*4+(x>>2&3)]]
}
export function estimatedNature(layer:NatureLayer){
 let n=0
 for(const {columns:a,biomes} of layer.chunks){
  n+=biomes.length/3
  for(let i=0;i<256;i++)for(let j=a[i]+3;j<a[i+1];j+=4)n+=a[j+1]-a[j]+1
 }
 return n
}
const key=(cx:number,cz:number)=>cx+','+cz
const coordinate=(x:number,z:number)=>(z&15)*16+(x&15)
const indexes=new WeakMap<NatureLayer,Map<string,NatureChunk>>()
function index(layer:NatureLayer){
 let map=indexes.get(layer)
 if(!map){
  map=new Map(layer.chunks.map(t=>[key(t.cx,t.cz),t]))
  indexes.set(layer,map)
 }
 return map
}
export function natureTile(o:Terrain,x:number,z:number){
 return o.nature&&index(o.nature).get(key(x>>4,z>>4))
}
export function natureColumn(o:Terrain,x:number,z:number):GroundColumn|undefined{
 const data=natureTile(o,x,z)?.columns
 if(!data)return
 const i=coordinate(x,z),a=data[i]
 if(a===data[i+1])return
 const value=(n:number)=>n===NO_SURFACE?null:n
 const ground=value(data[a]),water=value(data[a+1]),top=value(data[a+2])
 return {ground,water,top,depth:ground!==null&&water!==null?Math.max(0,water-ground):0}
}
export function tileBlock(t:NatureChunk,x:number,y:number,z:number,rule=false){
 const a=t.columns,i=coordinate(x,z),end=a[i+1]
 for(let k=a[i]+3;k<end;k+=4){
  if(y<a[k])return
  if(y<=a[k+1])return rule?t.rules[a[k+3]]:t.palette[a[k+2]]
 }
}
export function natureBlock(o:Terrain,x:number,y:number,z:number){
 const t=natureTile(o,x,z)
 return t&&tileBlock(t,x,y,z)
}
export function natureBiome(o:Terrain,x:number,y:number,z:number){
 const t=natureTile(o,x,z)
 if(!t)return
 const i=(z>>2&3)*4+(x>>2&3),q=y>>2,b=t.biomes
 let lo=0,hi=b.length/3
 while(lo<hi){
  const mid=(lo+hi)>>1,k=3*mid
  if(b[k]===i&&b[k+1]===q)return t.biomePalette[b[k+2]]
  if(b[k]<i||b[k]===i&&b[k+1]<q)lo=mid+1
  else hi=mid
 }
}
export function* tiles(layer:NatureLayer,clip?:Bounds){
 if(!clip){yield* layer.chunks;return}
 const left=clip.minX>>4,right=clip.maxX>>4,top=clip.minZ>>4,bottom=clip.maxZ>>4
 if((right-left+1)*(bottom-top+1)>layer.chunks.length){
  for(const t of layer.chunks)if(t.cx>=left&&t.cx<=right&&t.cz>=top&&t.cz<=bottom)yield t
 }else{
  const map=index(layer)
  for(let z=top;z<=bottom;z++)for(let x=left;x<=right;x++){
   const t=map.get(key(x,z))
   if(t)yield t
  }
 }
}
export function emitNature(layer:NatureLayer,emit:Emit,clip?:Bounds){
 for(const {cx,cz,columns:a,palette} of tiles(layer,clip)){
  for(let i=0;i<256;i++){
   const end=a[i+1]
   if(a[i]===end)continue
   const x=cx*16+(i&15),z=cz*16+(i>>4)
   if(clip&&(x<clip.minX||x>clip.maxX||z<clip.minZ||z>clip.maxZ))continue
   for(let k=a[i]+3;k<end;k+=4){
    const low=clip?Math.max(clip.minY,a[k]):a[k],high=clip?Math.min(clip.maxY,a[k+1]):a[k+1]
    const state=palette[a[k+2]]
    for(let y=low;y<=high;y++)emit(x,y,z,state)
   }
  }
 }
}
export type BiomeEmit=(x:number,y:number,z:number,id:string,owner:string)=>void
export function emitBiomes(items:Item[],emit:BiomeEmit,clip?:Bounds){
 for(const o of items){
  if(o.hidden||o.kind!=='terrain'||!o.nature)continue
  for(const {cx,cz,biomes:b,biomePalette} of tiles(o.nature,clip)){
   for(let i=0;i<b.length;i+=3){
    const x=cx*16+(b[i]&3)*4,y=b[i+1]*4,z=cz*16+(b[i]>>2)*4
    if(clip&&!containsCell(clip,x,y,z))continue
    emit(x,y,z,biomePalette[b[i+2]],o.id)
   }
  }
 }
}
export function containsCell(b:Bounds,x:number,y:number,z:number){
 return x>=b.minX&&x+3<=b.maxX&&y>=b.minY&&y+3<=b.maxY&&z>=b.minZ&&z+3<=b.maxZ
}
export function overlapsCell(b:Bounds,x:number,y:number,z:number){
 return x<=b.maxX&&x+3>=b.minX&&y<=b.maxY&&y+3>=b.minY&&z<=b.maxZ&&z+3>=b.minZ
}
