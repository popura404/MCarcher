declare const WASM_BYTES:string
type Kernel={memory:WebAssembly.Memory;src:()=>number;dst:()=>number;mesh:()=>number}
function loadKernel(){
 if(typeof WASM_BYTES==='undefined'||!WASM_BYTES)return
 try{
  const raw=Uint8Array.from(atob(WASM_BYTES),s=>s.charCodeAt(0))
  return new WebAssembly.Instance(new WebAssembly.Module(raw)).exports as unknown as Kernel
 }catch{return}
}
const kernel=loadKernel()
export const native=!!kernel
export const volume=kernel?new Uint32Array(kernel.memory.buffer,kernel.src(),5832):new Uint32Array(5832)
const dst=kernel?new Uint32Array(kernel.memory.buffer,kernel.dst(),4096*18):new Uint32Array(4096*18)
const strides=[1,324,18],mask=new Uint32Array(256)
export function jsKernel(src:Uint32Array,out:Uint32Array){
 let off=0
 for(let face=0;face<6;face++){
  const axis=face>>1,a=(axis+1)%3,b=(axis+2)%3,next=strides[axis]*(face%2?1:-1)
  for(let k=0;k<16;k++){
   const layer=343+k*strides[axis]
   let active=false
   for(let j=0;j<16;j++)for(let i=0,p=layer+j*strides[b];i<16;i++,p+=strides[a]){
    const c=src[p]&&!src[p+next]?src[p]:0
    mask[j*16+i]=c
    if(c)active=true
   }
   if(!active)continue
   for(let j=0;j<16;j++)for(let i=0;i<16;){
    const p=j*16+i,c=mask[p]
    if(!c){i++;continue}
    let w=1,h=1
    while(i+w<16&&mask[p+w]===c)w++
    rows:while(j+h<16){
     for(let x=0;x<w;x++)if(mask[p+x+16*h]!==c)break rows
     h++
    }
    for(let y=1;y<h;y++)mask.fill(0,p+16*y,p+16*y+w)
    out[off++]=((k+(face&1))<<(axis*8))|(i<<(a*8))|(j<<(b*8))|face<<24
    out[off++]=w|(h<<8);out[off++]=c;i+=w
   }
  }
 }
 return off
}
export function rects(){return dst.subarray(0,kernel?kernel.mesh():jsKernel(volume,dst))}
// 4 bytes XYZ + direction, 3 bytes of diffuse color, material marker.
// Y is sent as a signed 16-bit position to preserve negative world heights.
export function geometry(sections:{y:number,data:Uint32Array}[]){
 const count=sections.reduce((n,s)=>n+s.data.length/3,0)
 const positions=new Int16Array(count*12),colors=new Uint8Array(count*12),normals=new Int8Array(count*12)
 const indices=count>=16384?new Uint32Array(count*6):new Uint16Array(count*6)
 let t=0
 for(const {y,data} of sections)for(let i=0;i<data.length;i+=3){
  const p=data[i],face=p>>>24,axis=face>>1,a=(axis+1)%3,b=(axis+2)%3
  const size=data[i+1],c=data[i+2],w=size&255,h=size>>8
  for(let j=0;j<4;j++){
   const n=t*12+j*3
   positions[n]=p&255;positions[n+1]=y+((p>>8)&255);positions[n+2]=(p>>16)&255
   if(j===1||j===2)positions[n+a]+=w
   if(j===2||j===3)positions[n+b]+=h
   colors[n]=c>>16;colors[n+1]=c>>8;colors[n+2]=c
   normals[n+axis]=face&1?1:-1
  }
  const base=t*4,k=t*6,m=face&1?1:3
  indices[k]=base;indices[k+1]=base+m;indices[k+2]=base+2
  indices[k+3]=base;indices[k+4]=base+2;indices[k+5]=base+4-m;t++
 }
 return {positions,colors,normals,indices}
}
