import * as T from 'three'
import {Decorations,type Instance,type ModLayer} from './decorations'
import {indexEdges,type EdgeIndex} from './model-edges'
import {bounds,center,hit,touches,pt,key,limit,initialView,type Item,type Chunk,type World,type View,type Project,type Point,type Bounds} from './model'
import {invoke,readChunks,$,errorText} from './api'
import {indexHistory,restorePreview} from './baseline'
import {changedTiles} from './dirty'
import {SurfaceAtlas} from './atlas'
import {RegionIndex} from './regions'
import {terrainHeight} from './model'
import {sceneDelta,SceneIndex} from './spatial'
type Tile={cx:number,cz:number,version:number,top:Int16Array,heights:Int16Array,rgb:Uint32Array,partial:boolean,empty:boolean,detail:boolean,native:boolean,canvas:HTMLCanvasElement,mesh?:T.Mesh,bytes:number,extras?:Instance[],
 mods?:ModLayer[],models?:Instance[],limited?:number,edges?:EdgeIndex}
type Task={cx:number,cz:number,id:string,v:number,dist:number,detail:boolean}
const sq=(v:number)=>v*v
export class Viewport{
 index=new SceneIndex()
 history=indexHistory([])
 decorations=new Decorations()
 private refreshModels=new Set<Tile>()
 private modelSession=0
 private indexing=false
 vanillaCount=0
 get modelsWorking(){return this.indexing||this.decorations.working||!!this.refreshModels.size}
 limited=0
 private hidden=new Set<string>()
 original=false
 readChunks(coords:import('../world/index.cjs').Coord[],detail:boolean){
  return this.world?readChunks(this.world,coords,detail):Promise.resolve(coords.map(()=>null))
 }
 restore(c:Chunk){
  if(this.world&&!this.original)restorePreview(c,this.history.get(key(c.cx,c.cz)),this.hidden,this.project.zones,this.world.minY)
 }
 view=initialView()
 world?:World
 project!:Project
 tiles=new Map<string,Tile>()
 regions=new RegionIndex()
 // A bounded sample of palettes already read for rendering. No extra chunk IO.
 readonly observedMods=new Map<string,string>()
 private observePalette(chunk:Chunk){
  for(const state of chunk.palette){
   if(this.observedMods.size>=512)break
   if(state.startsWith('minecraft:'))continue
   const bracket=state.indexOf('['),id=bracket<0?state:state.slice(0,bracket)
   if(!this.observedMods.has(id))this.observedMods.set(id,state)
  }
 }
 private atlas=new SurfaceAtlas()
 masks=new Map<string,HTMLCanvasElement|null>()
 queue:Task[]=[]
 pending=new Map<string,number>()
 stamps=new Map<string,number>()
 epoch=1;last=0;bytes=0;active=0;rendered=0;calls=0;rust=false;failures=0
 workers:Worker[]=[]
 dispatch=0;processing=0;masking=false
 onError=(s:string)=>{};onProgress=()=>{};overlay=(ctx:CanvasRenderingContext2D)=>{}
 canvas=$<HTMLCanvasElement>('map')
 layer=$<HTMLCanvasElement>('layer')
 scene=new T.Scene()
 private orbit=new T.OrthographicCamera(-1,1,1,-1,.1,1000)
 private walk=new T.PerspectiveCamera(68,1,.08,380)
 camera:T.Camera=this.orbit
 gpu?:T.WebGLRenderer
 material=new T.MeshLambertMaterial({vertexColors:true,side:T.FrontSide})
 sun=new T.DirectionalLight(0xfff1d8,2.28)
 ray=new T.Raycaster()
 dirty=true;fetch=true
 W=1;H=1;dpr=1
 private visible=new Set<string>()
 private targets=new Map<string,Task>()
 private frameId=0
 private v3=new T.Vector3()
 constructor(){
  for(let i=0;i<2;i++){
   const w=new Worker('render-worker.js')
   w.onmessage=({data})=>{this.processing--;this.receive(data)}
   w.onerror=e=>this.onError(e.message)
   this.workers.push(w)
  }
  try{
   const gpu=this.gpu=new T.WebGLRenderer({canvas:$<HTMLCanvasElement>('gl'),antialias:true,alpha:false,powerPreference:'high-performance'})
   gpu.setClearColor(0xb7ced8);gpu.shadowMap.enabled=true;gpu.shadowMap.type=T.PCFSoftShadowMap
   gpu.shadowMap.autoUpdate=false
   const sun=this.sun
   sun.castShadow=true;sun.shadow.mapSize.set(2048,2048)
   Object.assign(sun.shadow.camera,{left:-85,right:85,top:85,bottom:-85,near:5,far:420})
   sun.shadow.normalBias=.06;sun.shadow.bias=-.00025
   this.scene.add(sun,sun.target,new T.HemisphereLight(0xe4f4ff,0xe8c59b,1.85))
   this.scene.background=new T.Color(0xbdd6e1)
  }catch{this.view.mode='map'}
  this.decorations.onLoaded=definitions=>{
   const names=new Set(definitions.map(d=>d.state))
   for(const t of this.tiles.values()){
    if(t.models&&t.mods?.some(m=>names.has(m.state)))this.refreshModels.add(t)
   }
   this.invalidate(false,this.refreshModels.size>0)
  }
  new ResizeObserver(()=>this.resize()).observe($('stage'))
 }
 resize(){
  this.W=$('stage').clientWidth;this.H=$('stage').clientHeight
  this.dpr=Math.min(1.6,devicePixelRatio)
  for(const c of [this.canvas,this.layer]){
   c.width=Math.floor(this.W*this.dpr);c.height=Math.floor(this.H*this.dpr)
  }
  this.gpu?.setPixelRatio(this.dpr);this.gpu?.setSize(this.W,this.H,false)
  this.invalidate()
 }
 invalidate(refresh=true,base=true){
  if(base)this.dirty=true
  if(refresh)this.fetch=true
  if(!this.frameId)this.frameId=requestAnimationFrame(()=>{this.frameId=0;this.draw()})
 }
 draw(){
  if(!this.project||this.W<2||this.H<2)return
  const redraw=this.dirty
  this.dirty=false
  if(!this.gpu)this.view.mode='map'
  const map=this.view.mode==='map'
  this.canvas.hidden=!map;$('gl').hidden=map
  if(!map&&redraw)this.setupCamera()
  if(this.fetch){this.fetch=false;this.plan()}
  if(!map&&redraw&&this.refreshModels.size)this.flushModels()
  if(map&&redraw)this.drawMap()
  else if(!map&&redraw&&this.gpu){
   // A directional shadow map is in world space. Reuse it while looking
   // around. Recenter on longer moves and refresh after scene changes.
   const aim=this.sun.target.position
   const moved=this.shadowCenter.distanceToSquared(aim)>=12*12
   const now=performance.now()
   if(moved||this.lastShadow<0||this.lastShadow!==this.calls&&now>=this.nextShadow){
    clearTimeout(this.shadowTimer);this.shadowTimer=0
    this.gpu.shadowMap.needsUpdate=true
    this.shadowCenter.copy(aim)
    this.lastShadow=this.calls
    this.nextShadow=now+250
   }else if(this.lastShadow!==this.calls&&!this.shadowTimer){
    // Always upload the last edits, even if movement stops between passes.
    this.shadowTimer=window.setTimeout(()=>{this.shadowTimer=0;this.invalidate(false)},this.nextShadow-now)
   }
   this.gpu.render(this.scene,this.camera)
  }
  const g=this.layer.getContext('2d')!
  g.setTransform(this.dpr,0,0,this.dpr,0,0);g.clearRect(0,0,this.W,this.H);this.overlay(g)
  this.rendered++;this.onProgress()
 }
 private lastShadow=-1
 private nextShadow=0
 private shadowTimer=0
 private shadowCenter=new T.Vector3()
 private setupCamera(){
  const {x,y,z,pitch,angle,mode,zoom}=this.view
  const w=this.W/(2*zoom),h=this.H/(2*zoom)
  const aim=new T.Vector3(x,y+1,z)
  const dir=new T.Vector3(Math.sin(angle)*Math.cos(pitch),Math.sin(pitch),Math.cos(angle)*Math.cos(pitch))
  if(mode==='walk'){
   const cam=this.walk
   if(cam.aspect!==this.W/this.H){cam.aspect=this.W/this.H;cam.updateProjectionMatrix()}
   cam.position.set(x,y,z);cam.lookAt(cam.position.clone().sub(dir));this.camera=cam
  }else{
   const cam=this.orbit
   if(cam.right!==w||cam.top!==h){
    cam.left=-w;cam.right=w;cam.top=h;cam.bottom=-h;cam.updateProjectionMatrix()
   }
   cam.position.copy(aim).addScaledVector(dir,420);cam.lookAt(aim);this.camera=cam
  }
  this.camera.updateMatrixWorld()
  this.sun.target.position.copy(aim);this.sun.position.copy(aim).add(new T.Vector3(-74,135,76))
 }
 screen(x:number,y:number,z:number){
  const v=this.view
  if(v.mode==='map')return {x:(x-v.x)*v.zoom+this.W/2,y:(z-v.z)*v.zoom+this.H/2}
  const p=this.v3.set(x,y,z).project(this.camera)
  return {x:(p.x+1)*this.W/2,y:(1-p.y)*this.H/2}
 }
 unproject(sx:number,sy:number,ground=this.view.y){
  const v=this.view
  if(v.mode==='map')return {x:(sx-this.W/2)/v.zoom+v.x,z:(sy-this.H/2)/v.zoom+v.z}
  this.ray.setFromCamera(new T.Vector2(sx/this.W*2-1,1-sy/this.H*2),this.camera)
  const out=this.ray.ray.intersectPlane(new T.Plane(new T.Vector3(0,1,0),-ground-1),this.v3)
  return out?{x:out.x,z:out.z}:{x:v.x,z:v.z}
 }
 at(x:number,z:number,raw=true):number|undefined{
  if(raw&&!this.original){
   const terrain=this.designHeight(x,z)
   if(terrain!==undefined)return terrain
  }
  if(!this.world&&raw)return this.project.ground
  const tile=this.tiles.get(key(Math.floor(x/16),Math.floor(z/16)))
  if(!tile||tile.empty&&raw||tile.partial)return
  const y=(raw?tile.heights:tile.top)[(Math.floor(z)&15)*16+(Math.floor(x)&15)]
  return y< -3000?undefined:y
 }
 designHeight(x:number,z:number){
  x=Math.floor(x);z=Math.floor(z)
  const items=this.index.query({minX:x,maxX:x,minZ:z,maxZ:z})
  for(let i=items.length-1;i>=0;i--){
   const item=items[i]
   if(item.kind!=='terrain'||item.hidden)continue
   const top=terrainHeight(item,x,z)
   if(!this.project.zones.some(b=>hit(b,x,z)&&top>=b.minY&&top<=b.maxY))return top
  }
 }
 pick(x:number,y:number,surface=false,adjacent=false){
  if(surface&&this.view.mode!=='map'){
   this.ray.setFromCamera(new T.Vector2(x/this.W*2-1,1-y/this.H*2),this.camera)
   const mesh:T.Mesh[]=[]
   this.tiles.forEach(t=>{
    if(t.mesh?.visible)mesh.push(t.mesh)
    if(t.extras)for(const e of t.extras)if(e.visible)mesh.push(e)
    if(t.models)for(const e of t.models)mesh.push(e)
   })
   const h=this.ray.intersectObjects(mesh,false)[0]
   if(h?.instanceId!==undefined&&h.object instanceof T.InstancedMesh){
    const m=new T.Matrix4()
    if(h.object.userData.anchor&&h.faceIndex!=null)h.object.userData.anchor(h.faceIndex,m)
    else h.object.getMatrixAt(h.instanceId,m)
    const p=new T.Vector3().setFromMatrixPosition(m).add(h.object.position)
    return pt(p.x,p.y+Number(adjacent),p.z)
   }
   if(h?.face){const p=h.point.addScaledVector(h.face.normal,adjacent?.01:-.01);return pt(p.x,p.y,p.z)}
  }
  const p=this.unproject(x,y)
  return pt(p.x,(this.at(p.x,p.z,!surface)??this.view.y)+Number(adjacent),p.z)
 }
 focus(b:Bounds){
  const p=center(b)
  this.view.x=p.x;this.view.z=p.z;this.view.y=p.y
  this.view.zoom=limit(Math.min(this.W/(b.maxX-b.minX+16),this.H/(b.maxZ-b.minZ+20))*.84,.05,30)
  if(this.view.mode==='walk'||this.view.zoom<4)this.view.mode='map'
  const high=Math.min(b.maxY,this.view.cut??b.maxY)-b.minY+1
  if(this.view.mode==='3d'&&high>16){
   // Centre taller buildings vertically, including the roof, with UI clearance.
   const c=Math.abs(Math.cos(this.view.angle)),s=Math.abs(Math.sin(this.view.angle))
   const w=b.maxX-b.minX+1,d=b.maxZ-b.minZ+1,t=this.view.pitch
   const scale=Math.min((this.W-90)/(w*c+d*s+4),(this.H-134)/(Math.sin(t)*(w*s+d*c)+Math.cos(t)*high+4))
   if(scale>=4){this.view.y=b.minY+(high-2)*.5;this.view.zoom=Math.min(30,scale)}
   else this.view.mode='map'
  }
  this.invalidate()
 }
 setDecorations(enabled:boolean,refresh=true){
  const session=++this.modelSession
  this.indexing=enabled;this.vanillaCount=0
  const apply=(vanilla:string[])=>{
   if(session!==this.modelSession)return
   this.indexing=false;this.vanillaCount=vanilla.length
   for(const w of this.workers)w.postMessage({type:'decorations',enabled,vanilla})
   if(refresh)this.update(this.project,true)
  }
  if(!enabled){this.decorations.reset();apply([]);return}
  this.decorations.start(this.project.catalog?.blocks,this.project.catalog?.hints)
  // Only route states actually present in the approved local resource files
  // to the model renderer. Mod-only projects retain the cheap terrain mesh.
  void invoke<string[]>('modelIndex').then(apply,e=>{
   if(session===this.modelSession){this.onError(errorText(e));apply([])}
  })
 }
 setProject(p:Project,w?:World,view?:View){
  if(this.decorations.enabled&&(this.project!==p||this.world?.serial!==w?.serial))this.setDecorations(false,false)
  this.observedMods.clear()
  this.original=false;this.world=w;this.regions=new RegionIndex(w?.regions);this.masks.clear();this.atlas.clear();this.failures=0
  if(view)this.view={...view}
  this.update(p,true)
 }
 update(p:Project,all=false){
  const prev=this.project;this.project=p
  const patch=sceneDelta(prev?.objects,p.objects)
  if(prev?.patches!==p.patches){this.history=indexHistory(p.patches);all=true}
  if(prev?.objects!==p.objects){
   const hidden=new Set(p.objects.filter(o=>o.hidden).map(o=>o.id))
   if(this.history.size&&(hidden.size!==this.hidden.size||[...hidden].some(id=>!this.hidden.has(id))))all=true
   this.hidden=hidden
  }
  this.index.replace(p.objects)
  all=all||!prev||prev.zones!==p.zones||prev.ground!==p.ground
  if(all){
   this.epoch++;this.stamps.clear()
   this.lastShadow=-1
   for(const t of this.tiles.values())this.drop(t)
  }else{
   if(prev.objects===p.objects){this.invalidate(false);return}
   const changed=changedTiles(prev.objects,p.objects)
   const idSet=new Set([...this.tiles.keys(),...this.pending.keys()])
   const mark=++this.last+10000000
   for(const id of idSet){
    const [x,z]=id.split(',').map(Number)
    if(changed(x,z))this.stamps.set(id,mark)
   }
  }
  for(const w of this.workers)w.postMessage({type:'scene',patch,original:this.original,zones:p.zones,ground:p.ground,cut:this.view.cut})
  this.invalidate()
 }
 drop(t:Tile){
  this.detachModels(t)
  if(t.mesh){this.scene.remove(t.mesh);t.mesh.geometry.dispose()}
  if(t.extras)for(const m of t.extras){this.scene.remove(m);m.dispose()}
  this.bytes-=t.bytes;this.tiles.delete(key(t.cx,t.cz))
 }
 private attachModels(t:Tile,dist:number){
  if(!t.mods?.length||t.models||!this.decorations.enabled)return
  t.models=[]
  this.decorations.request(t.mods.map(m=>m.state),dist)
  this.refreshModels.add(t)
  this.refreshSeams(t)
 }
 private neighbours({cx,cz}:Tile){
  return [this.tiles.get(key(cx-1,cz)),this.tiles.get(key(cx+1,cz)),
   this.tiles.get(key(cx,cz-1)),this.tiles.get(key(cx,cz+1))]
 }
 private refreshSeams(t:Tile){
  if(t.edges)for(const n of this.neighbours(t))if(n?.models&&n.edges)this.refreshModels.add(n)
 }
 private removeModels(t:Tile){
  for(const m of t.models!){
   const bytes=m.userData.bytes??m.count*64
   this.bytes-=bytes;t.bytes-=bytes
   this.scene.remove(m);m.dispose()
  }
  this.limited-=t.limited??0;t.limited=0
 }
 private detachModels(t:Tile){
  if(!t.models)return
  this.refreshModels.delete(t)
  this.removeModels(t)
  t.models=undefined
  this.refreshSeams(t)
  this.decorations.release(t.mods!.map(m=>m.state))
 }
 private flushModels(){
  // Bound main-thread uploads per frame, even after many models finish
  // together. These replacements never invalidate the terrain or the map.
  const end=performance.now()+4
  for(const t of this.refreshModels){
   this.refreshModels.delete(t)
   const edges=t.edges?this.neighbours(t).map(n=>n?.models?n.edges:undefined):undefined
   const {list,limited}=this.decorations.build(t.mods!,t.cx,t.cz,edges)
   this.removeModels(t)
   t.models=list;t.limited=limited;this.limited+=limited
   for(const m of list){
    const bytes=m.userData.bytes??m.count*64
    this.scene.add(m);this.bytes+=bytes;t.bytes+=bytes
   }
   this.calls++
   if(performance.now()>end)break
  }
  if(this.refreshModels.size)this.invalidate(false)
 }
 private plan(){
  const {x,z,mode,zoom}=this.view,three=mode!=='map'
  const overview=!three&&zoom<.5
  const midX=Math.floor(x/16),midZ=Math.floor(z/16)
  const wx=mode==='walk'?7:Math.min(three?13:20,Math.ceil(this.W/(32*zoom))+1)
  const wz=mode==='walk'?7:Math.min(three?13:20,Math.ceil(this.H/(32*zoom))+1)
  const r=Math.min(15,Math.ceil(Math.hypot(wx,wz)*1.35)+2)
  // Saved flat panoramas can span two adjacent 31-chunk windows. Keep
  // the 31-row depth and cap the total at 61 × 31 tiles. Linked worlds,
  // street-level walks and regular interactive zooms retain their limits.
  const wide=mode==='3d'&&!this.world&&this.W/zoom>448
  const rx=wide?Math.min(30,Math.ceil(this.W/(32*zoom))+1):three?r:wx
  const rz=three?r:wz
  const list:Task[]=[]
  // Account for the vertical distance from a high-rise focus to the flat
  // ground. Culling only at the camera target leaves gaps along the top.
  const northMargin=this.world?16:16+Math.max(0,this.view.y-this.project.ground)*Math.cos(this.view.pitch)
  this.targets.clear()
  if(!overview)for(let cz=midZ-rz;cz<=midZ+rz;cz++)for(let cx=midX-rx;cx<=midX+rx;cx++){
   const id=key(cx,cz)
   const dist=sq(cx-midX)+sq(cz-midZ)
   if(three&&mode!=='walk'){
    const p=this.screen(cx*16+8,this.view.y,cz*16+8)
    if(p.x< -16*zoom||p.x>this.W+16*zoom||p.y< -northMargin*zoom||p.y>this.H+42*zoom)continue
   }
   if(mode==='walk'&&dist>81)continue
   const task={cx,cz,id,dist,detail:three||this.view.cut!==null,v:this.stamps.get(id)??this.epoch}
   this.targets.set(id,task)
   const t=this.tiles.get(id)
   if((t&&t.version===task.v&&(!task.detail||t.detail))||this.pending.has(id))continue
   list.push(task)
  }
  this.visible=new Set(this.targets.keys())
  for(const [id,t] of this.tiles){
   const show=three&&this.visible.has(id)
   if(three&&(t.mesh&&t.mesh.visible!==show||t.extras?.length&&t.extras[0].visible!==show||!show&&t.models?.length))this.calls++
   if(t.mesh)t.mesh.visible=show
   if(t.extras)for(const m of t.extras)m.visible=show
   if(show)this.attachModels(t,this.targets.get(id)!.dist)
   else this.detachModels(t)
  }
  this.queue=list.sort((a,b)=>a.dist-b.dist)
  this.prune()
  this.pump()
  if(this.world&&!three)this.planMasks()
 }
 private prune(){
  if(this.bytes<148*1048576&&this.tiles.size<1900)return
  for(const [id,t] of this.tiles){
   if(!this.visible.has(id)){this.drop(t);if(!this.pending.has(id))this.stamps.delete(id)}
   if(this.bytes<116*1048576&&this.tiles.size<1450)break
  }
 }
 private planMasks(){
  if(!this.world||this.masking||this.view.zoom<.0625||this.view.zoom>3)return
  const w=this.world,coords=this.regions.nextMasks(this.view,this.W,this.H,this.masks)
  if(!coords.length)return
  this.masking=true
  invoke('masks',{serial:w.serial,coords}).then((arr:Uint8Array[])=>{
   if(w!==this.world)return
   arr.forEach((m,i)=>{
    const id=key(coords[i][0],coords[i][1])
    if(!m){this.masks.set(id,null);return}
    const c=document.createElement('canvas');c.width=32;c.height=32
    const g=c.getContext('2d')!
    g.fillStyle='#435c59'
    for(let j=0;j<1024;j++)if(m[j]===1)g.fillRect(j%32,j>>5,1,1)
    g.fillStyle='#9a534a'
    for(let j=0;j<1024;j++)if(m[j]===2)g.fillRect(j%32,j>>5,1,1)
    this.masks.set(id,c)
   })
   this.invalidate(false)
  }).catch(()=>{if(w===this.world)coords.forEach(([x,z])=>this.masks.set(key(x,z),null))}).finally(()=>{this.masking=false;if(this.view.mode==='map')this.planMasks()})
 }
 private pump(){
  while(this.queue.length&&this.active<2&&this.processing<16){
   const tasks=this.queue.splice(0,this.world?8:12)
   tasks.forEach(t=>this.pending.set(t.id,t.v))
   this.active++
   void this.request(tasks,this.world).finally(()=>{this.active--;this.pump()})
  }
 }
 private async request(tasks:Task[],w:World|undefined){
  const ask=w?tasks.filter(t=>this.regions.has(key(t.cx>>5,t.cz>>5))):[]
  let chunks:(Chunk|null|{error:string})[]=[]
  try{
   if(w&&ask.length){
    // A surface raster is sufficient away from edits. Excavating terrain,
    // removing a block or slicing a floor needs the original layers below.
    const detailed=tasks[0].detail||ask.some(t=>this.history.has(t.id))||ask.some(({cx,cz})=>this.index.query({minX:cx*16,maxX:cx*16+15,minZ:cz*16,maxZ:cz*16+15}).some(o=>!o.hidden))
    chunks=await readChunks(w,ask.map(t=>[t.cx,t.cz]),detailed)
   }
  }catch(e){
   if(w===this.world)this.onError(errorText(e))
   chunks=ask.map(()=>({error:errorText(e)}))
  }
  tasks.forEach(t=>{
   const {cx,cz,id,v}=t
   const goal=this.targets.get(id)
   if(w!==this.world||!goal||goal.v!==v){
    this.pending.delete(id)
    if(!goal&&!this.tiles.has(id))this.stamps.delete(id)
    if(goal)this.invalidate()
    return
   }
   const c=chunks[ask.indexOf(t)]??null
   const bad=c&&'error'in c
   if(bad&&++this.failures===1)this.onError('部分区块无法读取，已跳过。'+c.error)
   this.processing++
   if(c&&!bad){this.observePalette(c);this.atlas.remember(c);this.restore(c)}
   const buffers:Transferable[]=c&&!bad?[c.top.buffer,c.heights.buffer,c.colors.buffer,...(c.sections||[]).map(s=>s.blocks.buffer)] as Transferable[]:[]
   this.workers[this.dispatch++%2].postMessage({cx,cz,version:v,chunk:bad?null:c,empty:!!w&&(!c||!!bad),mesh:t.detail},[...new Set(buffers)])
  })
 }
 private receive(data:any){
  const id=key(data.cx,data.cz)
  this.pending.delete(id)
  const goal=this.targets.get(id)
  if(!goal||goal.v!==data.version||goal.detail&&!data.detail&&!data.error){
   if(!goal&&!this.tiles.has(id))this.stamps.delete(id)
   if(goal)this.invalidate()
   this.pump();return
  }
  const old=this.tiles.get(id)
  if(old)this.drop(old)
  if(data.error){this.failures++;this.onError(data.error);this.pump();return}
  const {indices,positions,normals,colors,layers,...rest}=data
  this.rust=data.native
  const tile:Tile={...rest,bytes:3200,canvas:this.paint(rest)}
  if(indices?.length){
   const geo=new T.BufferGeometry()
   geo.setAttribute('position',new T.BufferAttribute(positions,3));geo.setAttribute('color',new T.BufferAttribute(colors,3,true))
   geo.setAttribute('normal',new T.BufferAttribute(normals,3))
   geo.setIndex(new T.BufferAttribute(indices,1));geo.computeBoundingSphere()
   const m=tile.mesh=new T.Mesh(geo,this.material)
   m.castShadow=m.receiveShadow=true
   m.position.set(data.cx*16,0,data.cz*16)
   this.scene.add(m)
   tile.bytes+=positions.byteLength+colors.byteLength+normals.byteLength+indices.byteLength
  }
  if(layers?.length){
   tile.extras=this.decorations.instances(layers,tile.cx,tile.cz)
   for(const obj of tile.extras){obj.visible=goal.detail&&this.view.mode!=='map';this.scene.add(obj);tile.bytes+=obj.count*64}
  }
  this.tiles.set(id,tile);this.bytes+=tile.bytes;this.calls++
  if(tile.mods?.length){
   tile.edges=indexEdges(tile.mods)
   const bytes=tile.mods.reduce((n,m)=>n+m.points.byteLength+m.masks.byteLength+2*m.state.length+96,0)+(tile.edges?.size??0)*48
   tile.bytes+=bytes;this.bytes+=bytes
   if(this.view.mode!=='map')this.attachModels(tile,goal.dist)
  }
  this.invalidate(false);this.pump()
 }
 private paint(t:Tile){
  const c=document.createElement('canvas');c.width=c.height=16
  const ctx=c.getContext('2d')!,image=ctx.createImageData(16,16)
  for(let i=0;i<256;i++){
   const col=t.rgb[i]
   if(!col)continue
   const coef=i>=16?1+limit((t.top[i]-t.top[i-16])*.05,-.16,.12):1
   image.data[i*4]=(col>>16)*coef
   image.data[i*4+1]=((col>>8)&255)*coef
   image.data[i*4+2]=(col&255)*coef
   image.data[i*4+3]=t.partial?140:255
  }
  ctx.putImageData(image,0,0)
  return c
 }
 private drawMap(){
  const g=this.canvas.getContext('2d')!,v=this.view,m=v.zoom
  g.setTransform(this.dpr,0,0,this.dpr,0,0)
  g.fillStyle=this.world?'#1c292f':'#84ab65';g.fillRect(0,0,this.W,this.H)
  g.imageSmoothingEnabled=false
  if(this.world){
   const size=512*m,cell=16*m
   for(const [x,z] of this.regions.query(v,this.W,this.H)){
    const p=this.screen(x*512,0,z*512)
    if(p.x>this.W||p.y>this.H||p.x< -size||p.y< -size)continue
    const mask=this.masks.get(key(x,z))
    if(mask&&cell>=1)g.drawImage(mask,p.x,p.y,size+.1,size+.1)
    else{
     g.fillStyle=mask===null?'#684548':(x+z)%2?'#354a49':'#344645'
     g.fillRect(p.x,p.y,Math.max(1,size+.1),Math.max(1,size+.1))
    }
    if(m<=3&&size>=2&&v.cut===null){
     const overview=this.atlas.canvas(x,z)
     if(overview)g.drawImage(overview,p.x,p.y,size+.1,size+.1)
    }
   }
  }
  if(m<.5)return
  g.imageSmoothingEnabled=false
  for(const t of this.tiles.values()){
   const id=key(t.cx,t.cz)
   if(!this.visible.has(id)&&t.version!==(this.stamps.get(id)??this.epoch))continue
   const p=this.screen(t.cx*16,0,t.cz*16)
   if(p.x>this.W||p.y>this.H||p.x< -16*m||p.y< -16*m)continue
   g.drawImage(t.canvas,p.x,p.y,16*m+.06,16*m+.06)
  }
 }
}
