import type {DistrictCandidate} from '../urban/types'
import {boxSize,stages,type Stage} from './diagram'
import {check,select} from '../ui'

export const layersBar=`<div id="cityLayers" hidden>
 ${select('surface','design',{design:'设计地表',original:'原场地',depth:'水深',slope:'坡度',build:'可建范围'})}
 <span id="mapReading"></span>
 ${Object.entries({roads:'道路',lots:'地块',buildings:'建筑',trees:'树冠'}).map(([k,n])=>
  '<label>'+check('layer.'+k,true)+n+'</label>').join('')}
</div>`

export type Layers={surface:string,roads:boolean,lots:boolean,buildings:boolean,trees:boolean}
const previews=new WeakMap<DistrictCandidate,Map<string,string>>()
export function cityImage(c:DistrictCandidate,stage:Stage,layers:Layers){
 if(!c.comparison)return ''
 const surface=stage==='site'?'original':layers.surface
 const trees=stage==='finish'&&layers.trees&&surface==='design'
 const key=[surface,trees,stage==='land'].join()
 const cache=previews.get(c)??new Map<string,string>()
 if(cache.has(key))return cache.get(key)!
 const a=c.spec.area,w=a.maxX-a.minX+1,h=a.maxZ-a.minZ+1
 const canvas=document.createElement('canvas')
 canvas.width=w;canvas.height=h
 const ctx=canvas.getContext('2d')!,image=ctx.createImageData(w,h)
 const {height,depth,mask}=surface==='original'?c.comparison.original:c.comparison.design
 for(let i=0;i<height.length;i++){
  const dx=height[i]-(i%w?height[i-1]:height[i]),dz=height[i]-(i>=w?height[i-w]:height[i])
  const side=Math.min(1,Math.hypot(dx,dz)/4),shadow=Math.max(-25,Math.min(34,(dx+dz)*9))
  const b=depth[i],status=mask[i]&7,shore=mask[i]&16,vegetation=mask[i]&8
  const light=Math.max(-13,Math.min(30,(height[i]-64)*1.1))+shadow
  let rgb:number[]
  if(status===1)rgb=[20,21,26]
  else if(surface==='slope')rgb=[50+192*side,118-32*side,112-56*side]
  else if(b||status===2)rgb=[44,Math.max(65,161-b*15),Math.max(115,206-b*9)]
  else if(surface==='depth')rgb=[51,64,75]
  else if(surface==='build')rgb=status===4?[102,73,78]:status===3?[62,92,117]:[65,131,105]
  else if(shore&&stage!=='land')rgb=[181+light,157+light,104+light]
  else if(vegetation)rgb=[47+light,93+light,71+light]
  else rgb=[59+light,83+light,76+light*.65]
  image.data.set([...rgb,255],i*4)
 }
 if(trees)for(const o of c.items)if(o.kind==='terrain'&&o.nature?.operation==='plants')
  for(const {cx,cz,columns} of o.nature.chunks)
   for(let j=0;j<256;j++)if(columns[j]!==columns[j+1]){
    const x=cx*16+(j&15),z=cz*16+(j>>4)
    const rise=columns[columns[j]+2]-height[(z-a.minZ)*w+x-a.minX]
    image.data.set([31,Math.min(147,77+rise*6),65,255],((z-a.minZ)*w+x-a.minX)*4)
   }
 ctx.putImageData(image,0,0)
 const str='<image style="image-rendering:pixelated" '+boxSize(a)+' href="'+canvas.toDataURL()+'"/>'
 cache.set(key,str);previews.set(c,cache)
 return str
}

export function cityItems(c:DistrictCandidate,stage:Stage,layers:Layers){
 const at=stages.indexOf(stage)
 const nature=new Map(c.city!.layers.map(l=>[l.id,l.stage]))
 return c.items.filter(o=>{
  if(o.kind==='terrain'){
   const s=nature.get(o.id)
   return layers.surface!=='original'&&(s==='finish'?at>=6&&layers.trees:s==='banks'?at>=2:s==='land'&&at>=1)
  }
  if(o.kind==='road')return at>=3&&layers.roads
  return at>=5&&layers.buildings
 })
}

export function reading(c:DistrictCandidate,x:number,z:number,original:boolean){
 const {area}=c.spec
 if(!c.comparison)return ''
 const {height,depth,mask}=original?c.comparison.original:c.comparison.design
 const w=area.maxX-area.minX+1,i=(z-area.minZ)*w+x-area.minX
 if((mask[i]&7)===1)return '未知区块'
 const dx=height[i]-(i%w?height[i-1]:height[i]),dz=height[i]-(i>=w?height[i-w]:height[i])
 const slope=Math.round(Math.atan(Math.hypot(dx,dz))*180/Math.PI)
 return 'Y'+height[i]+' · 坡度 '+slope+'° · '+(depth[i]?'水深 '+depth[i]+' 格':
  (mask[i]&16)?'岸带':['可建','未知','水面','退避','保留'][mask[i]&7])
}
