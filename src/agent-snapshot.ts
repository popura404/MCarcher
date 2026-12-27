import {bounds,fresh,terrainHeight,touches,type Bounds,type Item,type Project,type Template,type Terrain} from './model'
import {cleanName} from './planner'
import type {Report} from './agent-check'

type Fields=Record<string,unknown>
const record=(v:unknown):v is Fields=>!!v&&typeof v==='object'&&!Array.isArray(v)

// Only discover dependencies here. The normal planner in the worker remains
// authoritative for every field, area, budget and operation validation.
function operations(text:string):unknown[]{
 if(typeof text!=='string'||text.length>262144)throw Error('单次提案最多 262144 字符，请分批提交')
 let input=text.trim()
 if(input.startsWith('\x60\x60\x60')&&input.endsWith('\x60\x60\x60'))
  input=input.slice(3,-3).replace(/^json\b/i,'').trim()
 let data
 try{data=JSON.parse(input)}catch{throw Error('需要合法的 JSON 提案，根对象包含 operations 数组')}
 return Array.isArray(data?.operations)&&data.operations.length<=32?data.operations:[]
}

function dependencies(text:string,available:Record<string,string>,lesson:boolean){
 const edits=new Set<string>(),connections=new Set<string>(),assets=new Set<number>()
 const materials:Record<string,string>=Object.create(null)
 const probes:{x:number,z:number}[]=[],clips:Bounds[]=[]
 const material=(value:unknown)=>{
  if(typeof value!=='string')return
  const id=value.split('[',1)[0].trim()
  // proposal only tests membership. Never clone the project's label table.
  if(id.includes(':')&&Object.hasOwn(available,id))materials[id]=''
 }
 for(const op of operations(text)){
  if(!record(op))continue
  // Match planner's str() normalization for operation types and edit IDs.
  const type=typeof op.type==='string'?op.type.trim():''
  if(type==='edit'&&typeof op.id==='string')edits.add(op.id.trim())
  const fields=type==='edit'&&record(op.set)?op.set:op
  if(typeof fields.connectTo==='string')connections.add(fields.connectTo)
  if(type==='prefab.add'&&typeof op.index==='number'&&Number.isSafeInteger(op.index))assets.add(op.index)
  for(const v of Object.values(fields))material(v)
  const floorMaterials=(f:unknown)=>{
   if(!record(f))return
   material(f.floor);material(f.partition)
   if(Array.isArray(f.details))for(const a of f.details)if(Array.isArray(a))material(a[6])
  }
  if(record(fields.floorPlans))for(const value of Object.values(fields.floorPlans))floorMaterials(value)
  if(Array.isArray(fields.floorRanges))for(const range of fields.floorRanges)if(record(range))floorMaterials(range.set)
  if(Array.isArray(fields.boxes))for(const box of fields.boxes)if(Array.isArray(box))material(box[6])
  if(fields.y===undefined){
   if(type!=='edit'&&Number.isSafeInteger(fields.x)&&Number.isSafeInteger(fields.z))probes.push({x:fields.x as number,z:fields.z as number})
   if(Array.isArray(fields.centerlineXZ)&&fields.centerlineXZ.length<=512)
    for(const pair of fields.centerlineXZ)if(Array.isArray(pair)&&pair.length===2&&pair.every(Number.isSafeInteger))
     probes.push({x:pair[0],z:pair[1]})
  }
  // The built-in exercise is already translated to absolute coordinates.
  // Include both end neighbours and the entire fence/arrow inspection band.
  if(lesson&&type==='road.add'&&Array.isArray(op.points)&&op.points.length<=512){
   const points=op.points
   if(!points.every(q=>Array.isArray(q)&&q.length===3&&q.every(Number.isSafeInteger)))continue
   const axis=(i:number)=>points.map(q=>q[i] as number)
   clips.push({minX:Math.min(...axis(0))-1,maxX:Math.max(...axis(0))+1,
    minY:Math.min(...axis(1)),maxY:Math.max(...axis(1))+2,
    minZ:Math.min(...axis(2))-6,maxZ:Math.max(...axis(2))+6})
  }
 }
 return {edits,connections,assets,materials,probes,clips}
}

