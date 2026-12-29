import {isAir} from '../../engine/states.ts'
import {unit} from './conditions'
import type {BuiltBanks} from './river-banks'
import type {RiverLayout} from './river-layout'
import {inside,neighbours,raster} from './tool-geometry'
import type {RiverTool} from './tool-types'
import type {TerrainGrid,TerrainSink} from './types'

type Fixture='lamp'|'tree'
type Site={i:number,offset:number}
type Part={x:number,y:number,z:number,state:string}

function lamp(x:number,y:number,z:number):Part[]{
 return ['polished_basalt[axis=y]','polished_blackstone_wall[up=true]','polished_blackstone_wall[up=true]',
  'polished_blackstone_wall[up=true]','sea_lantern','polished_blackstone_slab[type=bottom]']
  .map((state,i)=>({x,y:y+i+1,z,state:'minecraft:'+state}))
}

function tree(x:number,y:number,z:number,seed:number,radius:number):Part[]{
 const height=5+Math.floor(unit(seed,'river-tree',x,y,z)*2),cells:Part[]=[]
 for(let j=1;j<=height;j++)cells.push({x,y:y+j,z,state:'minecraft:oak_log[axis=y]'})
 for(let j=-2;j<=2;j++){
  const r=j===2?0:Math.abs(j)===2||j===1?1:radius
  for(let u=-r;u<=r;u++)for(let v=-r;v<=r;v++){
   if(!u&&!v&&j<=0||u*u+v*v>r*r+1)continue
   const d=Math.abs(u)+Math.abs(v)+Math.max(j,0)
   cells.push({x:x+u,y:y+height+j,z:z+v,state:'minecraft:oak_leaves[distance='+d+',persistent=true]'})
  }
 }
 return cells
}

/** Attach each fixture to the completed bank. A station is measured along
 * the centreline, so a diagonal or an arc has the same spacing as a straight
 * reach. Opposite banks and adjacent reaches share one collision check. */
