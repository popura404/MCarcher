import {matches,unit} from './conditions'
import {materialResolver} from './properties'
import {pickMaterial} from './recipes'
import {inside,raster,slopeAt,strokeDistance} from './tool-geometry'
import type {TerrainGrid,TerrainSink} from './types'
import type {PlantTool,XZ} from './tool-types'

type Part='trunk'|'leaf'|'grass'
type Plant={type:'tree'|'shrub'|'grass',height:number,crown:number}
type Cell={x:number,y:number,z:number,part:Part,distance:number}
type Site=XZ&{h:number,rank:number}
const soils=/^minecraft:(?:grass_block|dirt|rooted_dirt|coarse_dirt|podzol|mycelium|moss_block)$/
const tag=(p:Plant,part:Part)=>['plant',p.type,p.height,p.crown,part].join(':')

/** Rule tags carry enough geometry to erase a whole authored tree without
 * erasing imported logs, hand-placed leaves, or a nearby tree's crown. */
function planted(raw:string|undefined):Plant|undefined{
 const m=raw&&/^plant:(tree|shrub|grass):(\d+):(\d+):(trunk|leaf|grass)$/.exec(raw)
 if(!m)return
 const type=m[1] as Plant['type'],height=Number(m[2]),crown=Number(m[3])
 if(height>48||crown>6||m[4]!==({tree:'trunk',shrub:'leaf',grass:'grass'})[type])return
 return {type,height,crown}
}
function shape(x:number,h:number,z:number,p:Plant):Cell[]{
 if(p.type==='grass')return [{x,y:h+1,z,part:'grass',distance:0}]
 const cells:Cell[]=[]
 if(p.type==='tree')for(let y=1;y<=p.height;y++)cells.push({x,y:h+y,z,part:'trunk',distance:0})
 const r=p.crown
 const bottom=p.type==='tree'?Math.max(2,p.height-Math.ceil(r*.75)):1,top=p.height+Math.ceil(r*.6)
 for(let y=bottom;y<=top;y++){
  const dy=y-p.height
  const radius=dy>0?Math.max(0,r-dy):r
  for(let dx=-radius;dx<=radius;dx++)for(let dz=-radius;dz<=radius;dz++){
   if(dx*dx+dz*dz>(radius+.3)**2||p.type==='tree'&&!dx&&!dz&&dy<=0)continue
   const distance=Math.min(7,Math.abs(dx)+Math.abs(dz)+Math.max(dy,0))
   cells.push({x:x+dx,y:h+y,z:z+dz,part:'leaf',distance:p.type==='tree'?distance:7})
  }
 }
 return cells
}

/** Select candidates in a stable coordinate-hashed order. A spatial hash
 * enforces Euclidean spacing across every chunk boundary. */
