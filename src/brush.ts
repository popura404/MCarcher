import {makePrefab,canonicalState,AIR} from '../engine/index.ts'
import {hit,span,dims,uid,valid,type Item,type Point,type Template,type Zone} from './model'

/** One drag is one reversible, sparse object. Only explicitly sampled cells
 * are written, including when erasing. A sparse stroke never fills the box. */
export class BrushStroke{
 readonly cells=new Map<string,Point>()
 readonly material:string
 private prev?:Point
 private error=''
 private skipped=new Set<string>()
 constructor(material:string,private zones:Zone[]){
  this.material=canonicalState(material)
 }
 get skippedCount(){return this.skipped.size}
 sample(q:Point){
  if(this.error)return
  const a=this.prev||q
  this.prev=q
  const dx=q.x-a.x,dy=q.y-a.y,dz=q.z-a.z
  const n=Math.max(Math.abs(dx),Math.abs(dy),Math.abs(dz),1)
  if(!Number.isSafeInteger(n)||n>384){this.error='单次移动距离太大，请放大地图或拆成数笔';return}
  for(let i=1;i<=n;i++){
   const x=a.x+Math.round(dx*i/n),y=a.y+Math.round(dy*i/n),z=a.z+Math.round(dz*i/n)
   const key=x+','+y+','+z
   if(this.zones.some(b=>hit(b,x,z)&&b.minY<=y&&b.maxY>=y))this.skipped.add(key)
   else this.cells.set(key,{x,y,z})
   if(this.cells.size+this.skipped.size>4096){this.error='一笔最多绘制 4,096 格，请分笔操作';return}
  }
 }
 finish():Item{
  if(this.error)throw Error(this.error)
  if(!this.cells.size)throw Error(this.skipped.size?'该位置受保护':'未选中可编辑方块')
  const ps=[...this.cells.values()],b=span(ps[0],ps[0])
  for(const {x,y,z} of ps){
   b.minX=Math.min(x,b.minX);b.minY=Math.min(y,b.minY);b.minZ=Math.min(z,b.minZ)
   b.maxX=Math.max(x,b.maxX);b.maxY=Math.max(y,b.maxY);b.maxZ=Math.max(z,b.maxZ)
  }
  const [width,height,depth]=dims(b)
  const ids=ps.map(({x,y,z})=>((y-b.minY)*depth+(z-b.minZ))*width+x-b.minX).sort((a,b)=>a-b)
  const t:Template={
   name:(this.material===AIR?'清除方块':'手动方块')+(ids.length>1?' · '+ids.length+' 格':''),
   width,height,depth,palette:[this.material],warnings:[],blocks:ids.flatMap(i=>[i,0])
  }
  return valid({...makePrefab(uid(),b.minX,b.minY,b.minZ,t,{includeAir:true}),manual:true})
 }
}
