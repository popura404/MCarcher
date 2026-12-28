import {SceneIndex} from './spatial'
import {bounds,type Item,type Road} from './model'

// Changing the height of one control point only affects its two adjacent
// segments. A horizontal move can also shift the dash or lamp phase of
// every segment afterwards, so keep the suffix in that case.
function localRoadEdit(a:Item,b:Item,dirty:Item[]){
 if(a.kind!=='road'||b.kind!=='road'||a.id!==b.id||a.hidden||b.hidden||a.points.length!==b.points.length)return false
 if(a.network||b.network)return false
 const fields=new Set([...Object.keys(a),...Object.keys(b)] as (keyof Road)[])
 for(const key of fields)if(key!=='points'&&key!=='name'&&a[key]!==b[key])return false
 const n=a.points.length
 let first=n,last=-1,shifted=false
 for(let i=0;i<n;i++){
  const p=a.points[i],q=b.points[i]
  if(p===q)continue
  if(p.x!==q.x||p.z!==q.z)shifted=true
  else if(p.y===q.y)continue
  if(i<first)first=i
  last=i
 }
 if(last<0)return true
 const start=Math.max(0,first-1),end=shifted&&(a.markings||a.lamps)?n:Math.min(n,last+2)
 dirty.push({...a,points:a.points.slice(start,end)},{...b,points:b.points.slice(start,end)})
 return true
}

/** Find tiles affected by an immutable edit. A second broad phase for road
 * segments and bulk changes avoids invalidating an entire diagonal's AABB.
 * Expand one block past a chunk edge to cover shared faces. */
export function changedTiles(prev:Item[],next:Item[]){
 let start=0,a=prev.length,b=next.length
 while(start<a&&start<b&&prev[start]===next[start])start++
 while(a>start&&b>start&&prev[a-1]===next[b-1]){a--;b--}
 const dirty:Item[]=[]
 for(let i=start;i<Math.max(a,b);i++){
  if(i<a&&i<b&&(prev[i]===next[i]||localRoadEdit(prev[i],next[i],dirty)))continue
  if(i<a&&!prev[i].hidden)dirty.push(prev[i])
  if(i<b&&!next[i].hidden)dirty.push(next[i])
 }
 if(dirty.length>24||dirty.some(o=>o.kind==='road')){
  const index=new SceneIndex(dirty)
  return (x:number,z:number)=>index.query({minX:x*16-1,minZ:z*16-1,maxX:x*16+16,maxZ:z*16+16}).length>0
 }
 const list=dirty.map(bounds)
 return (x:number,z:number)=>list.some(q=>q.minX<=x*16+16&&q.maxX>=x*16-1&&q.minZ<=z*16+16&&q.maxZ>=z*16-1)
}
