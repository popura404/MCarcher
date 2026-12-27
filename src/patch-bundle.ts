import {compile,type Query} from './compile-worker'
import {isPatchLimit} from './patch-size'
import {bounds,design,key,type Bounds,type Chunk,type HistoryPatch,type Item} from './model'
import {within} from './baseline'
import {containsCell,emitBiomes,overlapsCell} from './terrain/store'
import {materialResolver} from './terrain/properties'
import {isAir} from '../engine/states.ts'
import type {Emit} from '../engine/model.ts'

const ROWS=500000,STATES=65536,BYTES=64*1024*1024
type Read=(coords:number[][])=>Promise<(Chunk|null)[]>
type Part={name:string,text:string,count:number,biomeCount:number,chunks:number}
type Bundle={parts:Part[],history:HistoryPatch[],count:number,biomeCount:number,instructions:string}
type Rows={palette:string[],changes:number[][]}
type Tile={
 cx:number,cz:number,writes:number,count:number,move?:Bounds,
 blocks?:Rows,biomes?:Rows,reason?:string,parent?:Tile,size:number,part?:number
}
type Group={tiles:Tile[],count:number}
const order=(a:Tile,b:Tile)=>a.cx-b.cx||a.cz-b.cz
const label=(t:Tile)=>'区块 ('+t.cx+', '+t.cz+')'
const limitError=(t:Tile,why:string)=>Error(label(t)+' 所在的'+(t.reason??'不可拆施工组')+
 '超过'+why+'，无法安全分包。请单独调整该组设计后再预检，保留完整结构、附着、承重和水体边界。')

function move(o:Item){
 return o.kind==='prefab'&&o.manual&&(
  o.selectionMove===true||o.selectionMove===undefined&&o.includeAir&&o.template.palette.some(isAir)&&!o.template.palette.every(isAir))
}

function union(a:Bounds|undefined,b:Bounds):Bounds{
 if(!a)return {...b}
 return {minX:Math.min(a.minX,b.minX),maxX:Math.max(a.maxX,b.maxX),
  minY:Math.min(a.minY,b.minY),maxY:Math.max(a.maxY,b.maxY),
  minZ:Math.min(a.minZ,b.minZ),maxZ:Math.max(a.maxZ,b.maxZ)}
}

// Discover sparse writes and possible restorations without scanning the empty
// rectangle between them. This is a memory estimate, never a net change count.
function footprint(q:Query,signal?:AbortSignal){
 const {items,area,zones,old,world}=q
 const loads=new Map<string,Tile>(),selected=new Set(items.map(o=>o.id)),hidden=new Set(q.hidden)
 const moves=new Map(items.filter(move).map(o=>[o.id,bounds(o)]))
 let last:Tile|undefined,owner='',n=0
 function add(x:number,y:number,z:number,biome:boolean,id:string){
  if(!(++n&8191))signal?.throwIfAborted()
  if(zones.some(b=>(biome?overlapsCell:within)(b,x,y,z)))return
  const end=biome?3:0
  if(x< -29999983||z< -29999983||x+end>29999983||z+end>29999983||y<world!.minY||y+end>world!.maxY)
   throw Error('施工坐标超出维度或世界边界 '+[x,y,z])
  const cx=x>>4,cz=z>>4
  if(last?.cx!==cx||last.cz!==cz){
   const k=key(cx,cz)
   last=loads.get(k)
   if(!last)loads.set(k,last={cx,cz,writes:0,count:0,size:1})
  }
  last.writes++
  const b=moves.get(id)
  if(b){
   // An earlier exported position can be far outside a move's new bounds.
   // Keep its restoration in the same probe without reading the empty gap.
   const span=within(b,x,y,z)?b:union(b,{minX:x,maxX:x,minY:y,maxY:y,minZ:z,maxZ:z})
   if(last.move!==span)last.move=last.move?union(last.move,span):span
  }
 }
 const emit:Emit=(x,y,z)=>add(x,y,z,false,owner)
 emit.source=id=>{owner=id}
 design(items,emit,area)
 emitBiomes(items,(x,y,z,_state,id)=>add(x,y,z,true,id),area)
 for(const h of old)for(const cells of [h,h.biomes])if(cells){
  const biome=cells!==h
  for(const [x,y,z,,base,,i] of cells.changes){
   const id=h.ids[i??0]
   if(base<0||hidden.has(id)||q.single&&!selected.has(id)||area&&!(biome?containsCell:within)(area,x,y,z))continue
   add(x,y,z,biome,id)
  }
 }
 return loads
}

