import {crc32,deflateSync} from 'node:zlib'
import type {World as WorldHandle,Coord} from '../world/index.cjs'
import {colorForBlock} from '../world/colors.cjs'
import {readAgentBlocks,readAgentSurface,roadBudget,type SamplingContext} from '../src/agent-sample'
import {SceneIndex} from '../src/spatial'
import {indexHistory,restorePreview,within,type HistoryIndex} from '../src/baseline'
import {groundBlock} from '../src/eyedropper'
import {design,key,touches,type Project,type Item,type Bounds} from '../src/model'

type Context={project:Project,world?:WorldHandle,signal:AbortSignal}
type Args=Record<string,unknown>

// Revisions share immutable object and patch arrays. Reuse the two indices
// across calls and let a discarded project release its own entries.
const scenes=new WeakMap<Item[],SceneIndex>()
const hiddenByObjects=new WeakMap<Item[],Set<string>>()
const history=new WeakMap<Project['patches'],HistoryIndex>()
// Session calls are serialized. Move the live index, never retain an entire
// spatial tree per undo entry or rebuild it just to edit one control point.
export function advanceIndex(from:Project,to:Project){
 if(from.objects===to.objects)return
 const index=scenes.get(from.objects)
 if(!index)return
 scenes.delete(from.objects)
 index.replace(to.objects)
 scenes.set(to.objects,index)
}
export function sceneIndex(project:Project):SceneIndex{
 let index=scenes.get(project.objects)
 if(!index){
  index=new SceneIndex(project.objects)
  scenes.set(project.objects,index)
 }
 return index
}
export function sampling({project,world,signal}:Context){
 const {objects,patches}=project
 function rows(cx:number,cz:number){
  if(!patches.length)return
  let table=history.get(patches)
  if(!table){table=indexHistory(patches);history.set(patches,table)}
  return table.get(key(cx,cz))
 }
 const ctx:SamplingContext&{rows:typeof rows}={
  project,world:world?.info,rows,
  get index(){return sceneIndex(project)},
  restore(c){
   // getChunk returns a caller-owned copy, isolated from the world's LRU.
   const batch=rows(c.cx,c.cz)
   if(!world||!batch)return
   let hidden=hiddenByObjects.get(objects)
   if(!hidden){
    hidden=new Set(objects.filter(o=>o.hidden).map(o=>o.id))
    hiddenByObjects.set(objects,hidden)
   }
   restorePreview(c,batch,hidden,project.zones,world.info.minY)
  },
  async readChunks(coords,detail){
   if(!world)return coords.map(()=>null)
   // A corrupt chunk must not mask its neighbours, leak paths or become air.
   return Promise.all(coords.map(async ([cx,cz])=>{
    signal.throwIfAborted()
    try{return await world.getChunk(cx,cz,detail)}
    catch{signal.throwIfAborted();return null}
   }))
  }
 }
 return ctx
}

function imageChunk(type:string,bytes:Buffer){
 const out=Buffer.alloc(bytes.length+12)
 out.writeUInt32BE(bytes.length,0)
 out.write(type,4,'ascii')
 bytes.copy(out,8)
 out.writeUInt32BE(crc32(out.subarray(4,-4)),out.length-4)
 return out
}

