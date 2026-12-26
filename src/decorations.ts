import * as T from 'three'
import {batches,remove,texture,modelColor,previewState,type Model} from './model-view'
import {invoke} from './api'
import {architecturalPart} from './architecture-parts'
import {FIRST_PART,FIRST_PANE} from './architecture-models'
import {stateResolver,type BlockInfo} from './registry'

type Part=T.Mesh<T.BufferGeometry,T.MeshLambertMaterial>
export type Definition={state:string;index:number;cost:number}
type Asset={parts:Part[];bytes:number;cost:number;index:number}
type Entry={state:string;wanted:string}
export type Layer={id:number,points:Int16Array}
export type Instance=T.InstancedMesh<T.BufferGeometry,T.MeshLambertMaterial>
const MB=1048576
// Single viewport, single session. GPU resources are shared between chunks.
// No PNGs are persisted in a project or in an application cache.
export class Decorations{
 private pending:Entry[]=[]
 private resolve=(s:string)=>s
 private hints:Record<string,string>={}
 private seen=new Set<string>()
 private byName=new Map<string,Asset|null>()
 private loaded:Asset[]=[]
 private progress=false
 private version=0
 private timer=0
 private changed:Definition[]=[]
 bytes=0
 count=0
 failed=0
 untextured=0
 enabled=false
 capped=false
 onLoaded=(definitions:Definition[])=>{}
 get working(){return this.progress||this.pending.length>0||this.timer!==0}
 start(blocks:BlockInfo[]|undefined,hints:Record<string,string>={}){
  this.reset()
  this.resolve=stateResolver(blocks)
  this.hints=hints
  this.enabled=true
 }
 reset(){
  this.version++;this.enabled=false
  for(const a of this.loaded)a.parts.forEach(remove)
  this.pending=[];this.seen.clear();this.byName.clear();this.loaded=[]
  this.changed=[];this.bytes=this.count=this.failed=this.untextured=0;this.progress=false;this.capped=false
  this.hints={};this.resolve=s=>s;clearTimeout(this.timer);this.timer=0
 }
 request(states:string[]){
  if(!this.enabled)return
  for(const state of states){
   if(this.seen.has(state))continue
   if(this.seen.size>=160){this.capped=true;break}
   this.seen.add(state)
   try{
    const full=this.resolve(state)
    const wanted=previewState(full,this.hints)
    this.pending.push({state,wanted})
   }catch{this.failed++}
  }
  if(!this.progress&&this.pending.length)void this.load(this.version)
 }
 private send(){
  clearTimeout(this.timer);this.timer=0
  const list=this.changed;this.changed=[]
  this.onLoaded(list)
 }
 private async load(version:number){
  this.progress=true
  while(this.pending.length&&this.version===version){
   const {state,wanted}=this.pending.shift()!
   if(!this.byName.has(wanted)){
    if(this.loaded.length>=64||this.bytes>=40*MB){this.capped=true;continue}
    const asset=await this.read(wanted,version).catch(()=>null)
    if(version!==this.version){asset?.parts.forEach(remove);return}
    this.byName.set(wanted,asset)
    if(asset){
     this.bytes+=asset.bytes;this.loaded.push(asset);this.count++
     if(asset.parts.some(p=>!p.material.map))this.untextured++
    }
    else this.failed++
   }
   const m=this.byName.get(wanted)
   if(m)this.changed.push({state,index:m.index,cost:m.cost})
   if(!this.timer)this.timer=window.setTimeout(()=>this.send(),120)
  }
  if(version===this.version){this.progress=false;this.send()}
 }
 private async read(state:string,version:number):Promise<Asset|null>{
  const model=await invoke<Model>('blockModel',{state})
  if(this.version!==version||!model.parts.length)return null
  const groups=batches(model.parts)
  if(groups.size>12||[...groups.values()].some(q=>q.pos.length>81000))return null
  const parts:Part[]=[]
  let bytes=0,cost=0
  try{
   for(const [name,g] of groups){
    if(this.version!==version)throw Error('会话已切换')
    // Keep the geometry when a texture comes from an unavailable resource pack.
    const map=await texture(model.textures[name]).catch(()=>null)
    bytes+=(map?map.image.width*map.image.height*4:0)+g.pos.length*32/3
    cost+=g.pos.length/9
    const geo=new T.BufferGeometry()
    geo.setAttribute('position',new T.Float32BufferAttribute(g.pos,3))
    geo.setAttribute('uv',new T.Float32BufferAttribute(g.uv,2))
    geo.scale(1/16,1/16,1/16);geo.computeVertexNormals()
    geo.computeBoundingBox();geo.computeBoundingSphere()
    if(map){map.generateMipmaps=true;map.minFilter=T.NearestMipmapLinearFilter;map.needsUpdate=true}
    const mat=new T.MeshLambertMaterial({map,color:map?0xffffff:modelColor(state,name),side:T.DoubleSide,alphaTest:.28})
    parts.push(new T.Mesh(geo,mat))
    if(bytes>10*MB||bytes+this.bytes>40*MB||cost>9000)throw Error('几何或纹理预算不足')
   }
   return parts.length?{parts,bytes,cost:Math.max(cost,12),index:this.loaded.length+1}:null
  }catch{parts.forEach(remove);return null}
 }
 instances(layers:Layer[],cx:number,cz:number){
  const list:Instance[]=[],m=new T.Matrix4()
  for(const {id,points} of layers){
   const local=id>=FIRST_PART?architecturalPart(id):undefined
   const parts=local?[local]:this.enabled?this.loaded[id-1]?.parts:undefined
   if(!parts)continue
   for(const p of parts){
    const mesh=new T.InstancedMesh(p.geometry,p.material,points.length/3)
    for(let i=0;i<points.length;i+=3)mesh.setMatrixAt(i/3,m.makeTranslation(points[i],points[i+1],points[i+2]))
    mesh.castShadow=id<FIRST_PANE;mesh.receiveShadow=id<FIRST_PANE
    mesh.position.set(cx*16,0,cz*16)
    mesh.computeBoundingSphere()
    list.push(mesh)
   }
  }
  return list
 }
}