// Divide the old rows once per split. Each is passed to mergeBaseline exactly
// once, including out-of-selection, protected, hidden and deferred records.
function divideHistory(old:HistoryPatch[],axis:0|2,cut:number){
 const halves:HistoryPatch[][]=[[],[]]
 for(const h of old){
  const pair:HistoryPatch[]=[]
  for(const cells of [h,h.biomes])if(cells)for(const row of cells.changes){
   const i=+(row[axis]>=cut)
   const part=pair[i]??={ids:h.ids,status:h.status,palette:h.palette,changes:[]}
   if(cells===h)part.changes.push(row)
   else (part.biomes??={palette:cells.palette,changes:[]}).changes.push(row)
  }
  pair.forEach((p,i)=>halves[i].push(p))
 }
 return halves
}

// mergeBaseline returns the unmodified row references for out-of-scope
// work. Preserve the old packet identity (including its biome rows) even
// when two probes meet opposite ends of a hidden or protected packet.
function retainHistory(old:HistoryPatch[],fragments:HistoryPatch[]){
 if(!fragments.length)return []
 const keep=new Set<number[]>()
 for(const h of fragments)for(const cells of [h,h.biomes])if(cells)
  for(const row of cells.changes)keep.add(row)
 const history:HistoryPatch[]=[]
 for(const h of old){
  const changes=h.changes.filter(row=>keep.has(row))
  const biomes=h.biomes?.changes.filter(row=>keep.has(row))
  if(!changes.length&&!biomes?.length)continue
  const entry:HistoryPatch={ids:h.ids,status:h.status,palette:h.palette,changes}
  if(biomes?.length)entry.biomes={palette:h.biomes!.palette,changes:biomes}
  history.push(entry)
 }
 return history
}

// Probe boundaries are unrelated to the final packet boundaries. Re-index
// the owner and all three states into one pending history per output file.
// A history may need extra entries only for old originals absent on the wire.
function historyByPart(batches:HistoryPatch[],loads:Map<string,Tile>,count:number){
 type Table=Map<string,number>
 type RecordSet={history:HistoryPatch,ids:Table,blocks:Table,biomes:Table}
 const ordered=Array.from({length:count+1},()=>[] as RecordSet[])
 function fresh(i:number){
  const result:RecordSet={
   history:{ids:[],palette:[],changes:[],status:i===count?'applied':'pending'},
   ids:new Map(),blocks:new Map(),biomes:new Map()
  }
  ordered[i].push(result)
  return result
 }
 function intern(map:Table,values:string[],s:string){
  const prior=map.get(s)
  if(prior!==undefined)return prior
  const index=values.push(s)-1
  map.set(s,index)
  return index
 }
 for(const h of batches)for(const cells of [h,h.biomes])if(cells){
  const biome=cells!==h
  for(const [x,y,z,to,base,seen,source] of cells.changes){
   const i=loads.get(key(x>>4,z>>4))?.part??count
   if(i===count&&to!==seen)throw Error('施工历史缺少对应分包 '+[x,y,z])
   const id=h.ids[source],goal=cells.palette[to],original=cells.palette[base],observed=cells.palette[seen]
   const keyName=biome?'biomes':'blocks'
   let record=ordered[i].at(-1)??fresh(i)
   const map=record[keyName]
   if(record.ids.size===STATES&&!record.ids.has(id)||map.size>STATES-3&&
      map.size+new Set([goal,original,observed].filter(s=>!map.has(s))).size>STATES)record=fresh(i)
   const entry=record.history
   const table=biome?(entry.biomes??={palette:[],changes:[]}):entry
   const states=record[keyName]
   table.changes.push([x,y,z,intern(states,table.palette,goal),intern(states,table.palette,original),
    intern(states,table.palette,observed),intern(record.ids,entry.ids,id)])
  }
 }
 return ordered.flatMap(records=>records.map(record=>record.history))
}