const UNKNOWN=0xcb49ab,EMPTY=0x1e2630
// RGB PNG, north at the top. One square represents exactly one game column.
// No system fonts, camera, window, textures or user paths enter the image.
function render(size:number,rgb:Uint32Array,unknown:Uint8Array,elevation:Int32Array){
 const scale=Math.max(3,Math.floor(384/size)),width=size*scale
 const head=Buffer.alloc(13)
 head.writeUInt32BE(width,0);head.writeUInt32BE(width,4)
 head[8]=8;head[9]=2
 const stride=width*3+1,raw=Buffer.alloc(stride*width)
 for(let i=0;i<rgb.length;i++){
  const x=i%size,z=Math.floor(i/size)
  const initial=z*scale*stride+1+x*scale*3
  const shade=(z>0&&elevation[i-size]>elevation[i]||x>0&&elevation[i-1]>elevation[i]) ? 0.84 : 1
  const c=rgb[i]||EMPTY
  for(let dz=0;dz<scale;dz++){
   let offset=initial+stride*dz
   for(let dx=0;dx<scale;dx++){
    if(unknown[i]&&(!rgb[i]||dz===dx)){
     raw.writeUIntBE(UNKNOWN,offset,3)
    }else if(!rgb[i]||shade===1){
     raw.writeUIntBE(c,offset,3)
    }else{
     raw[offset]=(c>>16)*shade
     raw[offset+1]=((c>>8)&255)*shade
     raw[offset+2]=(c&255)*shade
    }
    offset+=3
   }
  }
 }
 const png=Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),imageChunk('IHDR',head),
  imageChunk('IDAT',deflateSync(raw,{level:3})),imageChunk('IEND',Buffer.alloc(0))])
 return {width,height:width,pixelsPerBlock:scale,image:{mimeType:'image/png',data:png.toString('base64')}}
}

function int(v:unknown,lo:number,hi:number,name:string){
 if(typeof v!=='number'||!Number.isInteger(v)||v<lo||v>hi)throw Error(name+' 须为 '+lo+' 至 '+hi+' 的整数')
 return v
}

