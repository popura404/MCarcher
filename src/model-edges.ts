// Keep glass seams independent of chunk load order and do not mutate a tile's
// original masks. A neighbour may disappear on a cut, undo or camera move.
export type EdgeLayer={points:Int16Array;masks:Uint8Array;join?:string}
export type EdgeIndex=Map<number,string>
export type Edges=(EdgeIndex|undefined)[]
const cell=(x:number,y:number,z:number)=>y*256+z*16+x
// Glass only joins its own colour. For a fluid step the taller cell must
// keep its side, including when the step straddles a chunk boundary.
export function hidesSide(own:string,other?:string){
 if(!other)return false
 if(own===other)return true
 // Water and lava keys end in a single height digit (ninths of a block).
 const fluid=own.startsWith('water:')?'water:':own.startsWith('lava:')?'lava:':undefined
 return !!fluid&&other.startsWith(fluid)&&other>own
}
export function indexEdges(layers:EdgeLayer[]){
 let edge:EdgeIndex|undefined
 for(const {points:p,join} of layers){
  if(!join)continue
  for(let i=0;i<p.length;i+=3){
   const x=p[i],z=p[i+2]
   if(x!==0&&x!==15&&z!==0&&z!==15)continue
   edge??=new Map()
   edge.set(cell(x,p[i+1],z),join)
  }
 }
 return edge
}
export function seamMasks({points:p,masks,join}:EdgeLayer,edges?:Edges){
 if(!join||!edges)return masks
 let out:Uint8Array|undefined
 for(let i=0;i<p.length;i+=3){
  const x=p[i],y=p[i+1],z=p[i+2]
  let hide=0
  if(x===0&&hidesSide(join,edges[0]?.get(cell(15,y,z))))hide|=1
  if(x===15&&hidesSide(join,edges[1]?.get(cell(0,y,z))))hide|=2
  if(z===0&&hidesSide(join,edges[2]?.get(cell(x,y,15))))hide|=16
  if(z===15&&hidesSide(join,edges[3]?.get(cell(x,y,0))))hide|=32
  if(hide){out??=masks.slice();out[i/3]&=~hide}
 }
 return out??masks
}