function extent(tiles:Tile[],q:Query){
 let x=Infinity,z=Infinity,X=-Infinity,Z=-Infinity
 for(const t of tiles){
  x=Math.min(x,t.cx*16,t.move?.minX??Infinity)
  z=Math.min(z,t.cz*16,t.move?.minZ??Infinity)
  X=Math.max(X,t.cx*16+15,t.move?.maxX??-Infinity)
  Z=Math.max(Z,t.cz*16+15,t.move?.maxZ??-Infinity)
 }
 return {minX:Math.max(x,q.area?.minX??-29999983),maxX:Math.min(X,q.area?.maxX??29999983),
  minZ:Math.max(z,q.area?.minZ??-29999983),maxZ:Math.min(Z,q.area?.maxZ??29999983),
  minY:q.area?.minY??q.world!.minY,maxY:q.area?.maxY??q.world!.maxY}
}

// Probes may cross a building or a lake. They are internal only. Protect
// manual moves even in probes so compile() always sees both ends together.
function split(tiles:Tile[],old:HistoryPatch[],area:Bounds){
 const xFirst=area.maxX-area.minX>=area.maxZ-area.minZ
 for(const x of [xFirst,!xFirst]){
  const axis=x?'cx':'cz'
  const lines=[...new Set(tiles.map(t=>t[axis]))].sort((a,b)=>a-b)
  if(lines.length<2)continue
  const spans=tiles.flatMap(t=>t.move?[x?[t.move.minX,t.move.maxX]:[t.move.minZ,t.move.maxZ]]:[])
  const mid=lines.length>>1
  for(let i=0;i<lines.length;i++){
   const j=mid+(i&1?(i+1)>>1:-(i>>1))
   if(j<=0||j>=lines.length)continue
   const cut=lines[j]*16
   if(spans.some(([lo,hi])=>lo<cut&&hi>=cut))continue
   const histories=divideHistory(old,x?0:2,cut)
   return [0,1].map(i=>({old:histories[i],tiles:tiles.filter(t=>+(t[axis]*16>=cut)===i)}))
  }
 }
}

// Compare the complete, ordered chunk content. A status flag or file timestamp
// cannot detect a player editing a single biome or the other half of a door.
const encoder=new TextEncoder()
async function digest(c:Chunk){
 const arrays=[...(c.sections??[]).map(s=>s.blocks),...(c.biomes??[]).map(s=>s.cells)]
 const header=encoder.encode(JSON.stringify([c.cx,c.cz,c.dataVersion,c.status,c.partial,c.palette,c.blockEntities,
  c.sections?.map(s=>[s.y,s.blocks.length]),c.biomes?.map(s=>[s.y,s.palette,s.cells.length])]))
 const bytes=new Uint8Array(header.length+arrays.reduce((n,a)=>n+a.byteLength,0))
 bytes.set(header)
 let pos=header.length
 for(const a of arrays){
  bytes.set(new Uint8Array(a.buffer,a.byteOffset,a.byteLength),pos)
  pos+=a.byteLength
 }
 return new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)).join(',')
}

