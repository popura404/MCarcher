import type {SceneIndex} from './spatial'
import type {Coord,WorldInfo} from '../world/index.cjs'
import {roadRadius,type Emit} from '../engine/index.ts'
import {bounds,design,key,readBlock,span,touches,type Chunk,type Point,type Bounds,type Item,type Project,type Terrain} from './model'
import {within} from './baseline'
import {groundBlock} from './eyedropper'
import {createGrid} from './terrain/grid'
import {surfaceAt} from './terrain/surface'
import {stateResolver} from './registry'
import {materialResolver} from './terrain/properties'

export interface SamplingContext {
 project:Project
 index:SceneIndex
 world?:Pick<WorldInfo,'minY'|'maxY'>&{serial?:number}
 restore(chunk:Chunk):void
 readChunks(coords:Coord[],detail:boolean):Promise<(Chunk|null|{error:string})[]>
}

const EDGE=29_999_983
type Pos={x:number,z:number}
type Group<T>={cx:number,cz:number,points:T[]}
type Source='world'|'flat'|'restored'|'design'|'unknown'|'none'
type Sample=Point&{state:string|null,source:Source,objectId?:string,blockEntity?:true,protected?:true,baseUnknown?:true}
type Query=Point&{index:number}

function fields(v:unknown,allowed:string[]){
 if(!v||typeof v!=='object'||Array.isArray(v)||Object.keys(v).some(k=>!allowed.includes(k)))
  throw Error('仅接受参数 '+allowed.join('、'))
 return v as Record<string,unknown>
}
function integer(n:unknown,label:string,min=-EDGE,max=EDGE){
 if(typeof n!=='number'||!Number.isSafeInteger(n)||n<min||n>max)
  throw Error(label+' 须为 '+min+' 至 '+max+' 的整数')
 return n
}
function group<T extends Pos>(points:T[],limit:number){
 const map=new Map<string,Group<T>>()
 for(const point of points){
  const cx=point.x>>4,cz=point.z>>4,id=key(cx,cz)
  let bucket=map.get(id)
  if(!bucket){
   if(map.size>=limit)throw Error('一次最多采样 '+limit+' 个区块，请缩小范围或步长')
   bucket={cx,cz,points:[]};map.set(id,bucket)
  }
  bucket.points.push(point)
 }
 return [...map.values()]
}

function snapshot(vp:SamplingContext,signal?:AbortSignal){
 signal?.throwIfAborted()
 const {world,project}=vp,serial=world?.serial
 const {objects,zones,patches,ground,catalog}=project
 function check(){
  signal?.throwIfAborted()
  if(vp.world!==world||vp.world?.serial!==serial||vp.project!==project||project.catalog!==catalog||
      project.objects!==objects||project.zones!==zones||project.patches!==patches||project.ground!==ground)
   throw Error('采样期间存档或设计已变化，请重新查询')
 }
 return {world,project,check,read:vp.readChunks.bind(vp)}
}

// Read the selected world even outside the visible tile cache. Consume a bounded
// batch immediately so a sparse query never retains all detailed chunks at once.
async function visit<T extends Pos>(scope:ReturnType<typeof snapshot>,groups:Group<T>[],detail:boolean,consume:(g:Group<T>,chunk?:Chunk)=>void){
 const {world,check}=scope
 if(!world){for(const g of groups)consume(g);return}
 const size=detail?8:32
 for(let i=0;i<groups.length;i+=size){
  check()
  const batch=groups.slice(i,i+size)
  const data=await scope.read(batch.map(g=>[g.cx,g.cz]),detail).catch(()=>{
   check()
   throw Error('读取存档区块失败，请重新查询')
  })
  check()
  batch.forEach((g,j)=>{
   const c=data[j]
   consume(g,c&&!('error' in c)&&!c.partial&&c.cx===g.cx&&c.cz===g.cz&&(!detail||c.sections)?c:undefined)
  })
 }
}

