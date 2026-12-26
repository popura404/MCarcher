import { canonicalState } from './states.ts'
import { readNBT, Writer, gzip } from './nbt.ts'
import { TEMPLATE_LIMIT } from './model.ts'
import { templateVolume, validateTemplate } from './prefabs.ts'
import type { Template, Point } from './model.ts'
import type { Compound, Value } from './nbt.ts'

const VOID='minecraft:structure_void'
const CURRENT_VERSION=3465 // Java 1.20.1
function bad(msg:string):never{throw new Error('投影数据错误：'+msg)}
function obj(v:Value|undefined,label:string):Compound{
  if(!v||typeof v!=='object'||Array.isArray(v)||ArrayBuffer.isView(v))bad(label+' 必须是 NBT 对象')
  return v
}
function list(v:Value|undefined,label:string):Value[]{
  if(!Array.isArray(v))bad(label+' 必须是列表')
  return v
}
function int(v:Value|undefined,label:string):number{
  if(typeof v!=='number'||!Number.isSafeInteger(v))bad(label+' 必须是整数')
  return v
}
function unsigned(v:Value|undefined,label:string):number{
  const num=int(v,label)
  return num<0&&num>=-32768?num+65536:num
}
function vec(v:Value|undefined,label:string):Point{
  if(Array.isArray(v)||v instanceof Int32Array){
    if(v.length!==3)bad(label+' 必须有三个坐标')
    return {x:int(v[0],label),y:int(v[1],label),z:int(v[2],label)}
  }
  const o=obj(v,label)
  return {x:int(o.x,label),y:int(o.y,label),z:int(o.z,label)}
}
function state(v:Value):string{
  const b=obj(v,'方块状态')
  if(typeof b.Name!=='string')bad('缺少方块名称')
  const props=b.Properties?Object.entries(obj(b.Properties,'方块属性')):[]
  if(props.some(([k,v])=>typeof v!=='string'||!/^[a-z0-9_]+$/.test(k)||!/^[a-z0-9_:/+.-]+$/.test(v)))
    bad('方块属性包含无效字符')
  return canonicalState(b.Name+(props.length?'['+props.map(([k,v])=>k+'='+v).join(',')+']':''))
}
function count(v:Value|undefined):number {
  if(v===undefined)return 0
  if(Array.isArray(v))return v.length
  if(ArrayBuffer.isView(v))return v.byteLength>0?1:0
  return 1
}

/** One bounded scratch grid per asset. A zero entry means NO WRITE, not air. */
class Sink {
  private t:Template
  private ids=new Map<string,number>()
  private occupied=0
  private conflicts=0
  private be=0
  private entities=0
  private ticks=0
  private biomes=false
  readonly cells:Uint32Array
  constructor(w:number,h:number,d:number,name:string,root:Compound,offset?:Point) {
    this.cells=new Uint32Array(templateVolume(w,h,d))
    this.t={name:name.slice(0,160),width:w,height:h,depth:d,palette:[],blocks:[],warnings:[]}
    if(offset)this.t.offset=offset
    const ver=root.DataVersion??root.MinecraftDataVersion
    if(ver!==undefined){
      const n=int(ver,'Minecraft 数据版本')
      this.t.dataVersion=n
      if(n!==CURRENT_VERSION)this.warn('原始数据版本为 '+n+'，尚未跨版本转换，请核对方块与模组')
    }else this.warn('缺少 Minecraft 数据版本，需在目标整合包内复核')
  }
  warn(message:string){if(!this.t.warnings.includes(message))this.t.warnings.push(message)}
  omitted(c:Compound,hasNbt=false){
    this.be+=count(c.BlockEntities)+count(c.TileEntities)+(hasNbt?1:0)
    this.entities+=count(c.Entities)+count(c.entities)
    this.ticks+=count(c.PendingBlockTicks)+count(c.PendingFluidTicks)
    if(c.Biomes||c.BiomeData)this.biomes=true
  }
  palette(s:string):number{
    if(s===VOID)return 0
    let id=this.ids.get(s)
    if(id!==undefined)return id
    if(this.ids.size>=65536)bad('调色板超过 65536 种状态')
    id=this.t.palette.push(s);this.ids.set(s,id);return id
  }
  put(index:number,id:number){
    if(!Number.isInteger(id)||id<0||id>this.ids.size)bad('方块调色板索引越界')
    if(id===0)return
    const old=this.cells[index]
    if(old===undefined)bad('方块位置越界')
    if(!old)this.occupied++
    else if(old!==id)this.conflicts++
    this.cells[index]=id
  }
  done():Template{
    if(!this.occupied)bad('没有可放置的方块')
    if(this.conflicts)this.warn(this.conflicts+' 处重叠的方块不同，使用后读取的状态')
    if(this.be)this.warn('未导入 '+this.be+' 个方块实体的附加数据，仅保留方块状态')
    if(this.entities)this.warn('未导入 '+this.entities+' 个实体')
    if(this.ticks)this.warn('未导入 '+this.ticks+' 项计划更新')
    if(this.biomes)this.warn('生物群系数据未导入')
    const packed=new Array<number>(this.occupied*2)
    let k=0
    for(let i=0;i<this.cells.length;i++)if(this.cells[i]){
      packed[k++]=i;packed[k++]=this.cells[i]-1
    }
    this.t.blocks=packed
    return this.t
  }
}