function audited(read:Read,signal?:AbortSignal){
 const initial=new Map<string,string>(),pending=new Set<string>()
 async function fetch(coords:number[][],verify=false){
  signal?.throwIfAborted()
  const chunks=await read(coords)
  signal?.throwIfAborted()
  await Promise.all(coords.map(async([cx,cz],i)=>{
   const c=chunks[i],k=key(cx,cz)
   if(!c||c.partial||!c.sections||c.cx!==cx||c.cz!==cz||c.dataVersion!==undefined&&c.dataVersion!==3465)
    throw Error('区块 '+k+' 缺失、未完整生成或版本不符，请在目标整合包生成并保存后重新预检')
   const value=await digest(c)
   if((verify||initial.has(k))&&initial.get(k)!==value)
    throw Error('区块 '+k+' 的原方块或群系在分包预检中发生变化，已取消整组导出，请重新预检')
   if(verify)pending.delete(k)
   else{initial.set(k,value);pending.add(k)}
  }))
  signal?.throwIfAborted()
  return chunks
 }
 async function check(coords:number[][]){
  for(let i=0;i<coords.length;i+=24)await fetch(coords.slice(i,i+24),true)
 }
 return {fetch,check,finish:()=>check([...pending].map(k=>k.split(',').map(Number)))}
}

function root(t:Tile):Tile{
 if(t.parent)t.parent=root(t.parent)
 return t.parent??t
}
function connect(a:Tile,b:Tile){
 a=root(a);b=root(b)
 if(a===b)return
 if(a.size<b.size)[a,b]=[b,a]
 b.parent=a;a.size+=b.size
 a.reason??=b.reason
}

// Use final owner and observed state, not the object's bounding rectangle.
// A chunk (including its underground quarts) is always one indivisible unit.
// Bind parent buildings, children, roads, prefabs, moves and untyped history.
// Dynamic materials also keep their neighbouring support/bank work together.
function dependencyGraph(q:Query,loads:Map<string,Tile>){
 const items=new Map([...(q.scene??[]),...q.items].map(o=>[o.id,o]))
 const anchor=new Map<string,Tile>(),edges=new Set<Tile>()
 const describe=materialResolver(q.catalog)
 function bind(t:Tile,id:string,why:string){
  t.reason??=why
  const peer=anchor.get(id)
  if(peer===t)return
  if(peer)connect(t,peer)
  else anchor.set(id,t)
 }
 function register(h:HistoryPatch){
  let count=0
  for(const cells of [h,h.biomes])if(cells){
   const biome=cells!==h
   let last:Tile|undefined
   for(const row of cells.changes){
    const [x,y,z,to,,seen,i]=row
    // An unchanged row retained solely for undo is not part of the packet.
    if(to===seen)continue
    const cx=x>>4,cz=z>>4
    if(!last||last.cx!==cx||last.cz!==cz)last=loads.get(key(cx,cz))
    if(!last)throw Error('施工记录未落在已预检区块内 '+[x,y,z])
    const t=last
    const table=biome?'biomes':'blocks'
    const part=t[table]??={palette:cells.palette,changes:[]}
    if(part.palette!==cells.palette)throw Error('分区重复覆盖 '+label(t))
    part.changes.push(row)
    t.count++;count++
    if(biome)continue
    const owner=h.ids[i],item=items.get(owner)
    if(item?.kind!=='terrain'){
     const id=item?.kind==='prefab'&&item.binding?item.binding.parentId:owner
     bind(t,id,(item?'结构或联动对象':'旧施工对象')+'「'+id+'」')
    }
    for(const index of [to,seen]){
     const m=describe(cells.palette[index])
     if(!m.paintable||m.blockEntity)throw Error('不能安全绘制或回退 '+m.state+'，位置 '+[x,y,z])
     if(m.air||(m.natural||m.ground&&m.verified)&&m.support===true&&!m.gravity&&!m.fluid&&!m.attached&&!m.vegetation)continue
     const kind=m.fluid?'水体或流体':m.gravity?'重力材料':m.attached?'依附方块':'结构或未知物性'
     bind(t,owner,kind+'「'+owner+'」')
     edges.add(t)
    }
   }
  }
  return count
 }
 function groups(){
  for(const t of edges)for(let dx=-1;dx<=1;dx++)for(let dz=-1;dz<=1;dz++){
   const near=loads.get(key(t.cx+dx,t.cz+dz))
   if(near?.blocks)connect(t,near)
  }
  const groups=new Map<Tile,Group>()
  for(const t of [...loads.values()].sort(order)){
   if(!t.count)continue
   const r=root(t)
   let group=groups.get(r)
   if(!group)groups.set(r,group={tiles:[],count:0})
   group.tiles.push(t);group.count+=t.count
   if(group.count>ROWS)throw limitError(r,'50 万处净修改')
  }
  return [...groups.values()]
 }
 return {register,groups}
}

