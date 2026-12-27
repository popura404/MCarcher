import * as T from 'three'
import {batches,bitmapAlpha,imageAlpha,modelColor,texture,vanillaTint,type Batch,type Model} from './model-view'

type Material=T.MeshLambertMaterial
type Part=T.Mesh<T.BufferGeometry,Material>
type Instance=T.InstancedMesh<T.BufferGeometry,Material>
type Layer={id:number;points:Int16Array;masks?:Uint8Array}
type Sprite={material:Material;opaque:boolean;x:number;y:number;w:number;h:number;dispose:()=>void}
type Entry={key:string;refs:number;ready:Promise<Sprite>;sprite?:Sprite}
type Owner={parts:Part[];entries:Entry[];refs:number;bytes:number;cached:boolean}
type Piece={part:Part;owner:Owner;points:Int16Array;masks?:Uint8Array;quads:number}
type Source={batch:Batch;sprite:Sprite;color?:T.Color}
function material(map:T.Texture|null,blend=false,vanilla=false){
 const mat=new T.MeshLambertMaterial({map,vertexColors:!map||vanilla,side:vanilla?T.FrontSide:T.DoubleSide,
  transparent:blend,depthWrite:!blend,alphaTest:blend?.01:.28})
 // At an MSAA boundary the pixel centre can be outside the triangle. Sample
 // a covered location so even a single-pixel face stays inside its sprite.
 if(map instanceof T.CanvasTexture)mat.onBeforeCompile=shader=>{
  const centroid=(chunk:string)=>chunk.replace('varying vec2 vMapUv;','centroid varying vec2 vMapUv;')
  shader.vertexShader=shader.vertexShader.replace('#include <uv_pars_vertex>',centroid(T.ShaderChunk.uv_pars_vertex))
  shader.fragmentShader=shader.fragmentShader.replace('#include <uv_pars_fragment>',centroid(T.ShaderChunk.uv_pars_fragment))
 }
 return mat
}
// Vanilla chains, bars and crossed plants supply both windings themselves,
// often with different UVs. Drawing each twice would overlap their cutouts.
// Clones borrow a page's map but keep material settings local to that page.
const fronts=new WeakMap<Material,Material>()
function front(base:Material){
 let single=fronts.get(base)
 if(!single){
  const mat=material(base.map,base.transparent,true)
  base.addEventListener('dispose',()=>{fronts.delete(base);mat.dispose()})
  fronts.set(base,single=mat)
 }
 return single
}