export function applyPlants(grid:TerrainGrid,sink:TerrainSink,spec:PlantTool){
 const {area,catalog}=grid,{seed=1997,mode,spacing=5,density=.15}=spec
 const resolve=materialResolver(catalog?.blocks)
 const r=raster(area),stroke=spec.stroke&&strokeDistance(area,spec.stroke,sink)
 const inMask=(x:number,z:number)=>inside(area,x,z)&&(!stroke||Number.isFinite(stroke[r.index(x,z)]))
 const positions=new Map<string,XZ[]>(),key=(x:number,z:number)=>Math.floor(x/spacing)+','+Math.floor(z/spacing)
 const reserve=(x:number,z:number)=>{
  const k=key(x,z)
  if(!positions.has(k))positions.set(k,[])
  positions.get(k)!.push({x,z})
 }
 const crowded=(x:number,z:number)=>{
  if(spacing===1)return false
  for(let dx=-1;dx<=1;dx++)for(let dz=-1;dz<=1;dz++)
   for(const p of positions.get(key(x+spacing*dx,z+spacing*dz))??[])
    if((p.x-x)**2+(p.z-z)**2<spacing*spacing)return true
  return false
 }
 const id=(x:number,y:number,z:number)=>r.index(x,z)*4096+(y-area.minY)
 const cleared=new Set<number>(),filled=new Set<number>(),candidates:Site[]=[]
 let erased=0,plantedCount=0
 const filter={original:spec.original,slope:spec.slope,elevation:spec.elevation}
 const erase=mode==='erase'||mode==='reseed'
 const pad=mode==='tree'||mode==='reseed'?spacing-1:0
 function obstruction(u:number,y:number,v:number){
  if(!inside(area,u,v)||y<area.minY||y>area.maxY)return '跨越选区边界'
  const c=grid.column(u,v)
  if(c.unknown||c.ground===null)return c.unknown??'地表未知'
  // Reserve the clearance column of doors, paths and roads even if a
  // canopy could geometrically overhang the top of their protected box.
  return grid.blocked(u,y,v)??grid.blocked(u,c.ground,v)
 }
 function remove(x:number,h:number,z:number,p:Plant){
  const cells=shape(x,h,z,p)
  for(const c of cells){
   const cause=obstruction(c.x,c.y,c.z)
   if(cause||grid.rule?.(c.x,c.y,c.z)!==tag(p,c.part)){
    sink.skip('整株保留 · '+(cause??'植株已被后续编辑'),c)
    return false
   }
  }
  for(const c of cells){
   cleared.add(id(c.x,c.y,c.z))
   sink.set(c.x,c.y,c.z,'minecraft:air','plant-clear')
  }
  erased++
  return true
 }
 for(let z=area.minZ-pad;z<=area.maxZ+pad;z++){
  sink.check()
  for(let x=area.minX-pad;x<=area.maxX+pad;x++){
   const selected=inMask(x,z)
   if(!selected&&!pad)continue
   const c=grid.column(x,z),h=c.ground
   if(h===null||c.unknown){
    if(selected)sink.skip(c.unknown??'无可种植裸地',{x,y:area.minY,z})
    continue
   }
   const raw=grid.block(x,h,z)
   if(!raw)continue
   const soil=resolve(raw)
   const slope=spec.slope?slopeAt(grid,x,z):0
   const allowed=selected&&slope!==undefined&&matches(filter,{x,z,slope,elevation:h,
    aspect:0,distance:0,depth:c.depth,original:soil.state},seed,'plant')
   const previous=planted(grid.rule?.(x,h+1,z))
   const removed=!!(allowed&&erase&&previous&&remove(x,h,z,previous))
   if(pad&&!removed){
    const trunk=grid.block(x,h+1,z)
    if(previous?.type==='tree'||trunk&&/^minecraft:[a-z_]+_(?:log|wood)(?:\[|$)/.test(trunk))reserve(x,z)
   }
   if(!allowed||mode==='erase'||h+1<area.minY||h>=area.maxY||c.water!==null||c.artificial)continue
   if(!soil.support||!soils.test(soil.id))continue
   const rank=unit(seed,'plant-density',x,h,z)
   if(rank<density)candidates.push({x,h,z,rank})
  }
 }
 candidates.sort((a,b)=>a.rank-b.rank||a.x-b.x||a.z-b.z)
 for(let i=0;i<candidates.length;i++){
  if(!(i%256))sink.check()
  const {x,h,z}=candidates[i]
  if(crowded(x,z))continue
  const [low,high]=spec.height!
  const height=low+Math.floor(unit(seed,'plant-height',x,h,z)*(high-low+1))
  const plant:Plant=mode==='grass'?{type:'grass',height:1,crown:0}:
   mode==='shrub'?{type:'shrub',height:1,crown:Math.min(2,spec.crown!)}:{type:'tree',height,crown:spec.crown!}
  const cells=shape(x,h,z,plant)
  let safe=true
  for(const c of cells){
   const cause=obstruction(c.x,c.y,c.z)
   const key=id(c.x,c.y,c.z)
   const raw=cause?undefined:grid.block(c.x,c.y,c.z)
   if(cause||!raw||filled.has(key)||!cleared.has(key)&&!resolve(raw).air){
    const part=c.part==='trunk'?'树干':c.part==='grass'?'地被':'树冠'
    sink.skip(part+'避让 · '+(cause??'已有方块或相邻植株'),c)
    safe=false
    break
   }
  }
  if(!safe)continue
  for(const c of cells){
   const state=c.part==='trunk'?spec.trunk!:c.part==='grass'?pickMaterial(spec.grass!,seed,'plant-grass',x,h,z):
    spec.leaves!.replace(/distance=\d+/, 'distance='+c.distance)
   filled.add(id(c.x,c.y,c.z))
   sink.set(c.x,c.y,c.z,state,tag(plant,c.part))
  }
  if(spacing>1)reserve(x,z)
  plantedCount++
 }
 return {planted:plantedCount,erased}
}