export function buildRiverFacilities(grid:TerrainGrid,sink:TerrainSink,spec:RiverTool,layout:RiverLayout,built:BuiltBanks){
 const {segments,seed=1997}=spec
 if(!segments?.some(s=>s.left.facilities||s.right.facilities))return
 const {area}=grid,{point,index}=raster(area)
 const rails=new Set<number>(),paths=new Set<number>()
 const sites={lamp:new Map<string,Site>(),tree:new Map<string,Site>()}
 const warned=new Set<string>()
 const bank=(i:number)=>{
  const c=layout.banks.get(i)!
  return segments[c.segment][c.side]
 }
 const reserve=(kind:Fixture,i:number,interval:number)=>{
  const {segment,side,station,length}=layout.banks.get(i)!
  if(!interval||station<=0||station>=length)return
  const spacing=Math.max(kind==='lamp'?4:6,interval)
  const first=Math.max(1,Math.round(Math.min(length/2,spacing*(kind==='lamp'?.5:.25))))
  const target=first+Math.round((station-first)/spacing)*spacing
  const offset=Math.abs(target-station)
  if(target<1||target>=length||offset>1)return
  const key=[segment,side,target].join(),prev=sites[kind].get(key)
  if(!prev||prev.offset>offset)sites[kind].set(key,{i,offset})
 }
 let n=0
 for(const [i,{top}] of built){
  if(!(n++%512))sink.check()
  const c=layout.banks.get(i)!,{width,facilities:f}=bank(i)
  if(!f)continue
  const {x,z}=point(i),d=c.distance
  const rail=f.rail&&(!f.path||width>1)
  // Reserve the water's edge for the rail and leave the outer cap visible.
  // A one-block promenade must remain walkable even with all switches on.
  const start=rail?2:1,end=f.path?Math.max(start,Math.min(start+2,width-1)):0
  if(rail&&d===1){
   const y=top+1
   if(y>area.maxY||grid.blocked(x,y,z))sink.skip('沿河栏杆避让保护范围或选区边界',{x,y,z})
   else rails.add(i)
  }
  if(d>=start&&d<=end)paths.add(i)
  const outer=Math.min(width,5)
  if(d===(rail?1:outer)&&!paths.has(i))reserve('lamp',i,f.lampSpacing)
  if(d===outer&&d>1&&!paths.has(i))reserve('tree',i,f.treeSpacing)
  if(d===1&&(f.rail&&!rail||f.treeSpacing&&(outer<2||outer<=end)||f.lampSpacing&&!rail&&outer<=end)){
   const key=c.segment+c.side
   if(!warned.has(key)){
    warned.add(key)
    sink.skip('岸宽不足，已跳过无法避让的沿岸设施',{x,y:top,z})
   }
  }
 }

 // Iron bars only connect across faces. Fill the dry corner of a diagonal
 // pair when this leaves space for a footpath and the two heights agree.
 for(const i of [...rails]){
  if(!(n++%512))sink.check()
  const {x,z}=point(i),top=built.get(i)!.top
  for(const dz of [-1,1]){
   if(!inside(area,x+1,z+dz))continue
   const j=index(x+1,z+dz),a=index(x+1,z),b=index(x,z+dz)
   if(!rails.has(j)||built.get(j)!.top!==top||rails.has(a)||rails.has(b))continue
   for(const k of [a,b]){
    if(built.get(k)?.top!==top)continue
    const {width,facilities:f}=bank(k),p=point(k)
    if(!f?.rail||f.path&&width<3||grid.blocked(p.x,top+1,p.z))continue
    if(paths.has(k)){
     // A one-block-wide path needs an actual bypass, especially on a
     // 45-degree bank where every other rail post is a corner.
     const c=layout.banks.get(k)!,bypass:number[]=[]
     for(const [dx,dz] of neighbours){
      if(!inside(area,p.x+dx,p.z+dz))continue
      const h=index(p.x+dx,p.z+dz),q=layout.banks.get(h)
      if(q?.segment===c.segment&&q.side===c.side&&q.distance>c.distance&&!rails.has(h))bypass.push(h)
     }
     if(!bypass.length)continue
     paths.delete(k)
     for(const h of bypass)paths.add(h)
    }
    rails.add(k)
    break
   }
  }
 }
 for(const i of paths){
  const {x,z}=point(i),c=layout.banks.get(i)!
  const state=c.station%8===0?'polished_andesite':'smooth_stone'
  sink.set(x,built.get(i)!.top,z,'minecraft:'+state,'shore-path')
 }

 const fixtures=new Map<number,Fixture>(),occupied=new Set<number>()
 const key=(i:number,y:number)=>i*4096+y+2048
 function free({x,y,z}:Part,site:number){
  if(!inside(area,x,z)||y>area.maxY||grid.blocked(x,y,z))return false
  const i=index(x,z)
  if(layout.wet.has(i)||layout.bars.has(i)||occupied.has(key(i,y)))return false
  const ground=built.get(i)
  // The bank operation already checked and cleared the space above it.
  // Keep two blocks of headroom over every other paved column.
  if(ground)return y>ground.top+(i===site?0:paths.has(i)?2:rails.has(i)?1:0)
  const column=grid.column(x,z),raw=grid.block(x,y,z)
  return !column.unknown&&column.water===null&&!!raw&&isAir(raw)
 }
 function crowded(x:number,z:number,kind:Fixture){
  for(let u=-4;u<=4;u++)for(let v=-4;v<=4;v++){
   if(!inside(area,x+u,z+v))continue
   const other=fixtures.get(index(x+u,z+v))
   if(other&&u*u+v*v<(kind==='tree'&&other==='tree'?25:9))return true
  }
  return false
 }
 for(const kind of ['lamp','tree'] as const)for(const {i} of sites[kind].values()){
  if(!(n++%64))sink.check()
  const {x,z}=point(i),y=built.get(i)!.top
  if(paths.has(i)||crowded(x,z,kind)||kind==='tree'&&rails.has(i))continue
  const cells=kind==='lamp'?lamp(x,y,z):tree(x,y,z,seed,layout.banks.get(i)!.distance>=3?2:1)
  const conflict=cells.find(c=>!free(c,i))
  if(conflict){
   sink.skip((kind==='lamp'?'路灯':'树木')+'整体避让水体、保护范围或净空不足的位置',conflict)
   continue
  }
  fixtures.set(i,kind)
  if(kind==='tree')sink.set(x,y,z,'minecraft:rooted_dirt','shore-tree-pit')
  for(const c of cells){
   occupied.add(key(index(c.x,c.z),c.y))
   sink.set(c.x,c.y,c.z,c.state,'river-'+kind)
  }
 }

 // At a lamp the solid pedestal replaces the rail and joins both ends.
 for(const i of rails){
  if(!(n++%512))sink.check()
  if(fixtures.has(i))continue
  const {x,z}=point(i),y=built.get(i)!.top
  const joins=(u:number,v:number)=>inside(area,u,v)&&rails.has(index(u,v))&&built.get(index(u,v))!.top===y
  const state='minecraft:iron_bars[east='+joins(x+1,z)+',west='+joins(x-1,z)+
   ',south='+joins(x,z+1)+',north='+joins(x,z-1)+']'
  sink.set(x,y+1,z,state,'river-rail')
 }
}
