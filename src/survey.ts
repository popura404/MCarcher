import {bounds,type Item,type View} from './model'
import type {SceneIndex} from './spatial'
import {buildingOutline,drawAttachment} from './building-outline'

/** Low-zoom vector plan. Render a margin once to let large city projects
 * pan and move a pointer without repainting thousands of outlines. */
export class SurveyLayer{
 private canvas?:HTMLCanvasElement
 private x=0;private z=0;private zoom=0
 private objects?:Item[]
 clear(){this.objects=undefined;this.canvas=undefined}
 draw(g:CanvasRenderingContext2D,v:View,width:number,height:number,objects:Item[],index:SceneIndex){
  const canvas=this.canvas??=document.createElement('canvas')
  const pad=180
  const w=Math.ceil(width)+pad*2,h=Math.ceil(height)+pad*2
  const scale=Math.min(1,3000/w,2000/h)
  const cw=Math.ceil(w*scale),ch=Math.ceil(h*scale)
  let dx=(this.x-v.x)*v.zoom,dz=(this.z-v.z)*v.zoom
  if(this.objects!==objects||canvas.width!==cw||canvas.height!==ch||v.zoom!==this.zoom||Math.abs(dx)>pad-2||Math.abs(dz)>pad-2){
   this.objects=objects;this.zoom=v.zoom;this.x=v.x;this.z=v.z;dx=dz=0
   if(canvas.width!==cw||canvas.height!==ch){canvas.width=cw;canvas.height=ch}
   const x=(a:number)=>(a-v.x)*v.zoom+w/2
   const y=(b:number)=>(b-v.z)*v.zoom+h/2
   const layer=canvas.getContext('2d')!
   layer.setTransform(cw/w,0,0,ch/h,0,0)
   layer.clearRect(0,0,w,h)
   const list=index.query({minX:v.x-w/(2*v.zoom),maxX:v.x+w/(2*v.zoom),minZ:v.z-h/(2*v.zoom),maxZ:v.z+h/(2*v.zoom)})
   layer.strokeStyle='#b2cee2';layer.lineWidth=1
   for(const o of list)if(!o.hidden&&o.kind!=='road'){
    const b=bounds(o),a=x(b.minX),c=y(b.minZ),rw=(b.maxX-b.minX+1)*v.zoom,rh=(b.maxZ-b.minZ+1)*v.zoom
    const tiny=rw<4||rh<4
    layer.fillStyle=o.kind==='terrain'?'#80c38a44':tiny?'#a5c3dcbe':'#98bfdb55'
    if(!tiny&&o.kind==='building'&&o.rotation%90){
     layer.beginPath()
     for(const [u,t] of buildingOutline(o))layer.lineTo(x(u),y(t))
     layer.closePath();layer.fill();layer.stroke();continue
    }
    if(!tiny&&o.kind==='prefab'&&o.binding&&!o.rotation&&!o.mirror){
     drawAttachment(layer,o.template,a,c,v.zoom)
     continue
    }
    layer.fillRect(a,c,Math.max(1,rw),Math.max(1,rh))
    if(!tiny)layer.strokeRect(a,c,rw,rh)
   }
   layer.strokeStyle='#f3b95a';layer.lineJoin='round';layer.lineCap='round'
   for(const o of list)if(!o.hidden&&o.kind==='road'){
    layer.lineWidth=Math.max(2,o.width*v.zoom);layer.beginPath()
    for(const p of o.points)layer.lineTo(x(p.x+.5),y(p.z+.5))
    layer.stroke()
   }
  }
  g.drawImage(canvas,dx-pad,dz-pad,w,h)
 }
}