// The road rasterizer merges overlapping elevations before emitting anything.
// Charge control-point scans separately from the local sweeps and stack depth
// so a single edge across a continent remains cheap, but switchbacks cannot
// consume the whole request budget via a tiny number of output cells.
export function roadBudget(limit=1000000){
 let scans=0,work=0
 const dense='采样处道路重叠或路点过多，请减少查询点、缩小范围或分段读取'
 return (items:Item[],clip:Bounds)=>{
  let segments=0,low=Infinity,high=-Infinity
  for(const o of items){
   if(o.kind!=='road'||o.hidden)continue
   const ps=o.points
   if((scans+=ps.length)>524288)throw Error(dense)
   if(!touches(bounds(o),clip))continue
   const pad=Math.ceil(roadRadius(o)+.5)
   for(let i=1;i<ps.length;i++){
    const a=ps[i-1],b=ps[i]
    if(Math.max(a.x,b.x)+pad<clip.minX||Math.min(a.x,b.x)-pad>clip.maxX||
       Math.max(a.z,b.z)+pad<clip.minZ||Math.min(a.z,b.z)-pad>clip.maxZ)continue
    if(++segments>4096)throw Error(dense)
    low=Math.min(low,a.y,b.y);high=Math.max(high,a.y,b.y)
   }
  }
  if(!segments)return
  const columns=(clip.maxX-clip.minX+1)*(clip.maxZ-clip.minZ+1)
  const layers=Math.min(segments,1+Math.floor((high-low)/2))
  if((work+=columns*segments*layers)>limit)throw Error(dense)
 }
}

// Design generation uses the renderer's layer order. Clip each populated
// section separately, including when points straddle long roads or heightmaps.
async function overlay(vp:SamplingContext,groups:Group<Query>[],samples:Sample[],check:()=>void){
 let candidates=0,writes=0
 const charge=roadBudget()
 let slice=performance.now()
 for(const {points} of groups){
  const sections=new Map<number,Query[]>()
  for(const q of points){
   if(samples[q.index].protected)continue
   const section=q.y>>4
   let list=sections.get(section)
   if(!list){list=[];sections.set(section,list)}
   list.push(q)
  }
  for(const list of sections.values()){
   if(performance.now()-slice>5){
    await new Promise(resolve=>setTimeout(resolve,0))
    check()
    slice=performance.now()
   }
   const clip=span(list[0],list[0])
   const cells=new Map<number,Sample[]>()
   const index=(x:number,y:number,z:number)=>((y&15)<<8)|((z&15)<<4)|(x&15)
   for(const q of list){
    const {x,y,z}=q
    clip.minX=Math.min(clip.minX,x);clip.maxX=Math.max(clip.maxX,x)
    clip.minY=Math.min(clip.minY,y);clip.maxY=Math.max(clip.maxY,y)
    clip.minZ=Math.min(clip.minZ,z);clip.maxZ=Math.max(clip.maxZ,z)
    const id=index(x,y,z)
    if(!cells.has(id))cells.set(id,[])
    cells.get(id)!.push(samples[q.index])
   }
   const items=vp.index.query(clip)
   candidates+=items.length
   if(candidates>32768)throw Error('采样区内对象过多，请缩小查询范围')
   charge(items,clip)
   let owner=''
   const emit:Emit=(x,y,z,state)=>{
    if(++writes>500000)throw Error('采样区内设计过密，请缩小查询范围')
    const hits=cells.get(index(x,y,z))
    if(!hits)return
    for(const s of hits){
     if(x!==s.x||y!==s.y||z!==s.z)continue
     if(s.source==='unknown')s.baseUnknown=true
     s.source='design';s.state=state
     if(owner)s.objectId=owner
    }
   }
   emit.source=id=>{owner=id}
   design(items,emit,clip)
  }
 }
 if(!samples.some(s=>s.source==='design'))return
 const resolve=materialResolver(vp.project.catalog?.blocks)
 for(const s of samples)if(s.source==='design'&&s.state){
  const m=resolve(s.state)
  s.state=m.state
  if(m.blockEntity)s.blockEntity=true
 }
}