function sponge(root:Compound,name:string):Template{
  const version=int(root.Version,'Schematic 版本')
  if(version!==2&&version!==3)bad('当前仅支持 Sponge Schematic v2 / v3')
  const c=version===3?obj(root.Blocks,'Blocks'):root
  const offset=root.Offset===undefined?undefined:vec(root.Offset,'Offset')
  const metadata=root.Metadata?obj(root.Metadata,'Metadata'):undefined
  const title=typeof metadata?.Name==='string'&&metadata.Name?metadata.Name:name
  const sink=new Sink(unsigned(root.Width,'Width'),unsigned(root.Height,'Height'),unsigned(root.Length,'Length'),title,root,offset)
  sink.omitted(root)
  if(c!==root)sink.omitted(c)
  const lookup=new Map<number,number>()
  for(const [s,v] of Object.entries(obj(c.Palette,'Palette'))){
    const id=int(v,'Palette ID')
    if(lookup.has(id)||id<0||lookup.size>=65536)bad('无效或重复的调色板 ID')
    lookup.set(id,sink.palette(canonicalState(s)))
  }
  const raw=version===3?c.Data:c.BlockData
  if(!(raw instanceof Uint8Array))bad('方块数据必须是字节数组')
  let pos=0
  for(let i=0;i<sink.cells.length;i++){
    let val=0,shift=0
    for(;;){
      if(pos>=raw.length||shift>28)bad('BlockData 长度或变长整数错误')
      const b=raw[pos++]
      val+=(b&127)*2**shift
      if(!(b&128))break
      shift+=7
    }
    const id=lookup.get(val)
    if(id===undefined)bad('调色板中没有编号 '+val)
    sink.put(i,id)
  }
  if(pos!==raw.length)bad('BlockData 比声明的体积更大')
  return sink.done()
}

function vanilla(root:Compound,name:string):Template{
  const {x:w,y:h,z:d}=vec(root.size,'size')
  const sink=new Sink(w,h,d,name,root)
  sink.omitted(root)
  const variants=root.palettes?list(root.palettes,'palettes'):undefined
  if(variants&&variants.length>1)sink.warn('包含多套调色板，只读取第一套')
  const palette=list(root.palette??variants?.[0],'palette').map(v=>sink.palette(state(v)))
  for(const v of list(root.blocks,'blocks')){
    const b=obj(v,'block'),p=vec(b.pos,'pos')
    if(b.nbt)sink.omitted(b,true)
    if(p.x<0||p.y<0||p.z<0||p.x>=w||p.y>=h||p.z>=d)bad('方块坐标超出结构尺寸')
    sink.put((p.y*d+p.z)*w+p.x,palette[int(b.state,'state')])
  }
  return sink.done()
}