// Keep sprites aligned down to the last mip. WebGL2 immutable storage clamps
// sampling there, before an atlas mip could mix adjacent blocks' colours.
const SIZE=512,STEP=16,CELLS=SIZE/STEP
function surface(size:number){
 const canvas=document.createElement('canvas')
 canvas.width=canvas.height=size
 return canvas.getContext('2d',{willReadFrequently:true})!
}
class Page{
 private rows=new Uint32Array(CELLS)
 private levels:CanvasRenderingContext2D[]=[]
 private map:T.CanvasTexture
 private cutout:Material
 private glass:Material
 used=0
 bytes=0
 constructor(){
  for(let n=1;n<=STEP;n*=2){
   this.levels.push(surface(SIZE/n))
   this.bytes+=(SIZE/n)**2*4
  }
  const t=this.map=new T.CanvasTexture(this.levels[0].canvas)
  t.flipY=false;t.colorSpace=T.SRGBColorSpace
  t.generateMipmaps=false;t.minFilter=T.NearestMipmapLinearFilter;t.magFilter=T.NearestFilter
  t.mipmaps=this.levels.map(c=>c.canvas)
  this.cutout=material(t);this.glass=material(t,true)
 }
 place(bitmap:ImageBitmap,empty:()=>void):Sprite|undefined{
  const w=bitmap.width/STEP,h=bitmap.height/STEP
  for(let y=0;y<=CELLS-h;y++){
   let occupied=0
   for(let j=0;j<h;j++)occupied|=this.rows[y+j]
   for(let x=0;x<=CELLS-w;x++){
    const mask=((1<<w)-1)<<x
    if(occupied&mask)continue
    // The decoder already flipped Y; coordinates here start at UV (0,0).
    let source:CanvasImageSource=bitmap
    for(let i=0,n=STEP;i<this.levels.length;i++,n/=2){
     const g=this.levels[i]
     g.clearRect(x*n,y*n,w*n,h*n)
     if(i===0)g.drawImage(source,x*n,y*n)
     else g.drawImage(source,2*x*n,2*y*n,2*w*n,2*h*n,x*n,y*n,w*n,h*n)
     source=g.canvas
    }
    const {opaque,blend}=imageAlpha(this.levels[0].getImageData(x*STEP,y*STEP,bitmap.width,bitmap.height).data)
    this.map.needsUpdate=true
    for(let j=0;j<h;j++)this.rows[y+j]|=mask
    this.used++
    // Inset by 1/64 texel to avoid exact shared edges (constant UVs and
    // floating point rounding), without erasing the outer pixel in closeups.
    const inset=1/(64*SIZE)
    return {opaque,material:blend?this.glass:this.cutout,x:x/CELLS+inset,y:y/CELLS+inset,w:w/CELLS-2*inset,h:h/CELLS-2*inset,dispose:()=>{
     for(let j=0;j<h;j++)this.rows[y+j]&=~mask
     if(!--this.used)empty()
    }}
   }
  }
 }
 dispose(){
  this.cutout.dispose();this.glass.dispose();this.map.dispose()
  for(const g of this.levels)g.canvas.width=g.canvas.height=0
 }
}

const cornerMasks=[0x55,0xaa,0x33,0xcc,0x0f,0xf0]
// Each bit corresponds to one corner of the unit cube. Checking all four
// corners also excludes diagonals, slanted parts, half slabs and tiny decals.
function side(pos:number[],offset:number,height:number){
 let corners=0
 for(const i of [0,3,6,12]){
  let bit=0
  for(let j=0;j<3;j++){
   const v=pos[offset+i+j]
   if(Math.abs(v-(j===1?height:16))<1e-5)bit|=1<<j
   else if(Math.abs(v)>1e-5)return 0
  }
  corners|=1<<bit
 }
 return (1<<cornerMasks.indexOf(corners))&63
}

function allocate(quads:number,color:boolean){
 const pos=new Float32Array(quads*12),normal=new Int8Array(quads*12)
 const uv=new Float32Array(quads*8),rgb=color?new Uint8Array(quads*12):undefined
 const index=quads>16384?new Uint32Array(quads*6):new Uint16Array(quads*6)
 for(let i=0,v=0;i<index.length;i+=6,v+=4){
  index[i]=v;index[i+1]=v+1;index[i+2]=v+2;index[i+3]=v;index[i+4]=v+3;index[i+5]=v+1
 }
 const bytes=pos.byteLength+normal.byteLength+uv.byteLength+index.byteLength+(rgb?.byteLength||0)
 function finish(){
  const geo=new T.BufferGeometry()
  geo.setAttribute('position',new T.BufferAttribute(pos,3))
  geo.setAttribute('normal',new T.BufferAttribute(normal,3,true))
  geo.setAttribute('uv',new T.BufferAttribute(uv,2))
  if(rgb)geo.setAttribute('color',new T.BufferAttribute(rgb,3,true))
  geo.setIndex(new T.BufferAttribute(index,1))
  geo.computeBoundingBox();geo.computeBoundingSphere()
  return geo
 }
 return {pos,normal,uv,rgb,bytes,finish}
}

