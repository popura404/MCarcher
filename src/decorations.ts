import * as T from 'three'
import {previewState,type Model} from './model-view'
import {ModelBatches} from './model-batches'
import {seamMasks,type Edges} from './model-edges'
import {invoke} from './api'
import {architecturalPart} from './architecture-parts'
import {FIRST_PANE} from './architecture-models'
import {stateResolver,type BlockInfo} from './registry'

type Asset=Awaited<ReturnType<ModelBatches['read']>>
type Entry={
 wanted:string;states:Set<string>;index:number;refs:number;priority:number
 asset?:Asset;status:'pending'|'loading'|'ready'|'empty'|'failed'
}
export type Definition={state:string;index:number;cost:number}
export type Layer={id:number,points:Int16Array,masks?:Uint8Array}
export const modelKey=(layer:ModLayer)=>layer.biome?layer.state+'\n'+layer.biome:layer.state
export type ModLayer={state:string,biome?:string,tint:number,points:Int16Array,masks:Uint8Array,join?:string}
export type Instance=T.InstancedMesh<T.BufferGeometry,T.MeshLambertMaterial>
const MB=1048576
const FIRST_MODEL=256
const cube=new T.BoxGeometry(1,1,1).translate(.5,.5,.5)
const plain=new T.MeshLambertMaterial()
const steps=[-1,1,-324,324,-18,18]
// Temporary occupancy spans only the current tile. X/Z have a one-block
// apron, so faces on opposite edges of the tile can never occlude one another.
const occupancy=new Uint8Array(324*8194)
const address=(p:Int16Array,i:number)=>p[i]+19+p[i+2]*18+(p[i+1]+4097)*324
export function exposed(layers:Pick<Layer,'points'|'masks'>[]){
 for(const {points:p} of layers)for(let i=0;i<p.length;i+=3)occupancy[address(p,i)]=1
 for(const layer of layers){
  const {points:p}=layer
  const masks=new Uint8Array(p.length/3)
  let n=0
  for(let i=0;i<p.length;i+=3){
   let mask=layer.masks?.[i/3]??63
   const a=address(p,i)
   for(let face=0;face<6;face++)if(occupancy[a+steps[face]])mask&=~(1<<face)
   masks[n++]=mask
  }
  layer.masks=masks
 }
 for(const {points:p} of layers)for(let i=0;i<p.length;i+=3)occupancy[address(p,i)]=0
}
function fallback(layers:ModLayer[],cx:number,cz:number){
 let count=0
 for(const layer of layers)for(const mask of layer.masks)if(mask)count++
 if(!count)return
 const mesh=new T.InstancedMesh(cube,plain,count)
 const matrix=new T.Matrix4(),color=new T.Color()
 let n=0
 for(const {points:p,tint,masks} of layers){
  color.setHex(tint)
  for(let i=0;i<p.length;i+=3){
   if(!masks[i/3])continue
   mesh.setMatrixAt(n,matrix.makeTranslation(p[i],p[i+1],p[i+2]))
   mesh.setColorAt(n++,color)
  }
 }
 mesh.position.set(cx*16,0,cz*16)
 mesh.userData.bytes=count*76
 mesh.computeBoundingSphere()
 return mesh
}