/** The output preserves input order and duplicates. null is never an air block.
 * "none" means no design write. "unknown" means no reliable world observation. */
export async function readAgentBlocks(vp:SamplingContext,args:unknown,signal?:AbortSignal){
 const a=fields(args,['points','layer'])
 const layer=a.layer===undefined?'combined':a.layer
 if(layer!=='combined'&&layer!=='world'&&layer!=='design')throw Error('layer 须为 world、design 或 combined')
 if(!Array.isArray(a.points)||!a.points.length||a.points.length>512)throw Error('points 须包含 1 至 512 个 [x,y,z]')
 const points:Query[]=[]
 for(const p of a.points){
  if(!Array.isArray(p)||p.length!==3)throw Error('每个位置须为 [x,y,z]')
  points.push({x:integer(p[0],'x'),y:integer(p[1],'y',-4096,4096),z:integer(p[2],'z'),index:points.length})
 }
 const groups=group(points,64)
 const scope=snapshot(vp,signal),{world,project}=scope
 const blocks:Sample[]=points.map(({x,y,z})=>{
  const s:Sample={x,y,z,state:null,source:layer==='design'?'none':'unknown'}
  if(project.zones.some(b=>within(b,x,y,z)))s.protected=true
  return s
 })
 if(layer!=='design')await visit(scope,groups,true,({points},c)=>{
  if(!world&&!project.world){
   for(const {index,y} of points){
    const s=blocks[index]
    s.source='flat';s.state=groundBlock(project.ground,y)
   }
   return
  }
  if(!world||!c)return
  const entities=new Set(c.blockEntities?.map(e=>[e.x,e.y,e.z].join()))
  for(const {index,x,y,z} of points){
   const s=blocks[index]
   if(y<world.minY||y>world.maxY)continue
   s.state=readBlock(c,x,y,z);s.source='world'
   if(entities.has([x,y,z].join()))s.blockEntity=true
  }
  if(layer==='combined'&&project.patches.length){
   const original=structuredClone(c)
   vp.restore(original)
   for(const {index,x,y,z} of points){
    const s=blocks[index]
    if(s.protected||s.source!=='world')continue
    const restored=readBlock(original,x,y,z)
    if(restored!==s.state){s.state=restored;s.source='restored'}
   }
  }
 })
 scope.check()
 if(layer!=='world'){
  await overlay(vp,groups,blocks,scope.check)
  scope.check()
 }
 return {layer,blocks}
}

/** Surface raster and road profile use one sampler. Read full sections
 * only in chunks with affected natural columns. Ordinary overview and v0.6
 * heightfield reads retain their original inexpensive path. */
