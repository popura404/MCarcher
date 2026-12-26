import * as T from 'three'
import {drawing,paneColor,FIRST_PANE,type Cuboid} from './architecture-models'

type Glyph=T.Mesh<T.BufferGeometry,T.MeshLambertMaterial>
const meshes=new Map<number,Glyph>()
const materials=new Map<string,T.MeshLambertMaterial>()
// Small original pixel swatches. No game files, remote assets, or per-object
// textures are needed. One material is shared by all instances of each kind.
function surface(kind:string){
 const old=materials.get(kind)
 if(old)return old
 const light=kind==='light',pane=kind==='pane'
 const m=new T.MeshLambertMaterial({vertexColors:true,transparent:pane,depthWrite:!pane})
 if(kind!=='solid'){
  const dim=32,data=new Uint8Array(dim*dim*4)
  const covers=[0x638998,0xad5031,0xe5b765,0x60754b,0x6c4250,0x548078,0x354665]
  for(let y=0;y<dim;y++)for(let x=0;x<dim;x++){
   const edge=Math.min(x,31-x,y,31-y)
   let c=0xffffff,alpha=255
   if(pane){
    // An interrupted diagonal glint distinguishes glazing from a hole.
    const shine=(x-y===4||x-y===7)&&x>10&&x<22
    c=edge===0?0xbddde3:edge===1?0xefffff:0xffffff
    alpha=!edge?212:edge===1||shine?165:106
   }else if(light)c=edge===0?0x779693:edge<3?0xaac7bf:edge<5?0xe5eee2:0xffffff
   else{
    const row=y>>4,book=Math.floor((x+row)/4)
    const h=9+(book*7+row*3)%5,v=y%16
    c=edge<=1||v<2?0xae7846:v>=h+1?0x493624:(x+row)%4===0?0x5b443a:
      v===h-2||v===3?0xd8b480:covers[(book+row*3)%covers.length]
   }
   const i=4*(x+y*dim)
   data[i]=c>>16;data[i+1]=c>>8;data[i+2]=c;data[i+3]=alpha
  }
  const map=new T.DataTexture(data,dim,dim,T.RGBAFormat)
  map.colorSpace=T.SRGBColorSpace
  map.generateMipmaps=true;map.minFilter=T.LinearMipmapLinearFilter
  map.magFilter=T.NearestFilter;map.needsUpdate=true
  m.map=map
  if(light){m.emissive.set(0x39413c);m.emissiveMap=map}
 }
 materials.set(kind,m)
 return m
}
// Emit flat, individually coloured faces on a 16-unit grid. Only glass
// faces which border an opening are requested by the worker.
export function architecturalPart(id:number){
 const known=meshes.get(id)
 if(known)return known
 const pane=id>=FIRST_PANE,shape=drawing(id)
 if(pane?!paneColor(id):!shape)return
 const geom=new T.BufferGeometry()
 const vertices:number[]=[],colors:number[]=[],uvs:number[]=[],index:number[]=[]
 const face=(b:Cuboid,n:number)=>{
  const axis=n>>1,u=axis===0?2:0,v=axis===1?2:1
  const c=new T.Color(b[6])
  const base=vertices.length/3
  for(let k=0;k<4;k++){
   const dx=k===1||k===2,dy=k>=2
   const p=[0,0,0]
   p[axis]=b[axis+3*(n&1)]
   p[u]=b[u+(dx?3:0)]
   p[v]=b[v+(dy?3:0)]
   vertices.push(p[0]/16,p[1]/16,p[2]/16)
   colors.push(c.r,c.g,c.b)
   if(shape?.kind==='books'&&axis===1)uvs.push(.25,.02)
   else uvs.push(+dx,+dy)
  }
  const a=(axis===2)===!!(n&1)?1:3
  index.push(base,base+a,base+2,base,base+2,base+4-a)
 }
 if(pane)face([0,0,0,16,16,16,paneColor(id)],(id-FIRST_PANE)%6)
 else for(const b of shape!.boxes)for(let i=0;i<6;i++)face(b,i)
 geom.setIndex(index)
 geom.setAttribute('position',new T.Float32BufferAttribute(vertices,3))
 geom.setAttribute('color',new T.Float32BufferAttribute(colors,3))
 geom.setAttribute('uv',new T.Float32BufferAttribute(uvs,2))
 geom.computeVertexNormals();geom.computeBoundingSphere()
 const mesh=new T.Mesh(geom,surface(pane?'pane':shape!.kind))
 meshes.set(id,mesh)
 return mesh
}