async function capture(ctx:ReturnType<typeof sampling>,signal:AbortSignal,a:Args){
 if(!a||Object.keys(a).some(k=>!['x','z','y','size','layer'].includes(k)))throw Error('仅接受 x、z、y、size、layer')
 const {world,project}=ctx
 const size=a.size===undefined?64:int(a.size,8,128,'size'),offset=size>>1
 const coord=(v:unknown,name:string)=>int(v,-29999983+offset,29999984+offset-size,name)-offset
 const minX=coord(a.x,'x'),minZ=coord(a.z,'z'),maxX=minX+size-1,maxZ=minZ+size-1
 const ceiling=a.y===undefined?undefined:int(a.y,-4096,4096,'y')
 const layer=a.layer===undefined?'combined':a.layer
 if(layer!=='world'&&layer!=='design'&&layer!=='combined')throw Error('layer 须为 world、design 或 combined')
 const clip:Bounds={minX,minZ,maxX,maxZ,minY:-4096,maxY:ceiling??4096}
 const rgb=new Uint32Array(size*size),unknown=new Uint8Array(size*size)
 const elevation=new Int32Array(size*size).fill(-65536)
 const index=(x:number,z:number)=>(z-minZ)*size+x-minX
 // Only materialize writes inside the image, including explicit air. Keep
 // individual Y entries because carving through a roof reveals lower blocks.
 const columns=Array<Map<number,number>|undefined>(size*size)
 const carved=new Set<string>()
 const colors=new Map<string,number>()
 function color(s:string){
  const existing=colors.get(s)
  if(existing!==undefined)return existing
  const rgb:number=colorForBlock(s)
  colors.set(s,rgb)
  return rgb
 }
 if(layer!=='world'){
  const objects=ctx.index.query(clip)
  if(objects.length>8192)throw Error('预览对象过多，请缩小 size')
  const zones=project.zones.filter(b=>touches(b,clip))
  roadBudget(4_000_000)(objects,clip)
  let writes=0,tests=0
  design(objects,(x,y,z,state)=>{
   if(++writes>1_500_000||(tests+=zones.length)>12_000_000)throw Error('预览过密，请缩小 size 或降低剖切高度 y')
   if(zones.some(b=>within(b,x,y,z)))return
   const value=color(state)
   if(!value)carved.add(key(x>>4,z>>4))
   const col=columns[index(x,z)]??=new Map()
   col.set(y,value)
  },clip)
  columns.forEach((col,i)=>{
   if(col)for(const [y,c] of col)if(c&&y>elevation[i]){rgb[i]=c;elevation[i]=y}
  })
 }
 if(layer!=='design'&&!world){
  if(project.world)unknown.fill(1)
  else for(let i=0;i<rgb.length;i++){
   let y=Math.min(clip.maxY,project.ground)
   while(y>=-64&&columns[i]?.get(y)===0)y--
   if(y>=-64&&y>elevation[i]){rgb[i]=color(groundBlock(project.ground,y));elevation[i]=y}
  }
 }
 if(layer!=='design'&&world){
  const top:Coord[]=[],detail:Coord[]=[]
  for(let cz=minZ>>4;cz<=maxZ>>4;cz++)for(let cx=minX>>4;cx<=maxX>>4;cx++){
   // Only request full blocks where carving or a horizontal cut could
   // expose a buried state. Distant, untouched chunks use surface data.
   const deep=ceiling!==undefined||layer==='combined'&&(carved.has(key(cx,cz))||!!ctx.rows(cx,cz))
   ;(deep?detail:top).push([cx,cz])
  }
  for(const batch of [top,detail]){
   const full=batch===detail,n=full?8:32
   for(let i=0;i<batch.length;i+=n){
    signal.throwIfAborted()
    const coords=batch.slice(i,i+n)
    const chunks=await ctx.readChunks(coords,full)
    signal.throwIfAborted()
    coords.forEach(([cx,cz],j)=>{
     const found=chunks[j]
     const c=found&&!('error' in found)&&!found.partial&&found.cx===cx&&found.cz===cz&&(!full||found.sections)?found:undefined
     if(c&&full&&layer==='combined')ctx.restore(c)
     const sections=c?.sections?.slice().sort((a,b)=>b.y-a.y)
     for(let z=Math.max(minZ,cz*16);z<=Math.min(maxZ,cz*16+15);z++)
      for(let x=Math.max(minX,cx*16);x<=Math.min(maxX,cx*16+15);x++){
       const k=index(x,z)
       if(!c||clip.maxY<world.minY){unknown[k]=1;continue}
       const cell=(z&15)*16+(x&15),y=c.heights[cell]
       if(y<=elevation[k]||y<world.minY)continue
       if(y<=clip.maxY&&!columns[k]?.has(y)){
        rgb[k]=c.colors[cell];elevation[k]=y;continue
       }
       // Examine only populated sections below the cut and above the
       // highest design block. Missing sections in a known chunk are air.
       const high=Math.min(y,clip.maxY),low=Math.max(world.minY,elevation[k]+1)
       scan:for(const section of sections??[]){
        const base=section.y*16
        if(base>high)continue
        if(base+15<low)break
        for(let at=Math.min(high,base+15);at>=Math.max(low,base);at--){
         if(columns[k]?.has(at))continue
         const id=section.blocks[(at&15)*256+cell]
         if(!id)continue
         const block=color(c.palette[id])
         if(!block)continue
         rgb[k]=block;elevation[k]=at;break scan
        }
       }
      }
    })
   }
  }
 }
 signal.throwIfAborted()
 const unobserved=unknown.reduce((sum,n)=>sum+n,0)
 return {layer,minX,minZ,maxX,maxZ,cutY:ceiling??null,unknownColumns:unobserved,
  legend:'俯视图，左上角为 minX、minZ，向右 +X，向下 +Z。颜色为近似材质，深色底表示没有可见方块。'+
   (unobserved?'紫红表示未知地表，紫红斜线表示未知地表上的设计。':''),
  ...render(size,rgb,unknown,elevation)}
}

export async function queryMap(ctx:Context,name:string,a:Args){
 ctx.signal.throwIfAborted()
 const source=sampling(ctx)
 switch(name){
  case 'read_blocks':return readAgentBlocks(source,a,ctx.signal)
  case 'read_surface':return readAgentSurface(source,a,ctx.signal)
  case 'capture_view':return capture(source,ctx.signal,a)
  default:throw Error('未知读图工具')
 }
}
