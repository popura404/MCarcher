/** Bounded, big-endian Java NBT reader. Supports GZIP, zlib and raw input. */
export interface Compound { [name:string]:Value|undefined }
export type Value=number|string|bigint|Compound|Uint8Array|Int32Array|BigUint64Array|Value[]
const MAX_BYTES=64*1024*1024
const MAX_TAGS=2_500_000
const MAX_DEPTH=64
const decoder=new TextDecoder()
const encoder=new TextEncoder()
const fail=(s:string)=>new Error('投影 NBT 无效：'+s)

async function stream(input:Uint8Array,codec:CompressionStream|DecompressionStream):Promise<Uint8Array>{
  if(input.byteLength>MAX_BYTES)throw fail('输入超过 64 MiB')
  const reader=new Blob([new Uint8Array(input)]).stream().pipeThrough(codec).getReader()
  let total=0
  const chunks:Uint8Array[]=[]
  try {
    while(true){
      const {value,done}=await reader.read()
      if(done)break
      if(!value)continue
      total+=value.byteLength
      if(total>MAX_BYTES){await reader.cancel();throw fail('解压数据超过 64 MiB')}
      chunks.push(value)
    }
  }catch(e){
    if(e instanceof Error&&e.message.includes('MiB'))throw e
    throw fail('压缩数据损坏或无法解压')
  }finally{reader.releaseLock()}
  const bytes=new Uint8Array(total)
  let offset=0
  for(const block of chunks){bytes.set(block,offset);offset+=block.length}
  return bytes
}
export function gzip(data:Uint8Array):Promise<Uint8Array>{
  return stream(data,new CompressionStream('gzip'))
}
export async function readNBT(input:Uint8Array|ArrayBuffer):Promise<Compound>{
  let raw=input instanceof Uint8Array?input:new Uint8Array(input)
  if(raw.byteLength>MAX_BYTES)throw fail('输入超过 64 MiB')
  if(raw[0]===0x1f&&raw[1]===0x8b)raw=await stream(raw,new DecompressionStream('gzip'))
  else if(raw[0]===0x78)raw=await stream(raw,new DecompressionStream('deflate'))
  return parseNBT(raw)
}

// NBT strings can use Java's modified UTF-8 (CESU-8 surrogate pairs and encoded NUL).
function decode(bytes:Uint8Array):string {
  const plain=decoder.decode(bytes)
  if(!plain.includes('\ufffd'))return plain
  let result='',start=0
  for(let i=0;i<bytes.length;i++){
    const b=bytes[i]
    if(b===0xc0&&bytes[i+1]===0x80){
      result+=decoder.decode(bytes.subarray(start,i))+'\0'
      i++;start=i+1
    } else if(b===0xed&&bytes[i+1]>=0xa0&&bytes[i+1]<=0xbf&&(bytes[i+2]&0xc0)===0x80){
      result+=decoder.decode(bytes.subarray(start,i))+String.fromCharCode(0xd000|((bytes[i+1]&63)<<6)|(bytes[i+2]&63))
      i+=2;start=i+1
    }
  }
  return result+decoder.decode(bytes.subarray(start))
}
export function parseNBT(data:Uint8Array):Compound {
  if(data.length>MAX_BYTES)throw fail('输入超过 64 MiB')
  const view=new DataView(data.buffer,data.byteOffset,data.byteLength)
  let pos=0,budget=MAX_TAGS
  function span(n:number){
    if(n<0||pos+n>view.byteLength)throw fail('长度异常或文件不完整')
    pos+=n;return pos-n
  }
  const u8=()=>view.getUint8(span(1))
  const i32=()=>view.getInt32(span(4))
  function str(){
    const n=view.getUint16(span(2)),off=span(n)
    return decode(data.subarray(off,off+n))
  }
  function nbt(type:number,depth:number):Value{
    if(--budget<0||depth>MAX_DEPTH)throw fail('标签数过多或嵌套超过 64 层')
    switch(type){
      case 1:return view.getInt8(span(1))
      case 2:return view.getInt16(span(2))
      case 3:return i32()
      case 4:return view.getBigInt64(span(8))
      case 5:return view.getFloat32(span(4))
      case 6:return view.getFloat64(span(8))
      case 7:{
        const n=i32(),off=span(n)
        return data.subarray(off,off+n)
      }
      case 8:return str()
      case 9:{
        const t=u8(),n=i32()
        if(n<0||n>budget||n>view.byteLength-pos||(!t&&n)||t>12)throw fail('列表长度或类型错误')
        const list:Value[]=[]
        for(let i=0;i<n;i++)list.push(nbt(t,depth+1))
        return list
      }
      case 10:{
        const row:Compound=Object.create(null)
        for(let t=u8();t!==0;t=u8()){
          const k=str()
          if(Object.hasOwn(row,k))throw fail('同一对象有重复键名')
          row[k]=nbt(t,depth+1)
        }
        return row
      }
      case 11:{
        const n=i32(),off=span(n*4),ints=new Int32Array(n)
        for(let i=0;i<n;i++)ints[i]=view.getInt32(off+4*i)
        return ints
      }
      case 12:{
        const n=i32(),off=span(n*8),longs=new BigUint64Array(n)
        for(let i=0;i<n;i++)longs[i]=view.getBigUint64(off+8*i)
        return longs
      }
      default:throw fail('遇到未知标签类型 '+type)
    }
  }
  if(u8()!==10)throw fail('根标签必须是 Compound')
  str()
  const root=nbt(10,0) as Compound
  if(pos!==data.byteLength)throw fail('根标签之后仍有数据')
  return root
}

export class Writer {
  private buf=new Uint8Array(8192)
  private view=new DataView(this.buf.buffer)
  private pos=0
  private reserve(n:number){
    const end=this.pos+n
    if(end>MAX_BYTES)throw fail('写入数据超过 64 MiB')
    if(end>this.buf.byteLength){
      const b=new Uint8Array(Math.min(MAX_BYTES,Math.max(end,this.buf.length*2)))
      b.set(this.buf);this.buf=b;this.view=new DataView(this.buf.buffer)
    }
    this.pos=end
    return end-n
  }
  u8(n:number){const p=this.reserve(1);this.view.setUint8(p,n)}
  short(n:number){const p=this.reserve(2);this.view.setInt16(p,n)}
  int(n:number){const p=this.reserve(4);this.view.setInt32(p,n)}
  long(n:bigint){const p=this.reserve(8);this.view.setBigUint64(p,n)}
  raw(bytes:Uint8Array){const p=this.reserve(bytes.length);this.buf.set(bytes,p)}
  str(s:string){
    if(s.length>65535)throw fail('字符串过长')
    if(!/[\0\ud800-\udfff]/.test(s)){
      const bytes=encoder.encode(s)
      if(bytes.length>65535)throw fail('字符串过长')
      this.short(bytes.length);this.raw(bytes);return
    }
    const start=this.reserve(2)
    for(let i=0;i<s.length;i++){
      const c=s.charCodeAt(i)
      if(c>0&&c<128)this.u8(c)
      else if(c<2048){this.u8(192|(c>>6));this.u8(128|(c&63))}
      else {this.u8(224|(c>>12));this.u8(128|((c>>6)&63));this.u8(128|(c&63))}
    }
    const n=this.pos-start-2
    if(n>65535)throw fail('字符串过长')
    this.view.setUint16(start,n)
  }
  tag(t:number,k:string){this.u8(t);this.str(k)}
  end(){this.u8(0)}
  bytes(){return this.buf.slice(0,this.pos)}
}
