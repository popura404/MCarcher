import {makePrefab,type DetailBox,type Point} from '../engine/model.ts'
import {isAir} from '../engine/states.ts'

export const MAX_CELLS=1_000_000
export type Budget={cells:number;volume:number;writes:number}

// Both custom structures and built-in recipes pass validated, canonical
// boxes. Sum the writes and uncompressed space before allocating the grid.
export function compileBoxes(id:string,at:Point,name:string,input:DetailBox[],budget:Budget){
  const palette:string[]=[],indices=new Map<string,number>()
  let x0=Infinity,y0=Infinity,z0=Infinity,x1=-Infinity,y1=-Infinity,z1=-Infinity
  const boxes=input.map(([a,b,c,d,e,f,s])=>{
    if((budget.writes+=(d-a+1)*(e-b+1)*(f-c+1))>MAX_CELLS)throw Error('长方体累计体积过大')
    x0=Math.min(x0,a);y0=Math.min(y0,b);z0=Math.min(z0,c)
    x1=Math.max(x1,d);y1=Math.max(y1,e);z1=Math.max(z1,f)
    if(!indices.has(s)){palette.push(s);indices.set(s,palette.length)}
    return {a,b,c,d,e,f,n:indices.get(s)!}
  })
  const width=x1-x0+1,height=y1-y0+1,depth=z1-z0+1,volume=width*height*depth
  if((budget.volume+=volume)>MAX_CELLS)throw Error('结构包围盒过大，请拆分设计')
  // A zero entry means untouched. Explicit air is a distinct palette entry.
  const cells=new Uint16Array(volume)
  for(const {a,b,c,d,e,f,n} of boxes)
    for(let y=b;y<=e;y++)for(let z=c;z<=f;z++){
      const row=((y-y0)*depth+z-z0)*width-x0
      cells.fill(n,row+a,row+d+1)
    }
  // The result is already in ascending linear-index order. Count first to
  // avoid repeatedly reallocating a large JS array on the renderer thread.
  let occupied=0
  for(let i=0;i<cells.length;i++)if(cells[i])occupied++
  const blocks=new Array<number>(occupied*2),air=palette.map(isAir)
  let includeAir=false,next=0
  for(let i=0;i<cells.length;i++)if(cells[i]){
    blocks[next++]=i
    blocks[next++]=cells[i]-1
    includeAir ||= air[cells[i]-1]
  }
  const t={name,width,height,depth,blocks,palette,warnings:[]}
  return makePrefab(id,at.x+x0,at.y+y0,at.z+z0,t,{includeAir})
}