function lite(root:Compound,name:string):Template{
  const version=int(root.Version,'Litematica 版本')
  if(version<4||version>7)bad('当前仅识别 Litematica v4 至 v7 的方块数据')
  const regions=Object.values(obj(root.Regions,'Regions'))
  if(!regions.length||regions.length>8192)bad('无区域或区域数过多')
  let minX=Infinity,minY=Infinity,minZ=Infinity,maxX=-Infinity,maxY=-Infinity,maxZ=-Infinity,total=0
  const specs=regions.map(r=>{
    const data=obj(r,'区域')
    const p=vec(data.Position,'Position'),size=vec(data.Size,'Size')
    const w=Math.abs(size.x),h=Math.abs(size.y),d=Math.abs(size.z)
    const volume=templateVolume(w,h,d)
    total+=volume
    if(total>TEMPLATE_LIMIT*2)bad('区域总体积超过解码预算')
    const x=p.x+Math.min(0,size.x+1),y=p.y+Math.min(0,size.y+1),z=p.z+Math.min(0,size.z+1)
    minX=Math.min(minX,x);minY=Math.min(minY,y);minZ=Math.min(minZ,z)
    maxX=Math.max(maxX,x+w);maxY=Math.max(maxY,y+h);maxZ=Math.max(maxZ,z+d)
    return {data,x,y,z,w,h,d,volume}
  })
  const width=maxX-minX,height=maxY-minY,depth=maxZ-minZ
  const metadata=root.Metadata?obj(root.Metadata,'Metadata'):undefined
  const title=typeof metadata?.Name==='string'&&metadata.Name?metadata.Name:name
  const sink=new Sink(width,height,depth,title,root,{x:minX,y:minY,z:minZ})
  for(const {data,x,y,z,w,h,d,volume} of specs){
    sink.omitted(data)
    const palette=list(data.BlockStatePalette,'BlockStatePalette')
    if(!palette.length||palette.length>65536)bad('区域调色板大小异常')
    const ids=palette.map(v=>sink.palette(state(v)))
    const bits=Math.max(2,Math.ceil(Math.log2(palette.length)))
    const longs=data.BlockStates
    if(!(longs instanceof BigUint64Array)||longs.length!==Math.ceil(bits*volume/64))
      bad('区域 BlockStates 长度不匹配')
    // Litematica uses contiguous packed state IDs that can straddle long boundaries.
    const words=new Uint32Array(longs.length*2+1)
    for(let i=0;i<longs.length;i++){
      words[2*i]=Number(longs[i]&0xffffffffn)
      words[2*i+1]=Number(longs[i]>>32n)
    }
    const mask=2**bits-1
    let cursor=0
    for(let by=0;by<h;by++)for(let bz=0;bz<d;bz++){
      const row=((y-minY+by)*depth+z-minZ+bz)*width+x-minX
      for(let bx=0;bx<w;bx++){
        const index=cursor>>>5,bit=cursor&31
        let id=words[index]>>>bit
        if(bit+bits>32)id|=words[index+1]<<(32-bit)
        sink.put(row+bx,ids[id&mask])
        cursor+=bits
      }
    }
  }
  if(specs.length>1)sink.warn('已合并 '+specs.length+' 个子区域，未覆盖的间隙保持不变')
  return sink.done()
}

export async function importTemplate(data:Uint8Array|ArrayBuffer,filename='建筑投影'):Promise<Template>{
  const root=await readNBT(data)
  const name=filename.split(/[\\/]/).pop()!.replace(/\.(nbt|schem|litematic|schematic)$/i,'')||'建筑投影'
  if(root.Schematic!==undefined)return sponge(obj(root.Schematic,'Schematic'),name)
  if(root.Regions!==undefined)return lite(root,name)
  if(root.Palette!==undefined||root.BlockData!==undefined||root.Width!==undefined&&root.Version!==undefined)return sponge(root,name)
  if(root.blocks!==undefined&&root.size!==undefined)return vanilla(root,name)
  bad('无法识别格式，支持 Sponge .schem、原版结构 .nbt 和 .litematic')
}

/** Write compressed Sponge v2 with sparse holes preserved as structure_void. */
export async function exportSchem(t:Template):Promise<Uint8Array>{
  validateTemplate(t)
  if(!t.blocks.length)bad('不能导出没有方块的投影')
  const w=new Writer(),size=t.width*t.depth*t.height
  const ids=new Map<string,number>()
  const add=(s:string):number=>{
    const old=ids.get(s)
    if(old!==undefined)return old
    if(ids.size>=65536)bad('导出调色板超过 65536 种方块状态')
    const id=ids.size
    ids.set(s,id);return id
  }
  const palette=t.palette.map(s=>add(canonicalState(s)))
  const empty=t.blocks.length/2<size?add(VOID):0
  w.tag(10,'Schematic')
  w.tag(3,'Version');w.int(2)
  w.tag(3,'DataVersion');w.int(t.dataVersion??CURRENT_VERSION)
  w.tag(10,'Metadata');w.tag(8,'Name');w.str(t.name);w.end()
  w.tag(2,'Width');w.short(t.width)
  w.tag(2,'Height');w.short(t.height)
  w.tag(2,'Length');w.short(t.depth)
  w.tag(11,'Offset');w.int(3)
  w.int(t.offset?.x??0);w.int(t.offset?.y??0);w.int(t.offset?.z??0)
  w.tag(3,'PaletteMax');w.int(ids.size)
  w.tag(10,'Palette')
  for(const [name,index] of ids){w.tag(3,name);w.int(index)}
  w.end()
  const bytes=new Uint8Array(size*3)
  let k=0,pair=0
  for(let i=0;i<size;i++){
    let id=empty
    if(t.blocks[pair]===i){id=palette[t.blocks[pair+1]];pair+=2}
    while(id>=128){bytes[k++]=128|(id&127);id>>>=7}
    bytes[k++]=id
  }
  w.tag(7,'BlockData');w.int(k);w.raw(bytes.subarray(0,k))
  for(const label of ['BlockEntities','Entities']){
    w.tag(9,label);w.u8(10);w.int(0)
  }
  w.end()
  return gzip(w.bytes())
}
