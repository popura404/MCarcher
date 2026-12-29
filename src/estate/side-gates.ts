import {buildingRegions,type Building} from '../../engine/index.ts'
import type {Strip} from './grid'
import {estateAxes} from './perimeter'
import type {EstateSpec} from './types'

// The primary gate defines the grid. Each other face has its own gate
// coordinate system, so a clear path cannot be inferred from its offset.
export function sidePaths(e:EstateSpec,homes:Building[],core:Strip[],exit:Strip[],stops:number[]){
 const first=e.gates[0].side
 if(e.gates.every(g=>g.side===first))return 0
 const {outward,span:w,reach:d,thickness:t}=estateAxes(e)
 const half=(e.walk?.mainWidth??3)>>1,margin=t+half,b=e.boundary
 const local=({x,z}:{x:number,z:number})=>[first==='north'||first==='south'?x-b.minX:z-b.minZ,outward(x,z)]
 const cell=new Uint8Array(w*d),blocked=new Uint8Array(w*d)
 for(const [u,v,U,V] of [...core,...exit])for(let j=v;j<=Math.min(V,d-1);j++)cell.fill(1,j*w+u,j*w+U+1)
 // Dilate every actual building and entrance footprint by half a walk.
 // A centreline through the remainder guarantees clear turns.
 for(const h of homes)for(const box of buildingRegions(h)){
  const [a,c]=local({x:box.minX,z:box.minZ}),[f,g]=local({x:box.maxX,z:box.maxZ})
  const lo=Math.max(0,Math.min(a,f)-half),hi=Math.min(w-1,Math.max(a,f)+half)
  for(let v=Math.max(0,Math.min(c,g)-half);v<=Math.min(d-1,Math.max(c,g)+half);v++)
   blocked.fill(1,v*w+lo,v*w+hi+1)
 }
 for(const [i,gate] of e.gates.entries()){
  if(gate.side===first)continue
  const {at,reach}=estateAxes(e,gate),u=gate.offset
  const [x,z]=local(at(u,reach-margin-1))
  if(x<margin||x>=w-margin||z<margin||z>=d-margin||blocked[z*w+x])return -1
  const queue=[z*w+x],parent=new Int32Array(w*d)
  parent[queue[0]]=-1
  let end=-1
  for(let j=0;j<queue.length;j++){
   const k=queue[j]
   if(cell[k]){end=k;break}
   for(const next of [k-w,k-1,k+1,k+w]){
    if(next<w*margin||next>=w*(d-margin)||next%w<margin||next%w>=w-margin||blocked[next]||parent[next])continue
    parent[next]=k
    queue.push(next)
   }
  }
  if(end<0)return -1
  for(let k=end;k>=0;k=parent[k])for(let v=-half;v<=half;v++)for(let u=-half;u<=half;u++){
   const n=k+v*w+u
   if(!cell[n])cell[n]=2
  }
  // Continue across the full wall thickness to the last non-public cell.
  const [a,c]=local(at(u-half,reach-t)),[f,g]=local(at(u+half,stops[i]-1))
  exit.push([Math.min(a,f),Math.min(c,g),Math.max(a,f),Math.max(c,g)])
 }
 // Emit each newly paved column exactly once, including shared turns.
 let count=0
 for(let v=t;v<d-t;v++)for(let u=t;u<w-t;u++){
  if(cell[v*w+u]!==2)continue
  const start=u
  while(u+1<w-t&&cell[v*w+u+1]===2)u++
  count+=u-start+1
  exit.push([start,v,u,v])
 }
 return count
}