// Convert two non-indexed triangles to four vertices once, sharing the
// result between all instanced copies. Preserve the original face winding.
function makePart(mat:Material,sources:Source[],state:string,height:number,biome?:string){
 const count=sources.reduce((n,s)=>n+s.batch.pos.length/18,0)
 const data=allocate(count,mat.vertexColors),sides=height?new Uint8Array(count):undefined
 const a=new T.Vector3(),b=new T.Vector3(),c=new T.Vector3()
 const tint=new T.Color()
 let f=0,mask=0,covered=0,aligned=true
 for(const {batch:{pos,uv,tints},sprite,color} of sources){
  for(let i=0,k=0;i<pos.length;i+=18,k+=12,f++){
   if(sides){
    const bit=sides[f]=side(pos,i,height)
    if(!bit)aligned=false
    if(sprite.opaque)covered|=bit
    mask|=bit
   }
   const rgb=color??(data.rgb?tint.setHex(vanillaTint(state,tints?.[i/18],biome)):undefined)
   a.fromArray(pos,i);b.fromArray(pos,i+3);c.fromArray(pos,i+6)
   b.sub(a).cross(c.sub(a)).normalize().multiplyScalar(127).round()
   for(let j=0;j<4;j++){
    const t=j===3?4:j,v=4*f+j
    for(let axis=0;axis<3;axis++)data.pos[v*3+axis]=pos[i+t*3+axis]/16
    b.toArray(data.normal,v*3)
    data.uv[v*2]=sprite.x+sprite.w*uv[k+2*t]
    data.uv[v*2+1]=sprite.y+sprite.h*uv[k+2*t+1]
    if(rgb&&data.rgb){
     data.rgb[v*3]=Math.round(rgb.r*255)
     data.rgb[v*3+1]=Math.round(rgb.g*255)
     data.rgb[v*3+2]=Math.round(rgb.b*255)
    }
   }
  }
 }
 const part=new T.Mesh(data.finish(),mat)
 // The dirt side and its grass fringe share a direction, so one visible
 // mask bit can represent more than one quad in this material.
 let multiplicity:Uint16Array|undefined
 if(sides&&aligned&&count!==population[mask]){
  multiplicity=new Uint16Array(64)
  for(let m=0;m<64;m++)for(const bit of sides)if(m&bit)multiplicity[m]++
 }
 part.userData={sides,mask,count,multiplicity}
 return {part,bytes:data.bytes,mask,covered,aligned}
}

function instanced(piece:Piece){
 const {part,points}=piece
 const mesh=new T.InstancedMesh(part.geometry,part.material,points.length/3)
 const matrices=mesh.instanceMatrix.array
 for(let i=0,v=12;i<points.length;i+=3,v+=16){
  matrices[v]=points[i];matrices[v+1]=points[i+1];matrices[v+2]=points[i+2]
 }
 mesh.userData.bytes=mesh.count*64
 return mesh
}

const population=Uint8Array.from({length:64},(_,i)=>i.toString(2).replaceAll('0','').length)
function merged(pieces:Piece[]){
 const count=pieces.reduce((n,p)=>n+p.quads,0),material=pieces[0].part.material
 const anchors=new Int16Array(count*3)
 const {pos,uv,normal,rgb,bytes,finish}=allocate(count,material.vertexColors)
 let f=0
 for(const {part,points,masks} of pieces){
  const attrs=part.geometry.attributes
  const vertices=attrs.position.array,tex=attrs.uv.array,normals=attrs.normal.array,colors=attrs.color?.array
  const {sides,count}=part.userData
  for(let i=0;i<points.length;i+=3){
   const x=points[i],y=points[i+1],z=points[i+2]
   const mask=masks?.[i/3]
   for(let face=0;face<count;face++){
    if(mask!==undefined&&!(mask&sides[face]))continue
    anchors[f*3]=x;anchors[f*3+1]=y;anchors[f*3+2]=z
    for(let j=0;j<12;j+=3){
     const target=f*12+j,source=face*12+j
     pos[target]=vertices[source]+x
     pos[target+1]=vertices[source+1]+y
     pos[target+2]=vertices[source+2]+z
     normal[target]=normals[source]
     normal[target+1]=normals[source+1]
     normal[target+2]=normals[source+2]
     if(rgb){
      rgb[target]=colors[source]
      rgb[target+1]=colors[source+1]
      rgb[target+2]=colors[source+2]
     }
    }
    for(let j=0;j<8;j++)uv[f*8+j]=tex[face*8+j]
    f++
   }
  }
 }
 const mesh=new T.InstancedMesh(finish(),material,1)
 mesh.userData.bytes=bytes+anchors.byteLength+64
 mesh.userData.anchor=(face:number,m:T.Matrix4)=>{
  const i=(face>>1)*3
  return m.makeTranslation(anchors[i],anchors[i+1],anchors[i+2])
 }
 mesh.addEventListener('dispose',()=>mesh.geometry.dispose())
 return mesh
}

