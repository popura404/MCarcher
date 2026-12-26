import {key,type Chunk} from './model'
type Page={rgba:Uint8ClampedArray;seen:Uint8Array;dirty:boolean;canvas?:HTMLCanvasElement}

/** A 2 × 2 colour thumbnail per visited chunk keeps broad terrain features
 * visible after its mesh is gone. The atlas never reads a chunk itself.
 * Only the original surface is stored so it can outlive design edits. */
export class SurfaceAtlas{
 readonly pages=new Map<string,Page>()
 constructor(private capacity=256){}
 clear(){this.pages.clear()}
 remember(c:Pick<Chunk,'cx'|'cz'|'colors'|'partial'>){
  if(c.partial)return
  const id=key(c.cx>>5,c.cz>>5),index=(c.cz&31)*32+(c.cx&31)
  let page=this.pages.get(id)
  if(page){
   this.pages.delete(id);this.pages.set(id,page)
   if(page.seen[index])return
  }else{
   if(this.pages.size>=this.capacity)this.pages.delete(this.pages.keys().next().value!)
   page={rgba:new Uint8ClampedArray(64*64*4),seen:new Uint8Array(1024),dirty:true}
   this.pages.set(id,page)
  }
  page.seen[index]=1;page.dirty=true
  for(let j=0;j<2;j++)for(let i=0;i<2;i++){
   let r=0,g=0,b=0,n=0
   for(let dz=0;dz<8;dz++)for(let dx=0;dx<8;dx++){
    const v=c.colors[(j*8+dz)*16+i*8+dx]
    if(!v)continue
    r+=v>>16&255;g+=v>>8&255;b+=v&255;n++
   }
   if(!n)continue
   const at=(((c.cz&31)*2+j)*64+(c.cx&31)*2+i)*4
   page.rgba[at]=r/n;page.rgba[at+1]=g/n;page.rgba[at+2]=b/n;page.rgba[at+3]=255
  }
 }
 canvas(rx:number,rz:number){
  const page=this.pages.get(key(rx,rz))
  if(!page)return
  if(!page.canvas){
   page.canvas=document.createElement('canvas')
   page.canvas.width=64;page.canvas.height=64
  }
  if(page.dirty){
   const ctx=page.canvas.getContext('2d')!
   const data=ctx.createImageData(64,64)
   data.data.set(page.rgba);ctx.putImageData(data,0,0)
   page.dirty=false
  }
  return page.canvas
 }
}
