import {key,type Item,type Chunk,type HistoryPatch,type World} from '../model'
import {mergeBaseline,type CellMap,type Scope} from '../baseline'
import {biomeIndex} from '../registry'
import {emitBiomes,overlapsCell,readBiome} from './store'
import type {Clash} from '../conflicts'

export function biomePatch(items:Item[],scene:Item[]|undefined,old:HistoryPatch[],owners:Map<string,number>,scope:Scope,
 world:Pick<World,'minY'|'maxY'>|undefined,registry?:string[]){
 const coords:CellMap=new Map(),states=new Map<string,number>(),known=biomeIndex(registry)
 let skipped=0,restored=0
 function id(p:Map<string,number>,s:string){
  if(!p.has(s))p.set(s,p.size)
  if(p.size>65536)throw Error('群系调色板超过 65536 种，请按区域拆分')
  return p.get(s)!
 }
 emitBiomes(items,(x,y,z,s,owner)=>{
  if(scope.zones.some(q=>overlapsCell(q,x,y,z))){skipped++;return}
  if(x< -29999983||x+3>29999983||z< -29999983||z+3>29999983||y<(world?.minY??-64)||y+3>(world?.maxY??319))
   throw Error('群系采样超出维度或世界边界 '+[x,y,z])
  coords.set([x,y,z].join(),[x,y,z,id(states,s),owners.get(owner)!])
  if(coords.size>1250000)throw Error('群系范围过大，请缩小施工选区')
 },scope.area)
 const prior=old.flatMap(h=>h.biomes?[{ids:h.ids,status:h.status,...h.biomes}]:[])
 const claimed=new Set<string>()
 if(scope.single&&scene){
  const tracked=new Set<string>()
  for(const h of prior)for(const [x,y,z,,,,i] of h.changes)if(owners.has(h.ids[i]))tracked.add([x,y,z].join())
  emitBiomes(scene,(x,y,z,s,owner)=>{
   const k=[x,y,z].join()
   if(owners.has(owner))claimed.delete(k)
   else if(coords.has(k)||tracked.has(k))claimed.add(k)
  },scope.area)
  for(const k of claimed)coords.delete(k)
 }
 const previous=mergeBaseline(prior,coords,owners,{...scope,biome:true,claimed},s=>id(states,s))
 const keep:HistoryPatch[]=previous.keep.map(({status,ids,changes,palette})=>({status,ids,changes:[],palette:[],biomes:{changes,palette}}))
 const groups=new Map<string,number[][]>()
 for(const row of coords.values()){
  const k=key(row[0]>>4,row[2]>>4)
  if(!groups.has(k))groups.set(k,[])
  groups.get(k)!.push(row)
 }
 const table=[...states.keys()],patch=new Map<string,number>(),history=new Map<string,number>()
 const changes:number[][]=[],tracked:number[][]=[]
 const missing=new Map<string,{state:string,x:number,y:number,z:number,count:number}>()
 function visit(k:string,c:Chunk|null|undefined,conflict:(entry:Clash)=>void){
  for(const [x,y,z,n,source] of groups.get(k)??[]){
   const target=table[n],pos=[x,y,z].join(),prev=previous.prior.get(pos)
   const now=c?readBiome(c,x,y,z):'minecraft:plains'
   if(!now)throw Error('缺少原存档群系数据，无法核对 '+pos)
   const original=prev?.original??now
   if(c&&now!==target&&prev&&prev.wanted!==now&&prev.observed!==now){
    conflict({x,y,z,kind:'changed',biome:true,actual:now,next:target,previous:prev.wanted})
    continue
   }
   if(!c||now!==target){
    if(prev&&original===target)restored++
    for(const s of c?[target,now]:[target])if(!known.has(s)){
     const issue=missing.get(s)??{state:s+' · 群系目录缺失',x,y,z,count:0}
     issue.count++;missing.set(s,issue)
    }
    changes.push([x>>2,y>>2,z>>2,id(patch,target),c?id(patch,now):-1])
   }
   if(target!==original||!!c&&now!==target)tracked.push([x,y,z,id(history,target),id(history,original),id(history,c?now:target),source])
  }
 }
 return {skipped,changes,groups,keep,deferred:claimed.size,visit,missing,get restored(){return restored},
  data:()=>changes.length?{biomePalette:[...patch.keys()],biomeChanges:changes}:{},
  record:()=>tracked.length?{biomes:{palette:[...history.keys()],changes:tracked}}:{}}
}
