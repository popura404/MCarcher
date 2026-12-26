import {colorForBlock} from '../world/colors.cjs'
import {type Building,type DetailBox,FLOOR_HEIGHT} from '../engine/model.ts'
import {type Plane,type BuildingDrawing,layoutAt,resolveFinish} from './building-drawing'
export type Sheet='plan'|'elevation'|'roof'
export type Area={x:number,z:number,X:number,Z:number}
export interface Fit{left:number;top:number;scale:number;width:number;height:number}
export function locate(area:Fit,canvas:HTMLCanvasElement,event:MouseEvent){
 const rect=canvas.getBoundingClientRect()
 const x=Math.floor((event.clientX-rect.left-area.left)/area.scale)
 const z=Math.floor((event.clientY-rect.top-area.top)/area.scale)
 if(x<0||z<0||x>=area.width||z>=area.height)return
 return {x,z}
}
const hex=(n:number)=>'#'+n.toString(16).padStart(6,'0')
export function paintDrawing(canvas:HTMLCanvasElement,out:BuildingDrawing,b:Building,kind:Sheet,selected=-1,box?:Area):Fit|undefined{
 const plane:Plane|undefined=out[kind]
 if(!plane||!canvas.clientHeight||!canvas.clientWidth)return
 const elevation=kind==='elevation',floor=kind==='plan'
 const {width,height,blocks,depths}=plane
 const w=canvas.clientWidth,h=canvas.clientHeight,r=window.devicePixelRatio||1
 const cw=Math.round(w*r),ch=Math.round(h*r)
 if(canvas.width!==cw||canvas.height!==ch){canvas.width=cw;canvas.height=ch}
 const g=canvas.getContext('2d')!
 g.setTransform(r,0,0,r,0,0);g.clearRect(0,0,w,h)
 const max=Math.min((w-(elevation?88:54))/width,(h-80)/height,52)
 const scale=max>=9?Math.floor(max):Math.max(.18,max)
 const left=Math.round((w-scale*width)/2),top=Math.round((h-scale*height)/2)-2
 const right=left+scale*width,bottom=top+scale*height
 const {p,l}=layoutAt(b,out.index),{glass}=resolveFinish(b,out.index)
 const symbols=out.palette.map(s=>{
  const door=s.includes('_door['),stairs=s.startsWith('minecraft:oak_stairs['),win=s===glass||s.includes('glass')
  const tint=win?'#76b6ce':door?'#edb260':stairs?'#83c7ba':s.includes('sea_lantern')?'#fff4b2':hex(colorForBlock(s))
  const face=/(?:\[|,)facing=(north|east|south|west)(?:\]|,)/.exec(s)?.[1]
  return {tint,win,door,stairs,face}
 })
 const line=(x:number,y:number,X:number,Y:number,stroke:string,width=1)=>{
  g.beginPath();g.strokeStyle=stroke;g.lineWidth=width;g.moveTo(x,y);g.lineTo(X,Y);g.stroke()
 }
 const tick=(x:number,y:number,text:string,color='#97acb7',anchor:CanvasTextAlign='center')=>{
  g.font='12px Consolas,"Microsoft YaHei UI"';g.textBaseline='middle';g.fillStyle=color;g.textAlign=anchor;g.fillText(text,x,y)
 }
 const background='#10181c'
 const dx=(x:number)=>left+scale*x,dz=(z:number)=>top+scale*z
 const drawFlat=(x:number,z:number,n:number)=>{
  const sy=depths[n]
  const s=symbols[blocks[n]]
  if(!blocks[n])return background
  if(!floor)return s.tint
  if(s.stairs)return s.tint
  if(!sy)return '#34464d'
  if(s.door||s.win)return s.tint
  const divider=p.partitionX&&x===p.partitionX
  const wall=divider||z===0||z===height-1||x===0||x===width-1||l.split&&x>p.partitionX&&(
    z===l.frontZ||l.kind==='office'&&(z===l.backZ&&x<=l.sideX||x===l.sideX&&z>l.backZ))
  return wall?'#d4dedb':s.tint
 }
 if(scale<4){
  // At very low magnification one pixel represents multiple blocks. Avoid
  // stroking a quarter-million grid cells or misrepresenting subpixel edges.
  const img=document.createElement('canvas')
  img.width=width;img.height=height
  const ctx=img.getContext('2d')!
  const raster=ctx.createImageData(width,height)
  const colors=new Map<string,number>()
  for(let q=0;q<blocks.length;q++){
   const tint=drawFlat(q%width,Math.floor(q/width),q)
   let n=colors.get(tint)
   if(n===undefined){n=parseInt(tint.slice(1),16);colors.set(tint,n)}
   raster.data[q*4]=n>>16;raster.data[q*4+1]=n>>8&255;raster.data[q*4+2]=n&255;raster.data[q*4+3]=255
  }
  ctx.putImageData(raster,0,0)
  g.imageSmoothingEnabled=false
  g.drawImage(img,left,top,right-left,bottom-top)
 }else{
  g.fillStyle='#1d292e';g.fillRect(left,top,right-left,bottom-top)
  const gap=scale>=13?1:.55
  for(let z=0;z<height;z++)for(let x=0;x<width;x++){
   const n=z*width+x,s=symbols[blocks[n]],px=dx(x),pz=dz(z)
   g.fillStyle=drawFlat(x,z,n)
   g.fillRect(px,pz,scale-gap,scale-gap)
   if(scale>=8){
    if(s.win){
     line(px+1,pz+scale*.62,px+scale*.62,pz+1,'#e7f8ff73')
     line(px+scale*.35,pz+scale-2,px+scale-2,pz+scale*.35,'#e7f8ff52')
    }else if(floor&&s.stairs){
     for(const a of [.3,.66])line(px+1,pz+scale*a,px+scale-2,pz+scale*a,'#325a56',1.25)
    }else if(floor&&s.door){
     const side=out.palette[blocks[n]].includes('facing=east')
     if(side)line(px+scale/2,pz+1,px+scale/2,pz+scale-2,'#654524',2)
     else line(px+1,pz+scale/2,px+scale-2,pz+scale/2,'#654524',2)
    }else if(floor&&s.face&&scale>=12){
     // Mark the facing edge of a chair / directional furniture block.
     const [a,b,c,d]=s.face==='north'?[.17,.18,.80,.18]:s.face==='south'?[.17,.79,.8,.79]:
      s.face==='east'?[.79,.17,.79,.80]:[.18,.17,.18,.80]
     const width=Math.min(3,scale/9)
     line(px+a*scale,pz+b*scale,px+c*scale,pz+d*scale,'#15242ca0',width+1.6)
     line(px+a*scale,pz+b*scale,px+c*scale,pz+d*scale,'#ffe2a0',width)
    }else if(floor&&scale>=13&&out.palette[blocks[n]]==='minecraft:bookshelf'){
     const spines=['#edbd80','#994d39','#97b4ae','#72444c']
     for(const [i,c] of spines.entries())line(px+scale*(.2+i*.18),pz+scale*.16,px+scale*(.2+i*.18),pz+scale*.78,c,scale*.12)
    }else if(!floor){
     line(px,pz+.5,px+scale-1,pz+.5,'#ffffff25')
     line(px,pz+scale-1,px+scale-1,pz+scale-1,'#0d171d26')
    }
   }
  }
 }
 const dimension='#637783'
 line(left,top-16,right,top-16,dimension)
 for(const x of [left,right])line(x,top-21,x,top-11,dimension)
 g.fillStyle=background;g.fillRect(w*.5-29,top-25,58,18)
 tick(w*.5,top-16,width+' 格')
 if(elevation){
  const pos=bottom-(out.index+1)*FLOOR_HEIGHT*scale
  const active='#92c4ff'
  const gap=Math.max(1,Math.ceil(17/(FLOOR_HEIGHT*scale)))
  for(let i=0;i<b.floors;i+=gap){
   const y=bottom-(i+.5)*FLOOR_HEIGHT*scale
   if(i===out.index||Math.abs(y-(pos+2.5*scale))<14)continue
   tick(left-11,y,(i+1)+'F','#90a5af','right')
  }
  tick(left-11,pos+2.5*scale,(1+out.index)+'F',active,'right')
  g.strokeStyle=active;g.lineWidth=2
  g.strokeRect(left-2,pos-1,scale*width+4,scale*5+2)
  line(left-6,bottom+2,right+6,bottom+2,'#9eaeb5')
  tick(w/2,bottom+20,'建筑高 '+height+' 格 · 点击立面选层')
 }else{
  const interval=Math.max(1,Math.ceil(27/scale/5))*5
  for(let z=0;z<height;z+=interval)tick(left-5,dz(z+.5),String(z),'#8ca1ab','right')
  for(let x=0;x<width;x+=interval)tick(dx(x+.5),bottom+11,String(x))
  if(floor){
   const x=dx(p.doorX+p.doorWidth*.5)
   if(!out.index){
    g.fillStyle='#ffbd58'
    g.beginPath();g.moveTo(x-5,bottom+23);g.lineTo(x+5,bottom+23);g.lineTo(x,bottom+16);g.fill()
    tick(x,bottom+34,'主入口','#ffca79')
   }
   function highlight(a:Area,color:string){
    g.lineWidth=2;g.strokeStyle=color
    g.strokeRect(dx(a.x)-1,dz(a.z)-1,scale*(a.X-a.x+1)+1,scale*(a.Z-a.z+1)+1)
   }
   const detail:DetailBox|undefined=b.floorPlans?.[out.index]?.details?.[selected]
   if(detail)highlight({x:detail[0],z:detail[2],X:detail[3],Z:detail[5]},'#92c4ff')
   if(box)highlight(box,'#69e1cd')
  }
 }
 return {left,top,scale,width,height}
}