export class ModelBatches{
 private pages=new Set<Page>()
 private cache=new Map<string,Entry>()
 private owners=new Map<Part[],Owner>()
 private version=0
 bytes=0
 private fallback=material(null)
 private async sprite(model:Model,name:string,repeat:boolean,version:number):Promise<Sprite>{
  const map=await texture(model.textures[name],model.frames?.[name]).catch(()=>null)
  const unit={x:0,y:0,w:1,h:1}
  if(!map)return {...unit,material:this.fallback,opaque:true,dispose:()=>{}}
  const image=map.image as ImageBitmap
  const {width:w,height:h}=image
  const dispose=()=>{map.dispose();image.close()}
  if(version!==this.version){dispose();throw Error('会话已切换')}
  // Out-of-range coordinates need native RepeatWrapping. Odd-sized or very
  // large sprites also keep their own texture so the atlas never resizes art.
  if(!repeat&&w%STEP===0&&h%STEP===0&&w<=SIZE/2&&h<=SIZE/2&&typeof document!=='undefined'){
   try{
    const place=(p:Page)=>p.place(image,()=>{
     this.pages.delete(p);this.bytes-=p.bytes;p.dispose()
    })
    for(const p of this.pages){
     const result=place(p)
     if(result)return result
    }
    const page=new Page(),result=place(page)!
    this.bytes+=page.bytes;this.pages.add(page)
    return result
   }finally{dispose()}
  }
  const bytes=Math.ceil(w*h*4*4/3)
  this.bytes+=bytes
  map.generateMipmaps=true;map.minFilter=T.NearestMipmapLinearFilter
  const {opaque,blend}=bitmapAlpha(image)
  const mat=material(map,blend)
  return {...unit,material:mat,opaque,dispose:()=>{this.bytes-=bytes;mat.dispose();dispose()}}
 }
 private acquire(model:Model,name:string,batch:Batch){
  const repeat=batch.uv.some(n=>n<0||n>1)
  const key=model.textures[name]?(repeat?'R':'A')+name:''
  let entry=this.cache.get(key)
  if(!entry){
   const ready=this.sprite(model,name,repeat,this.version)
   const item:Entry={key,refs:0,ready}
   ready.then(sprite=>{item.sprite=sprite},()=>{})
   this.cache.set(key,entry=item)
  }
  entry.refs++
  return entry
 }
 private free(entries:Entry[]){
  for(const e of entries)if(!--e.refs){
   if(this.cache.get(e.key)===e)this.cache.delete(e.key)
   e.sprite?.dispose()
  }
 }
 async read(state:string,model:Model,biome?:string){
  const version=this.version,groups=[...batches(model.parts)]
  if(!groups.length)throw Error('该模型没有可显示的面')
  const entries=groups.map(([name,batch])=>this.acquire(model,name,batch)),parts:Part[]=[]
  try{
   const results=await Promise.allSettled(entries.map(e=>e.ready))
   if(version!==this.version)throw Error('会话已切换')
   const grouped=new Map<Material,Source[]>()
   const id=state.split('[')[0],vanilla=id.startsWith('minecraft:')
   const fluid=id==='minecraft:water'||id==='minecraft:bubble_column'||id==='minecraft:lava'
   const glass=/^minecraft:(?:[a-z_]+_stained_|tinted_)?glass$/.test(id)
   let cost=0,bytes=0,untextured=false,aligned=true,mask=0,covered=0
   for(const [i,[name,batch]] of groups.entries()){
    const result=results[i]
    if(result.status==='rejected')throw result.reason
    const sprite=result.value,mat=vanilla?front(sprite.material):sprite.material
    if(!mat.map)untextured=true
    let sources=grouped.get(mat)
    if(!sources)grouped.set(mat,sources=[])
    sources.push({batch,sprite,color:mat.map?undefined:new T.Color(modelColor(state,name))})
    cost+=batch.pos.length/9
   }
   const height=fluid?model.parts[0].elements[0].to[1]:cost===12||vanilla&&cost>12?16:0
   for(const [mat,sources] of grouped){
    const output=makePart(mat,sources,state,height,biome)
    covered|=output.covered
    if(!output.aligned)aligned=false
    mask|=output.mask;bytes+=output.bytes
    parts.push(output.part)
   }
   const cube=aligned&&mask===63
   const opaqueCube=cube&&!fluid&&!glass&&covered===63
   const glassCube=cube&&glass,fluidCube=cube&&fluid
   if(!opaqueCube&&!glassCube&&!fluidCube)for(const p of parts)p.userData.sides=undefined
   this.owners.set(parts,{parts,entries,refs:1,bytes,cached:true})
   return {parts,bytes,cost,untextured,opaqueCube,glassCube,fluidCube}
  }catch(e){parts.forEach(p=>p.geometry.dispose());this.free(entries);throw e}
 }
 private unpin(owner:Owner){
  if(--owner.refs)return
  this.owners.delete(owner.parts)
  if(!owner.cached)this.bytes-=owner.bytes
  owner.parts.forEach(p=>p.geometry.dispose())
  this.free(owner.entries)
 }
 // A tile keeps borrowing the atlas and original geometry after cache eviction.
 // Never recycle its slots until that last mesh is detached and disposed.
 release(parts:Part[]){
  const owner=this.owners.get(parts)
  if(!owner?.cached)return
  owner.cached=false
  this.bytes+=owner.bytes
  this.unpin(owner)
 }
 reset(){
  this.version++
  for(const parts of this.owners.keys())this.release(parts)
  this.cache.clear()
  this.fallback.dispose()
 }
 instances(layers:Layer[],cx:number,cz:number,lookup:(id:number)=>Part[]|undefined){
  const output:Instance[]=[],small=new Map<Material,Piece[]>()
  const add=(mesh:Instance,pieces:Piece[])=>{
   mesh.position.set(cx*16,0,cz*16)
   mesh.castShadow=!mesh.material.transparent;mesh.receiveShadow=true
   for(const p of pieces)p.owner.refs++
   const dispose=()=>{
    mesh.removeEventListener('dispose',dispose)
    for(const p of pieces)this.unpin(p.owner)
   }
   mesh.addEventListener('dispose',dispose)
   output.push(mesh)
  }
  for(const layer of layers){
   const parts=lookup(layer.id),owner=parts&&this.owners.get(parts)
   if(!parts||!owner)continue
   for(const part of parts){
    const {points}=layer
    const masks=part.userData.sides?layer.masks:undefined
    let quads=0
    if(masks){
     const counts=part.userData.multiplicity??population
     for(const mask of masks)quads+=counts[mask&part.userData.mask]
    }
    else quads=part.userData.count*points.length/3
    if(!quads)continue
    const piece={part,owner,points,masks,quads}
    // Batch low-frequency parts on each page and only the exposed faces of
    // solid cubes. Heavy repetitions are cheaper as a shared instance buffer.
    if(!masks&&quads>96){add(instanced(piece),[piece]);continue}
    let group=small.get(part.material)
    if(!group)small.set(part.material,group=[])
    group.push(piece)
   }
  }
  for(const group of small.values()){
   const single=group.length===1&&!group[0].masks
   add(single?instanced(group[0]):merged(group),group)
  }
  return output
 }
}
