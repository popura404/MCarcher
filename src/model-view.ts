import * as T from 'three'
import {invoke} from './api'
import {biomeColor} from './terrain/tint'
import {colorForBlock} from '../world/colors.cjs'
type Vector=[number,number,number]
type Face={texture:string;uv?:[number,number,number,number];rotation?:number;tintindex?:number}
type Part={x:number;y:number;uvlock:boolean;elements:{from:Vector;to:Vector;rotation?:{axis:'x'|'y'|'z',angle:number,origin:Vector,rescale?:boolean};faces:Record<string,Face>}[]}
export type Frame={x:number,y:number,width:number,height:number}
export type Model={parts:Part[],textures:Record<string,Uint8Array>,frames?:Record<string,Frame>,invisible?:boolean,warnings:string[]}
export type Batch={uv:number[];pos:number[];tints?:number[]}
const names=['north','south','east','west','up','down']
const rad=Math.PI/180
// A -90° X turn changes the face and the direction of its local UV axes.
// The following Y rotation only twists UVs on the resulting top/bottom.
const xFace=[5,4,2,3,0,1],xTurns=[2,0,1,3,2,0]
function lockedTurns(face:number,part:Part){
 let n=0
 for(let i=(part.x/90)&3;i>0;i--){
  n+=xTurns[face];face=xFace[face]
 }
 return (n+(face===4?1:face===5?-1:0)*part.y/90)&3
}
function pivot(origin:Vector,transform:T.Matrix4){
 const [x,y,z]=origin
 return new T.Matrix4().makeTranslation(x,y,z).multiply(transform).multiply(new T.Matrix4().makeTranslation(-x,-y,-z))
}
export function batches(parts:Part[]){
 const out=new Map<string,Batch>(),vertex=new T.Vector3()
 let count=0
 for(const part of parts){
  const full=pivot([8,8,8],new T.Matrix4().makeRotationY(-(part.y||0)*rad).multiply(new T.Matrix4().makeRotationX(-(part.x||0)*rad)))
  for(const box of part.elements){
   if(++count>6000)throw Error('模型过于复杂，已切换为方块预览')
   const m=full.clone(),r=box.rotation
   if(r){
    const angle=r.angle*rad
    const rotation=r.axis==='x'?new T.Matrix4().makeRotationX(angle):r.axis==='y'?new T.Matrix4().makeRotationY(angle):new T.Matrix4().makeRotationZ(angle)
    if(r.rescale){
     const f=1/Math.max(.1,Math.abs(Math.cos(angle)))
     rotation.scale(new T.Vector3(r.axis==='x'?1:f,r.axis==='y'?1:f,r.axis==='z'?1:f))
    }
    m.multiply(pivot(r.origin,rotation))
   }
   const [x,y,z]=box.from,[X,Y,Z]=box.to
   const corners=[
    [[X,Y,z],[x,Y,z],[x,y,z],[X,y,z]],
    [[x,Y,Z],[X,Y,Z],[X,y,Z],[x,y,Z]],
    [[X,Y,Z],[X,Y,z],[X,y,z],[X,y,Z]],
    [[x,Y,z],[x,Y,Z],[x,y,Z],[x,y,z]],
    [[x,Y,z],[X,Y,z],[X,Y,Z],[x,Y,Z]],
    [[x,y,Z],[X,y,Z],[X,y,z],[x,y,z]]
   ]
   const fallback=[[16-X,16-Y,16-x,16-y],[x,16-Y,X,16-y],[16-Z,16-Y,16-z,16-y],[z,16-Y,Z,16-y],[x,z,X,Z],[x,16-Z,X,16-z]]
   for(let i=0;i<6;i++){
    const face=box.faces[names[i]]
    if(!face)continue
    const id=face.texture||''
    if(!out.has(id))out.set(id,{pos:[],uv:[]})
    const batch=out.get(id)!
    if(face.tintindex!==undefined&&face.tintindex>=0)(batch.tints??=[])[batch.pos.length/18]=face.tintindex
    const [u,v,U,V]=face.uv??fallback[i]
    const uv=[[u,v],[U,v],[U,V],[u,V]]
    const turn=Math.round((face.rotation||0)/90)
    // Rotate the coordinates about the block centre, not the rectangle's
    // centre. This also keeps the texture aligned on partial slabs.
    if(part.uvlock)for(let n=lockedTurns(i,part);n>0;n--)for(const t of uv){
     const u=t[0];t[0]=16-t[1];t[1]=u
    }
    for(const j of [0,2,1,0,3,2]){
     vertex.fromArray(corners[i][j]).applyMatrix4(m)
     batch.pos.push(vertex.x,vertex.y,vertex.z)
     const t=uv[(j+turn)&3]
     batch.uv.push(t[0]/16,1-t[1]/16)
    }
   }
  }
 }
 return out
}
// Older JAR-only catalogs guessed an extra lower layer for a bare quarter
// slab. Never override explicit properties or a resolved Forge state.
export function previewState(state:string,hints:Record<string,string>){
 if(state.includes('['))return state
 const hint=hints[state]
 if(state.startsWith('yuushya:half_slab_')&&hint===state+'[other=bottom,type=bottom]'){
  return state+'[other=none,type=bottom]'
 }
 return hint||state
}
// Only the picker may retry an obsolete JAR hint. Never replace an explicit
// or registered state, or the intentionally blank half of a placed object.
export async function pickerModel(state:string,hints?:Record<string,string>){
 const requested=hints?previewState(state,hints):state
 const model=await invoke<Model>('blockModel',{state:requested})
 if(model.invisible&&requested!==state)return invoke<Model>('blockModel',{state})
 return model
}
export function modelColor(state:string,textureName:string){
 const block=/^minecraft:block\/([a-z0-9_]+)$/.exec(textureName)
 return colorForBlock(block?'minecraft:'+block[1]:state)
}
// Preserve literal texture colours on faces without tintindex. The standalone
// material picker has no map position and uses the plains preview.
export function vanillaTint(state:string,index?:number,biome?:string){
 if(index===undefined||index<0||!state.startsWith('minecraft:'))return 0xffffff
 const id=state.slice(10).split('[')[0]
 switch(id){
  case 'grass_block':case 'grass':case 'short_grass':case 'tall_grass':case 'fern':
  case 'large_fern':case 'potted_fern':case 'sugar_cane':return biome?biomeColor(biome,'grass'):0x91bd59
  case 'pink_petals':return index===1?biome?biomeColor(biome,'grass'):0x91bd59:0xffffff
  case 'oak_leaves':case 'dark_oak_leaves':case 'jungle_leaves':case 'acacia_leaves':
  case 'mangrove_leaves':case 'vine':return biome?biomeColor(biome,'foliage'):0x77ab2f
  case 'birch_leaves':return 0x80a755
  case 'spruce_leaves':return 0x619961
  case 'lily_pad':return 0x208030
  case 'water':case 'bubble_column':case 'water_cauldron':return biome?biomeColor(biome,'water'):0x3f76e4
  case 'attached_pumpkin_stem':case 'attached_melon_stem':return 0xe0c71c
  case 'pumpkin_stem':case 'melon_stem':{
   const age=Number(/\bage=([0-7])\b/.exec(state)?.[1]??0)
   return age*32<<16|(255-age*8)<<8|age*4
  }
  case 'redstone_wire':{
   const power=Math.min(15,Number(/\bpower=(\d+)\b/.exec(state)?.[1]??0))/15
   const r=power?power*.6+.4:.3,g=Math.max(0,power*power*.7-.5),b=Math.max(0,power*power*.6-.7)
   return Math.floor(255*r)<<16|Math.floor(255*g)<<8|Math.floor(255*b)
  }
  default:return 0xffffff
 }
}
export function imageAlpha(pixels:Uint8ClampedArray){
 let opaque=true
 for(let i=3;i<pixels.length;i+=4){
  const a=pixels[i]
  if(a!==255)opaque=false
  if(a>0&&a<255)return {opaque,blend:true}
 }
 return {opaque,blend:false}
}
export function bitmapAlpha(image:ImageBitmap){
 const {width:w,height:h}=image
 if(typeof document==='undefined'||w*h>1024*1024)return {opaque:false,blend:false}
 const canvas=document.createElement('canvas')
 canvas.width=w;canvas.height=h
 try{
  const g=canvas.getContext('2d',{willReadFrequently:true})!
  g.drawImage(image,0,0)
  return imageAlpha(g.getImageData(0,0,w,h).data)
 }finally{canvas.width=canvas.height=0}
}
export async function texture(bytes?:Uint8Array,frame?:Frame){
 if(!bytes?.byteLength)return null
 const png=new Blob([bytes as Uint8Array<ArrayBuffer>],{type:'image/png'})
 const options:ImageBitmapOptions={imageOrientation:'flipY',premultiplyAlpha:'none'}
 const bitmap=frame?await createImageBitmap(png,frame.x,frame.y,frame.width,frame.height,options):await createImageBitmap(png,options)
 const t=new T.Texture(bitmap)
 t.flipY=false;t.colorSpace=T.SRGBColorSpace
 t.minFilter=T.NearestFilter;t.magFilter=T.NearestFilter
 t.wrapS=t.wrapT=T.RepeatWrapping
 t.generateMipmaps=false;t.needsUpdate=true
 return t
}
let gpu:T.WebGLRenderer|undefined
export function remove(m:T.Mesh<T.BufferGeometry,T.MeshLambertMaterial>){
 m.geometry.dispose()
 const map=m.material.map
 if(map){map.image?.close?.();map.dispose()}
 m.material.dispose()
}
export function inspectModel(host:HTMLElement,status:HTMLElement){
 let seq=0
 let angle=.62,pitch=.39,zoom=1,radius=16,origin=new T.Vector3(8,8,8)
 const scene=new T.Scene(),camera=new T.OrthographicCamera(-20,20,20,-20,.05,20000)
 const sun=new T.DirectionalLight(0xfffbf6,2.15)
 sun.position.set(-25,48,38)
 scene.add(sun,new T.HemisphereLight(0xf3fbff,0xd3c3b6,1.95))
 const meshes:T.Mesh<T.BufferGeometry,T.MeshLambertMaterial>[]=[]
 const cleanup=()=>{
  for(const m of meshes){scene.remove(m);remove(m)}
  meshes.length=0
 }
 try{
  gpu??=new T.WebGLRenderer({alpha:true,antialias:true,powerPreference:'low-power'})
 }catch{status.textContent='WebGL 不可用';return {show:()=>{},dispose:()=>{}}}
 const renderer=gpu,canvas=renderer.domElement
 const reference=new T.Box3(new T.Vector3(),new T.Vector3(16,16,16))
 const cell=new T.Box3Helper(reference,0x76f4cc)
 cell.visible=false;cell.renderOrder=2
 const wire=cell.material as T.LineBasicMaterial
 wire.depthTest=false;wire.depthWrite=false;wire.transparent=true;wire.opacity=.82
 scene.add(cell)
 const measure=document.createElement('button'),extent=document.createElement('small')
 measure.type='button';measure.id='measureBlock';measure.textContent='一格参照';measure.setAttribute('aria-pressed','false')
 measure.title='显示实际放置位置的一格边界'
 extent.id='modelExtent';extent.title='静态模型外形尺寸，按 X、Y、Z 排列，碰撞范围以游戏为准'
 host.append(canvas,measure,extent)
 let lastBox:T.Box3|undefined
 const fit=()=>{
  if(!lastBox)return
  const box=lastBox.clone()
  if(cell.visible)box.union(reference)
  box.getCenter(origin)
  radius=Math.max(1,box.getSize(new T.Vector3()).length()*(cell.visible?.54:.46));zoom=1
 }
 const draw=()=>{
  const width=host.clientWidth,height=host.clientHeight
  if(!width||!height)return
  const dpi=Math.min(2,window.devicePixelRatio)
  if(renderer.getPixelRatio()!==dpi)renderer.setPixelRatio(dpi)
  if(canvas.width!==Math.floor(width*dpi)||canvas.height!==Math.floor(height*dpi))renderer.setSize(width,height,false)
  const unit=radius*1.09/zoom
  const a=Math.max(1,width/height)*unit,b=Math.max(1,height/width)*unit
  Object.assign(camera,{left:-a,right:a,top:b,bottom:-b})
  camera.position.set(Math.sin(angle)*Math.cos(pitch),Math.sin(pitch),Math.cos(angle)*Math.cos(pitch)).multiplyScalar(radius*4+10).add(origin)
  camera.lookAt(origin)
  camera.updateProjectionMatrix()
  renderer.render(scene,camera)
 }
 measure.onclick=()=>{
  cell.visible=!cell.visible;measure.setAttribute('aria-pressed',String(cell.visible));fit();draw()
 }
 const observer=new ResizeObserver(draw)
 observer.observe(host)
 canvas.onpointerdown=e=>canvas.setPointerCapture(e.pointerId)
 canvas.onpointermove=e=>{
  if(!canvas.hasPointerCapture(e.pointerId))return
  angle-=e.movementX*.01;pitch=Math.max(-1.5,Math.min(1.5,pitch+e.movementY*.009));draw()
 }
 canvas.onwheel=e=>{e.preventDefault();zoom=Math.min(4,Math.max(.5,zoom*Math.exp(-e.deltaY*.001)));draw()}
 canvas.ondblclick=()=>{angle=.62;pitch=.39;zoom=1;draw()}
 async function show(state:string,hints?:Record<string,string>){
  const ticket=++seq,alive=()=>seq===ticket&&host.isConnected
  extent.textContent='';status.textContent='正在读取本地资源…'
  const id=state.split('[')[0],mc=id.startsWith('minecraft:')
  const sceneItems:T.Mesh<T.BufferGeometry,T.MeshLambertMaterial>[]=[]
  let detail='',textured=0,missing=0
  try{
   const model=await pickerModel(state,hints)
   if(!alive())return
   if(model.invisible){
    cleanup();lastBox=reference;fit()
    status.textContent='占位状态 · 没有独立模型'
    status.title=model.warnings?.[0]||'此状态在本地资源中定义为空模型'
    draw();return
   }
   const groups=batches(model.parts)
   for(const [name,g] of groups){
    if(!alive()){sceneItems.forEach(remove);return}
    const map=await texture(model.textures[name],model.frames?.[name]).catch(()=>null)
    if(map)textured++;else missing++
    const geo=new T.BufferGeometry()
    geo.setAttribute('position',new T.Float32BufferAttribute(g.pos,3))
    geo.setAttribute('uv',new T.Float32BufferAttribute(g.uv,2));geo.computeVertexNormals()
    const tinted=!!(mc&&map&&g.tints)
    if(tinted){
     const colors=new Float32Array(g.pos.length),c=new T.Color()
     for(let offset=0;offset<g.pos.length;offset+=18){
      c.setHex(vanillaTint(state,g.tints![offset/18]))
      for(let v=offset;v<offset+18;v+=3)c.toArray(colors,v)
     }
     geo.setAttribute('color',new T.BufferAttribute(colors,3))
    }
    const blend=!!map&&bitmapAlpha(map.image).blend
    const mat=new T.MeshLambertMaterial({map,side:mc?T.FrontSide:T.DoubleSide,vertexColors:tinted,
     color:map?0xffffff:modelColor(state,name),transparent:blend,depthWrite:!blend,alphaTest:blend?.01:.22})
    sceneItems.push(new T.Mesh(geo,mat))
   }
   detail=model.warnings?.[0]||''
  }catch(e){detail=String((e as Error).message).slice(0,110)}
  if(!alive()){sceneItems.forEach(remove);return}
  cleanup()
  if(!sceneItems.length){
   const m=new T.Mesh(new T.BoxGeometry(16,16,16),new T.MeshLambertMaterial({color:colorForBlock(id)}))
   m.position.set(8,8,8);sceneItems.push(m)
  }
  const bbox=new T.Box3()
  for(const m of sceneItems){scene.add(m);meshes.push(m);bbox.expandByObject(m)}
  lastBox=bbox;fit()
  if(textured||missing)extent.textContent=bbox.getSize(new T.Vector3()).toArray().map(n=>Number((n/16).toFixed(2))).join(' × ')+' 格'
  status.textContent=missing?(textured?'部分纹理缺失':'本地模型 · 近似色（缺贴图）'):textured?'本地模型 · 拖动旋转':mc?'方块颜色示意':'简化预览 · 检查本地 JAR'
  status.title=detail||'滚轮缩放，双击复位'
  draw()
 }
 return {show,dispose:()=>{
  ++seq;observer.disconnect();cleanup();cell.dispose();renderer.renderLists.dispose()
  canvas.onpointerdown=canvas.onpointermove=canvas.onwheel=canvas.ondblclick=null
  canvas.remove()
 }}
}
