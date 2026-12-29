import {within} from '../baseline'
import {bounds,design,touches,type Item,type Project,type Terrain} from '../model'
import {materialResolver} from './properties'
import {riverLayout} from './river-layout'
import {natureBlock,natureTile} from './store'
import {inside,neighbours,raster} from './tool-geometry'
import type {RiverTool} from './tool-types'
import type {TerrainGrid,TerrainProblem} from './types'

/** A replacement is generated against the layers below it. Check the
 * retained terrain and hand edits in export order, at their actual Y.
 * An elevated bridge is not an obstruction just because it crosses in XZ. */
export function riverCoverConflict(project:Project,upper:Item[],grid:TerrainGrid,spec:RiverTool,
 next:Terrain,check:()=>void):TerrainProblem|undefined{
 const {area}=grid,{index}=raster(area)
 const clip={...area,minY:area.minY-1,maxY:area.maxY+1}
 const covers=upper.filter(o=>!o.hidden&&(o.kind==='terrain'||o.kind==='prefab'&&o.manual&&!o.locked)&&
  touches(clip,bounds(o)))
 if(!covers.length)return
 const {wet}=riverLayout(area,spec,check),fill=spec.fillWater!==false
 const resolve=materialResolver(project.catalog?.blocks)
 function conflict(x:number,y:number,z:number,state:string){
  const c=wet.get(index(x,z)),written=natureBlock(next,x,y,z)
  const actual=resolve(state)
  if(written!==undefined&&written!==actual.state&&!(actual.air&&resolve(written).air)){
   // A high deck can occupy space that would otherwise be excavated.
   if(c&&y>=c.level+3&&resolve(written).air&&!actual.fluid)return
   return '上层编辑覆盖了重算后的河道或护岸'
  }
  // Unchanged blocks are absent from a sparse terrain layer. They still
  // carry water, bear the bed or seal its side faces.
  if(c&&y>=c.bed){
   if(y<=c.level){
    const expected=written??grid.block(x,y,z)
    if(!expected||resolve(expected).state!==actual.state)return '上层编辑改变了河床或水道'
   }else if(y===c.level+1&&actual.water)return '上层编辑改变了设计水位'
   return
  }
  if(actual.support&&!actual.blockEntity)return
  if(c&&y===c.bed-1)return '上层编辑移除了河床支撑'
  if(!fill)return
  for(const [dx,dz] of neighbours){
   if(!inside(area,x+dx,z+dz))continue
   const w=wet.get(index(x+dx,z+dz))
   if(w&&y>w.bed&&y<=w.level)return '上层编辑打通河岸，存在外泄风险'
  }
 }
 // Bound temporary storage to one chunk. A later edit may restore a cell
 // changed by an earlier one, so report only conflicts in the final state.
 const pending=new Map<number,TerrainProblem>()
 let visits=0
 for(let cz=area.minZ>>4;cz<=area.maxZ>>4;cz++)for(let cx=area.minX>>4;cx<=area.maxX>>4;cx++){
  check()
  const x0=cx*16,z0=cz*16
  const tile={...clip,minX:Math.max(area.minX,x0),maxX:Math.min(area.maxX,x0+15),
   minZ:Math.max(area.minZ,z0),maxZ:Math.min(area.maxZ,z0+15)}
  const items=covers.filter(o=>o.kind==='terrain'&&o.nature?natureTile(o,x0,z0):touches(tile,bounds(o)))
  if(!items.length)continue
  // A retained snapshot may span the whole dimension. Read only the
  // proposed writes and the bearing/side faces of adjacent wet columns.
  const a=natureTile(next,x0,z0)?.columns
  tile.minY=Infinity;tile.maxY=-Infinity
  if(a)for(let i=0;i<256;i++)if(a[i]!==a[i+1]){
   tile.minY=Math.min(tile.minY,a[a[i]+3])
   tile.maxY=Math.max(tile.maxY,a[a[i+1]-3])
  }
  for(let z=tile.minZ-1;z<=tile.maxZ+1;z++)for(let x=tile.minX-1;x<=tile.maxX+1;x++){
   if(!inside(area,x,z))continue
   const c=wet.get(index(x,z))
   if(!c)continue
   tile.minY=Math.min(tile.minY,c.bed-1)
   tile.maxY=Math.max(tile.maxY,c.level+1)
  }
  if(tile.minY>tile.maxY)continue
  design(items,(x,y,z,state)=>{
   if(!(visits++%4096))check()
   if(project.zones.some(b=>within(b,x,y,z)))return
   const key=(y*16+(z&15))*16+(x&15)
   const reason=conflict(x,y,z,state)
   if(reason)pending.set(key,{reason,point:{x,y,z},fatal:true,count:1})
   else pending.delete(key)
  },tile)
  if(pending.size)return pending.values().next().value
 }
}