export async function sampleSurfaces(vp:SamplingContext,sites:Pos[],layer:'terrain'|'world',signal?:AbortSignal,profile=false){
 const scope=snapshot(vp,signal),{project,world}=scope
 const chunkLimit=128
 const groups=group(sites.map(({x,z},index)=>({x,z,index})),profile?sites.length:chunkLimit)
 const values=Array<{y:number,state:string|null}|undefined>(sites.length)
 const counts={readChunks:0,skippedChunks:0,chunkLimit,terrainSites:0}
 const layered=new Uint8Array(sites.length)
 const stacks=new Map<typeof groups[number],Terrain[]>()
 const pending:typeof groups=[]
 let candidates=0
 const resolve=stateResolver(project.catalog?.blocks)
 for(const g of groups){
  const minX=g.cx*16,minZ=g.cz*16
  const terrain=layer==='terrain'?vp.index.query({minX,maxX:minX+15,minZ,maxZ:minZ+15})
   .filter((o):o is Terrain=>o.kind==='terrain'&&!o.hidden):[]
  if((candidates+=terrain.length*g.points.length)>500000)throw Error('地形重叠过多，请缩小查询范围')
  for(const {x,z,index} of g.points){
   const t=surfaceAt(project,terrain,x,z)
   if(t==='layered'){
    layered[index]=1
    stacks.set(g,terrain)
   }else if(t){
    values[index]={y:t.y,state:resolve(t.state)}
    counts.terrainSites++
   }else if(!world&&!project.world){
    values[index]={y:project.ground,state:groundBlock(project.ground,project.ground)}
   }
  }
  if(g.points.some(({index})=>!values[index]))pending.push(g)
 }
 // Long profiles sample the same bounded number of chunks across the
 // complete route, with both endpoints represented.
 const selected=!world||pending.length<=chunkLimit?pending:Array.from({length:chunkLimit},
  (_,i)=>pending[Math.round(i*(pending.length-1)/(chunkLimit-1))])
 counts.skippedChunks=pending.length-selected.length
 function consume(g:typeof groups[number],c?:Chunk){
  if(world)counts.readChunks++
  if(world&&!c||!world&&project.world)return
  const {cx,cz,points}=g,terrain=stacks.get(g)
  let grid:ReturnType<typeof createGrid>|undefined
  if(terrain){
   const minX=cx*16,minZ=cz*16,minY=world?.minY??-64,maxY=world?.maxY??319
   const rect={minX,minZ,maxX:minX+15,maxZ:minZ+15,minY,maxY}
   const restored=c&&project.patches.length?structuredClone(c):c
   if(restored&&restored!==c)vp.restore(restored)
   grid=createGrid({...project,objects:terrain},rect,restored?new Map([[key(cx,cz),restored]]):undefined,{minY,maxY})
  }
  for(const {x,z,index} of points){
   if(values[index])continue
   if(layered[index]){
    const column=grid!.column(x,z),y=column.ground
    if(y===null||column.unknown)continue
    const s=grid!.block(x,y,z)
    if(s!==undefined){
     values[index]={y,state:resolve(s)}
     counts.terrainSites++
    }
   }else if(world&&c){
    const i=(z&15)*16+(x&15),y=c.heights[i]
    if(y>=world.minY&&y<=world.maxY)values[index]={y,state:c.palette[c.top[i]]??null}
   }
  }
 }
 await visit(scope,selected.filter(g=>!stacks.has(g)),false,consume)
 scope.check()
 await visit(scope,selected.filter(g=>stacks.has(g)),true,consume)
 scope.check()
 return {values,counts}
}

/** Rows increase toward +Z. blocks[j][i] indexes palette, including index 0.
 * Terrain elevations use the soil before optional water.
 * World elevations include water, roofs and foliage. */
export async function readAgentSurface(vp:SamplingContext,args:unknown,signal?:AbortSignal){
 const a=fields(args,['x','z','width','depth','step','layer'])
 const layer=a.layer===undefined?'terrain':a.layer
 if(layer!=='terrain'&&layer!=='world')throw Error('layer 须为 world 或 terrain')
 const x=integer(a.x,'x'),z=integer(a.z,'z')
 const width=integer(a.width,'width',1,32),depth=integer(a.depth,'depth',1,32)
 const step=integer(a.step===undefined?1:a.step,'step',1,128)
 integer(x+(width-1)*step,'终点 x');integer(z+(depth-1)*step,'终点 z')
 const points=[]
 for(let j=0;j<depth;j++)for(let i=0;i<width;i++)points.push({x:x+i*step,z:z+j*step,i,j})
 const matrix=()=>Array.from({length:depth},()=>Array<number|null>(width).fill(null))
 const heights=matrix(),palette:string[]=[],ids=new Map<string,number>(),blocks=matrix()
 const {values}=await sampleSurfaces(vp,points,layer,signal)
 for(const [k,{i,j}] of points.entries()){
  const value=values[k]
  if(!value)continue
  const {state,y}=value
  heights[j][i]=y
  if(!state)continue
  if(!ids.has(state)){ids.set(state,palette.length);palette.push(state)}
  blocks[j][i]=ids.get(state)!
 }
 return {layer,x,z,width,depth,step,heights,palette,blocks}
}