// History rows use block coordinates for both kinds. Forge v2 stores signed
// quart coordinates and separate local palettes. Never copy a global palette
// into a part containing only a handful of materials.
function encode(tiles:Tile[],dimension:string){
 const palette=new Map<string,number>(),biomes=new Map<string,number>()
 const changes:number[][]=[],biomeChanges:number[][]=[]
 function index(p:Map<string,number>,state:string){
  if(!p.has(state))p.set(state,p.size)
  return p.get(state)!
 }
 for(const t of tiles)for(const cells of [t.blocks,t.biomes])if(cells){
  const biome=cells===t.biomes,p=biome?biomes:palette
  for(const [x,y,z,to,,seen] of cells.changes){
   const a=index(p,cells.palette[to]),b=index(p,cells.palette[seen])
   if(p.size>STATES)return {error:'65,536 项调色板容量'}
   if(biome)biomeChanges.push([x>>2,y>>2,z>>2,a,b])
   else changes.push([x,y,z,a,b])
  }
 }
 const biomeCount=biomeChanges.length
 const text=JSON.stringify({...(biomeCount?{biomePalette:[...biomes.keys()],biomeChanges}:{}),
  format:biomeCount?'mc-map-patch-2':'mc-map-patch-1',dimension,dataVersion:3465,palette:[...palette.keys()],changes})
 if(encoder.encode(text).length>BYTES)return {error:'64 MiB'}
 return {text,count:changes.length+biomeCount,biomeCount}
}

function instructions(parts:Part[]){
 const lines=[
  '在目标整合包中关闭游戏或停服并完整备份。将整组 JSON 复制到实例 config/mapstudio 目录。',
  '核对世界和维度。逐包执行检查，等待通过后再应用，等待施工完成并记录该包的回退编号。发生冲突、中断或取消时停止后续施工。',
  '施工顺序'
 ]
 for(const {name,count,biomeCount} of parts){
  const id=name.slice(0,-5)
  lines.push(name+'（'+(count-biomeCount)+' 格方块，'+biomeCount+' 个群系单元）','/mapstudio check '+id,'/mapstudio apply '+id)
 }
 lines.push('回退顺序','从最后一次已尝试写入的包开始。用 /mapstudio history 核对编号，替换下列占位符，逐包预检后确认回退。')
 for(const {name} of [...parts].reverse()){
  const command='/mapstudio undo <'+name.slice(0,-5)+' 的回退编号>'
  lines.push(name,command,command+' confirm')
 }
 lines.push('正常保存并停服后，刷新关联存档，核对全部施工记录和连带变化。回退日志不能代替完整备份。')
 return lines.join('\n')+'\n'
}

/** Compile against a linked read-only world. Nothing is published or added
 * to the caller's project until every part has passed its own second read. */