// Only immutable, unedited heightmaps can be cropped. Re-sample them at
// block resolution for the required rectangle. Integer levels in the allowed
// 4096-layer Y range round-trip exactly through a 16-bit sample.
function terrainSlice(o:Terrain,probes:{x:number,z:number}[],clips:Bounds[]){
 const b=boxOf(o)
 if(o.nature){
  // Keep only the authored cells the proposal can sample. A cached height
  // or an isolated top material cannot represent a sparse air override.
  const wanted=new Set(probes.map(p=>(p.z>>4)*4194304+(p.x>>4)))
  const chunks=o.nature.chunks.filter(t=>t.columns.length>257&&
    (wanted.has(t.cz*4194304+t.cx)||clips.some(c=>touches(c,{...b,minX:t.cx*16,minZ:t.cz*16,maxX:t.cx*16+15,maxZ:t.cz*16+15}))))
   .map(({cx,cz,columns,palette,rules})=>({cx,cz,columns,palette,rules,biomes:new Int32Array(),biomePalette:[]}))
  if(!chunks.length)return
  const {kind,recipe}=o.nature.parameters
  return {...o,nature:{...o.nature,chunks,parameters:{kind,recipe}}}
 }
 let x=Infinity,z=Infinity,x1=-Infinity,z1=-Infinity
 for(const c of clips)if(touches(b,c)){
  x=Math.min(x,Math.max(b.minX,c.minX));z=Math.min(z,Math.max(b.minZ,c.minZ))
  x1=Math.max(x1,Math.min(b.maxX,c.maxX));z1=Math.max(z1,Math.min(b.maxZ,c.maxZ))
 }
 for(const q of probes)if(q.x>=b.minX&&q.x<=b.maxX&&q.z>=b.minZ&&q.z<=b.maxZ){
  x=Math.min(x,q.x);z=Math.min(z,q.z);x1=Math.max(x1,q.x);z1=Math.max(z1,q.z)
 }
 if(x===Infinity)return
 const width=x1-x+1,depth=z1-z+1,n=width*depth
 if(n>16384||o.heights.buffer.byteLength<=Math.max(8192,n*2))return o
 const heights=new Uint16Array(n),range=o.max-o.min
 if(range)for(let i=0;i<n;i++){
  const h=terrainHeight(o,x+i%width,z+Math.floor(i/width))
  heights[i]=Math.round((h-o.min)*65535/range)
 }
 return {...o,x,z,width,depth,heights,sourceWidth:width,sourceDepth:depth,flipX:false,flipZ:false,invert:false}
}

// Keep referenced geometry in project order. In particular, an earlier
// terrain edit can change the default elevation of a subsequent building.
export async function designSnapshot(text:string,p:Project,available:Record<string,string>,lesson:boolean,signal:AbortSignal){
 signal.throwIfAborted()
 const {edits,connections,assets,materials,probes,clips}=dependencies(text,available,lesson)
 const project=fresh()
 project.ground=p.ground
 project.zones=p.zones
 // Keep the original indices even if only the last template was requested.
 project.library=new Array<Template>(p.library.length)
 for(const i of assets)if(i>=0&&i<p.library.length)project.library[i]=p.library[i]
 let slice=performance.now()
 if(edits.size||connections.size||probes.length||clips.length){
  for(let i=0;i<p.objects.length;i++){
   const o=p.objects[i]
   if((o.kind==='terrain'||!(i%128))&&performance.now()-slice>5){
    await new Promise(resolve=>setTimeout(resolve,0))
    signal.throwIfAborted()
    slice=performance.now()
   }
   if(o.hidden)continue
   // Snapshot a whole assembly even if a saved child precedes its root.
   // Include child IDs in the overlap exclusion set, too.
   if(o.kind==='prefab'&&o.binding&&edits.has(o.binding.parentId))edits.add(o.id)
   if(edits.has(o.id)||(o.kind==='road'&&connections.has(o.id))){
    project.objects.push(o)
   }else if(o.kind==='terrain'&&(probes.length||clips.length)){
    const layer=terrainSlice(o,probes,clips)
    if(layer)project.objects.push(layer)
   }else if(clips.length&&clips.some(c=>touches(boxOf(o),c)))project.objects.push(o)
  }
 }
 // The checker already transfers and caches the exact block registry. Only
 // the fact of a linked source is needed here, never its path or metadata.
 if(p.world&&project.objects.some(o=>o.kind==='terrain'&&o.nature))
  project.world={path:'',name:'',dimension:'',dataVersion:3465}
 return {project,materials,edits}
}

// Collision warnings are based solely on bounding boxes. Reconcile them
// locally in original project order, even for objects omitted from the worker.
// Keep only weak keys for immutable geometry so a history edit can be freed.
let boxes=new WeakMap<Item,Bounds>()
export function clearDesignBounds(){boxes=new WeakMap()}
function boxOf(o:Item){
 let box=boxes.get(o)
 if(!box){box=bounds(o);boxes.set(o,box)}
 return box
}

export async function withOverlapWarnings(report:Report,objects:Item[],edits:Set<string>,signal:AbortSignal):Promise<Report>{
 const warnings:string[]=[],changed=report.changed.map(c=>c.bounds)
 let slice=performance.now()
 for(let i=0;i<objects.length;i++){
  if(!(i%128)&&performance.now()-slice>5){
   await new Promise(resolve=>setTimeout(resolve,0))
   signal.throwIfAborted()
   slice=performance.now()
  }
  const o=objects[i]
  if(o.hidden||o.kind==='terrain'||edits.has(o.id))continue
  const box=boxOf(o)
  if(changed.some(b=>touches(b,box))){
   warnings.push('与现有对象范围相交，请复核 '+cleanName(o.name)+' ('+o.id+')')
   if(warnings.length===10)break
  }
 }
 return {...report,warnings}
}