// The active viewport pins assets. Older entries are kept for backtracking
// until memory is needed, independently of the number of state variants.
export class Decorations{
 private pool=new ModelBatches()
 private resolve=(s:string)=>s
 private hints:Record<string,string>={}
 private byName=new Map<string,Entry>()
 private byState=new Map<string,Entry>()
 private byID=new Map<number,Entry>()
 // Distances are squared chunk offsets. Bucket the queue so picking the
 // nearest item never walks every model in a large, diverse palette.
 private pending=new Map<number,Set<Entry>>()
 private serial=FIRST_MODEL
 private active=0
 private timer=0
 private changed:Definition[]=[]
 private storage=0
 private readonly budget:number
 constructor(budget=96*MB){this.budget=budget}
 count=0
 failed=0
 untextured=0
 invisible=0
 enabled=false
 capped=false
 onLoaded=(definitions:Definition[])=>{}
 get bytes(){return this.storage+this.pool.bytes}
 get working(){return this.active>0||!!this.timer||(!this.capped&&this.pending.size>0)}
 start(blocks:BlockInfo[]|undefined,hints:Record<string,string>={}){
  this.reset()
  this.resolve=stateResolver(blocks)
  this.hints=hints
  this.enabled=true
 }
 reset(){
  this.enabled=false
  this.pool.reset();this.pool=new ModelBatches()
  this.byName.clear();this.byState.clear();this.byID.clear();this.pending.clear()
  this.serial=FIRST_MODEL;this.active=0;this.changed=[]
  this.storage=this.count=this.failed=this.untextured=this.invisible=0
  this.capped=false;this.hints={};this.resolve=s=>s;clearTimeout(this.timer);this.timer=0
 }
 private forget(e:Entry){
  this.byName.delete(e.wanted);this.byID.delete(e.index);this.dequeue(e)
  for(const name of e.states)this.byState.delete(name)
  if(e.asset){
   this.count--;this.storage-=e.asset.bytes
   if(e.asset.untextured)this.untextured--
   this.pool.release(e.asset.parts)
  }else if(e.status==='failed')this.failed--
  else if(e.status==='empty')this.invisible--
  this.storage-=256+e.wanted.length*2
 }
 private dequeue(e:Entry){
  const bin=this.pending.get(e.priority)
  if(bin?.delete(e)&&!bin.size)this.pending.delete(e.priority)
 }
 private enqueue(e:Entry,priority:number){
  this.dequeue(e)
  let bin=this.pending.get(priority)
  if(!bin)this.pending.set(priority,bin=new Set())
  bin.add(e)
  e.priority=priority
 }
 request(states:string[],priority=0){
  if(!this.enabled)return
  for(const state of states){
   let e=this.byState.get(state)
   if(!e){
    const [raw,biome]=state.split('\n')
    let wanted=raw
    try{wanted=previewState(this.resolve(raw),this.hints)}catch{/* A stale Forge catalog must not erase a saved variant. */}
    if(biome)wanted+='\n'+biome
    e=this.byName.get(wanted)
    if(!e){
     e={states:new Set(),wanted,index:this.serial++,refs:0,priority,status:'pending'}
     this.byName.set(wanted,e);this.byID.set(e.index,e)
     this.storage+=256+wanted.length*2
     this.enqueue(e,priority)
    }
    e.states.add(state)
    this.byState.set(state,e)
   }
   if(!e.refs){this.byName.delete(e.wanted);this.byName.set(e.wanted,e)}
   if(e.status==='pending'&&e.priority>priority)this.enqueue(e,priority)
   e.refs++
  }
  this.pump()
 }
 release(states:string[]){
  for(const s of states){
   const e=this.byState.get(s)
   if(!e||!e.refs)continue
   if(!--e.refs&&e.status==='pending')this.forget(e)
  }
  if(this.capped)this.pump()
 }
 private pump(){
  if(this.bytes>=this.budget){
   for(const e of this.byName.values()){
    if(this.bytes<this.budget*.8)break
    if(!e.refs&&e.status!=='loading')this.forget(e)
   }
  }
  this.capped=this.bytes>=this.budget&&this.pending.size>0
  while(this.active<4&&!this.capped&&this.pending.size){
   const nearest=Math.min(...this.pending.keys())
   const next=this.pending.get(nearest)!.values().next().value!
   this.dequeue(next);next.status='loading';this.active++
   void this.load(next,this.pool)
  }
 }
 private send(){
  clearTimeout(this.timer);this.timer=0
  const list=this.changed;this.changed=[]
  this.onLoaded(list)
 }
 private async load(e:Entry,pool:ModelBatches){
  try{
   const [raw,biome]=e.wanted.split('\n')
   const model=await invoke<Model&{geometry?:string}>('blockModel',{state:raw,compact:true})
   if(pool!==this.pool)return
   if(model.invisible){e.status='empty';this.invisible++}
   else{
    if(model.geometry)model.parts=JSON.parse(model.geometry)
    if(!model.parts.length)throw Error('没有可用的静态模型')
    const asset=await pool.read(raw,model,biome)
    if(pool!==this.pool){pool.release(asset.parts);return}
    e.asset=asset;e.status='ready'
    this.storage+=asset.bytes;this.count++
    if(asset.untextured)this.untextured++
   }
  }catch{
   if(pool!==this.pool)return
   e.status='failed';this.failed++
  }
  for(const state of e.states)this.changed.push({state,index:e.index,cost:e.asset?.cost??0})
  this.active--
  this.pump()
  if(!this.active)this.send()
  else if(!this.timer)this.timer=window.setTimeout(()=>this.send(),125)
 }
 // One neutral instanced draw stands in for all unresolved states of a
 // chunk. The real geometry replaces it in-place as the local JARs decode.
 build(mods:ModLayer[],cx:number,cz:number,edges?:Edges){
  const full:Layer[]=[],details:Layer[]=[],waiting:ModLayer[]=[]
  let triangles=0,limited=0
  for(const layer of mods){
   const e=this.byState.get(modelKey(layer))
   if(e?.status==='empty')continue
   const a=e?.asset
   if(!a||!e){waiting.push({...layer});continue}
   const n=layer.points.length/3
   if(a.glassCube||a.fluidCube){
    // A glass block or a water surface must not occlude its solid neighbour.
    details.push({id:e.index,points:layer.points,masks:seamMasks(layer,edges)})
   }else if(a.opaqueCube){
    full.push({id:e.index,points:layer.points,masks:layer.masks})
   }else{
    // Protect against a tile packed with high-poly decorations.
    const cost=n*a.cost
    if(triangles+cost>240000){waiting.push({...layer});limited+=n;continue}
    triangles+=cost
    details.push({id:e.index,points:layer.points})
   }
  }
  // Apply the same occlusion to temporary voxels so a buried palette
  // does not allocate an instance matrix for every underground block.
  exposed([...full,...waiting])
  const list=this.instances(full.concat(details),cx,cz)
  const proxy=waiting.length?fallback(waiting,cx,cz):undefined
  if(proxy)list.push(proxy)
  return {list,limited}
 }
 instances(layers:Layer[],cx:number,cz:number){
  const list:Instance[]=[],m=new T.Matrix4(),imported:Layer[]=[]
  for(const layer of layers){
   const {id,points}=layer
   if(id>=FIRST_MODEL){imported.push(layer);continue}
   const p=architecturalPart(id)
   if(!p)continue
   const mesh=new T.InstancedMesh(p.geometry,p.material,points.length/3)
   for(let i=0;i<points.length;i+=3)mesh.setMatrixAt(i/3,m.makeTranslation(points[i],points[i+1],points[i+2]))
   mesh.castShadow=id<FIRST_PANE;mesh.receiveShadow=id<FIRST_PANE
   mesh.position.set(cx*16,0,cz*16)
   mesh.computeBoundingSphere()
   list.push(mesh)
  }
  if(this.enabled&&imported.length)list.push(...this.pool.instances(imported,cx,cz,id=>this.byID.get(id)?.asset?.parts))
  return list
 }
}