export async function compileBundle(query:Query,read:Read,signal?:AbortSignal):Promise<Bundle>{
 signal?.throwIfAborted()
 const {world}=query
 if(!world||query.flat!==undefined)throw Error('分包施工需要关联已保存并退出的存档')
 const loads=footprint(query,signal)
 if(!loads.size)throw Error('没有可施工方块或群系，请检查选区和保护范围')
 const audit=audited(read,signal),graph=dependencyGraph(query,loads)
 const retained:HistoryPatch[]=[],staged:HistoryPatch[]=[],parts:Part[]=[]
 let original:string|undefined,total=0
 async function probe(tiles:Tile[],old:HistoryPatch[],whole=false):Promise<void>{
  signal?.throwIfAborted()
  const area=extent(tiles,query)
  async function subdivide(){
   const groups=split(tiles,old,area)
   if(!groups)return false
   for(const part of groups)await probe(part.tiles,part.old)
   return true
  }
  if(tiles.reduce((n,t)=>n+t.writes,0)>ROWS&&await subdivide())return
  let report
  try{
   // An already restored partition still has to retire old history. Allow
   // the compiler to return that baseline without emitting an empty file.
   report=await compile({...query,op:'patch',area:whole?query.area:area,old,inspect:false,allowEmpty:!whole},audit.fetch)
  }catch(error){
   signal?.throwIfAborted()
   const reason=error instanceof Error?error.message:''
   if(!whole&&/^(目标已由其他设计接管|没有可施工方块)/.test(reason)){
    for(const h of old)retained.push(h)
    return
   }
   if(isPatchLimit(error)){
    if(await subdivide())return
    if(whole&&!query.area&&reason.startsWith('生成范围较大'))return probe(tiles,old)
    throw Error(label(tiles[0])+' 含不可拆分区块或移动选区，无法安全分包。'+reason)
   }
   throw error
  }
  signal?.throwIfAborted()
  if(!('text' in report)||!report.text||!report.history)throw Error('未生成有效施工包')
  for(const problem of report.problems)
   throw Error(problem.state+'，位置 '+[problem.x,problem.y,problem.z]+'，请核对目标整合包后重新预检')
  const batch=report.history.at(-1)!
  if(graph.register(batch)!==report.count)throw Error('施工历史与实际净改动数量不符，已停止分包')
  for(const h of report.history)(whole||h!==batch?retained:staged).push(h)
  if(whole)original=report.text
  total+=report.count
 }
 await probe([...loads.values()],query.old,true)
 if(!total)throw Error('目标范围已与设计一致，无需重复施工')
 async function pack(groups:Group[]):Promise<void>{
  signal?.throwIfAborted()
  const tiles=groups.flatMap(g=>g.tiles).sort(order)
  const data=original?{text:original,count:total,biomeCount:tiles.reduce((n,t)=>n+(t.biomes?.changes.length??0),0)}:
   encode(tiles,world!.dimension)
  if(!data.text){
   if(groups.length===1)throw limitError(root(tiles[0]),data.error!)
   const mid=groups.length>>1
   await pack(groups.slice(0,mid))
   await pack(groups.slice(mid))
   return
  }
  const name='mcarcher-'+String(parts.length+1).padStart(3,'0')+'.json'
  await audit.check(tiles.map(t=>[t.cx,t.cz]))
  for(const tile of tiles)tile.part=parts.length
  parts.push({name,text:data.text,count:data.count,biomeCount:data.biomeCount,chunks:tiles.length})
 }
 let pending:Group[]=[],count=0
 for(const group of graph.groups()){
  if(count+group.count>ROWS){
   await pack(pending)
   pending=[];count=0
  }
  pending.push(group)
  count+=group.count
 }
 if(pending.length)await pack(pending)
 await audit.finish()
 signal?.throwIfAborted()
 if(parts.reduce((n,p)=>n+p.count,0)!==total)throw Error('分包净改动数量不符，请重新预检')
 const history=original?retained:retainHistory(query.old,retained)
 for(const h of historyByPart(staged,loads,parts.length))history.push(h)
 return {parts,history,count:total,biomeCount:parts.reduce((n,p)=>n+p.biomeCount,0),instructions:instructions(parts)}
}
