import {key} from './model'
type Region=[number,number]
type Row={z:number,regions:Region[]}
type Frame={x:number,z:number,zoom:number}
function lower<T>(a:T[],get:(v:T)=>number,value:number){
 let start=0,end=a.length
 while(start<end){const mid=(end+start)>>>1;if(get(a[mid])<value)start=mid+1;else end=mid}
 return start
}
/** Sparse rows and sorted region columns. Scrolling the map does not revisit remote regions. */
export class RegionIndex {
 private rows:Row[]=[]
 private previous=''
 private visible:Region[]=[]
 private known=new Set<string>()
 private ordered?:{source:Region[],cx:number,cz:number,top:Region[],keys:Set<string>}
 constructor(regions:Region[]=[]){
  const lines=new Map<number,Region[]>()
  for(const r of regions){
   const [x,z]=r
   this.known.add(key(x,z))
   if(!lines.has(z))lines.set(z,[])
   lines.get(z)!.push(r)
  }
  this.rows=[...lines].map(([z,regions])=>({z,regions:regions.sort((a,b)=>a[0]-b[0])})).sort((a,b)=>a.z-b.z)
 }
 has(id:string){return this.known.has(id)}
 query({x,z,zoom}:Frame,width:number,height:number){
  const dx=width/(zoom*2),dz=height/(zoom*2)
  const x0=Math.floor((x-dx)/512),x1=Math.floor((x+dx)/512),z0=Math.floor((z-dz)/512),z1=Math.floor((z+dz)/512)
  const stamp=[x0,x1,z0,z1].join()
  if(stamp===this.previous)return this.visible
  this.previous=stamp
  const hits:Region[]=[]
  const lines=this.rows
  for(let i=lower(lines,r=>r.z,z0);i<lines.length&&lines[i].z<=z1;i++){
   const row=lines[i].regions
   for(let j=lower(row,r=>r[0],x0);j<row.length&&row[j][0]<=x1;j++)hits.push(row[j])
  }
  return this.visible=hits
 }
 // Ultra-wide and HiDPI displays can expose more regions than the mask
 // cache can fit. Choose a stable central working set and evict outside it.
 nextMasks(view:Frame,width:number,height:number,cache:Map<string,unknown>){
  const source=this.query(view,width,height)
  const cx=Math.floor(view.x/512),cz=Math.floor(view.z/512),limit=1024
  let q=this.ordered
  if(!q||q.source!==source||cx!==q.cx||cz!==q.cz){
   const dist=([x,z]:Region)=>(cx-x)**2+(cz-z)**2
   const top=source.slice().sort((a,b)=>dist(a)-dist(b)).slice(0,limit)
   this.ordered=q={source,cx,cz,top,keys:new Set(top.map(([x,z])=>key(x,z)))}
  }
  const coords:Region[]=[]
  for(const pair of q.top){
   if(cache.has(key(...pair)))continue
   coords.push(pair)
   if(coords.length===16)break
  }
  if(cache.size+coords.length>limit)for(const id of cache.keys()){
   if(!q.keys.has(id))cache.delete(id)
   if(cache.size+coords.length<=limit)break
  }
  return coords
 }
}
