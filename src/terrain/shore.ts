import {shoreDistances} from './factors'
import {groundMaterial,materialResolver} from './properties'
import {compileRecipe,pickMaterial,type MaterialMix,type RulePoint} from './recipes'
import type {TerrainGrid,TerrainSink} from './types'
import type {ShoreTool,XZ} from './tool-types'
import {blockedSpan,cross,inside,lerp,projection,raster} from './tool-geometry'
import type {WaterMap} from './water-shape'

/** Positive cross product is the right bank in a map with +Z south.
 * A side on the same side as the local turn is an inside bend. */
function bank(line:XZ[],x:number,z:number){
 let distance=Infinity,right=false,turn=0
 for(let i=0;i+1<line.length;i++){
  const a=line[i],b=line[i+1],t=projection(a,b,x,z)
  const d=(x-lerp(a.x,b.x,t))**2+(z-lerp(a.z,b.z,t))**2
  if(d>=distance)continue
  distance=d
  right=cross(a,b,{x,z})>0
  const left=i?cross(line[i-1],a,b):0
  const next=i+2<line.length?cross(a,b,line[i+2]):0
  turn=t<.5?left:next
 }
 return {side:right?'right':'left',bend:turn===0?'straight':right===(turn>0)?'inner':'outer'}
}

/** Distance to the original or planned water, never to previously painted
 * sand. An independent shore operation reads a halo across chunk seams. */
export function applyShore(grid:TerrainGrid,sink:TerrainSink,spec:ShoreTool,water?:WaterMap){
 const {area,catalog}=grid,{width,thickness,line,seed=1997,maxSlope=35}=spec
 const resolve=materialResolver(catalog?.blocks)
 const {index}=raster(area)
 const plan=(x:number,z:number)=>water&&inside(area,x,z)?water.get(index(x,z)):undefined
 const pad=water?0:width
 const r=raster({...area,minX:area.minX-pad,maxX:area.maxX+pad,minZ:area.minZ-pad,maxZ:area.maxZ+pad})
 const wet=new Uint8Array(r.size),levels=new Int16Array(r.size)
 const recipe=spec.recipe&&compileRecipe(spec.recipe,catalog?.blocks)
 for(let i=0;i<r.size;i++){
  if(!(i%1024))sink.check()
  const {x,z}=r.point(i)
  const level=water?plan(x,z)?.level:grid.column(x,z).water
  if(level!=null){wet[i]=1;levels[i]=level}
 }
 const distances=shoreDistances(wet,r.width,r.depth)
 const slopeLimit=Math.tan(maxSlope*Math.PI/180)
 let shoreline=0
 function elevation(x:number,z:number){
  const p=plan(x,z)
  if(p)return p.level
  const c=grid.column(x,z)
  return c.water??c.ground
 }
 function highBank(i:number,x:number,z:number,h:number){
  const d=distances[i],d2=Math.round(d*d)
  // Recover the nearest water elevation, considering both sides of a
  // narrow spit. A cliff cannot become a beach simply because its crest
  // is flat and horizontally close to the water.
  for(let dz=-Math.floor(d);dz<=d;dz++){
   const dx=Math.sqrt(d2-dz*dz)
   if(!Number.isInteger(dx))continue
   for(const u of [x-dx,x+dx]){
    const j=r.index(u,z+dz)
    if(j<0||j>=r.size||u<area.minX-pad||u>area.maxX+pad)continue
    if(wet[j]&&Math.abs(h-levels[j])<=Math.max(1,d*slopeLimit))return false
   }
  }
  return true
 }
 function coating(x:number,z:number,top:number,base:number,material:MaterialMix,id:string,underwater:boolean){
  const pt={x,y:top,z}
  const skip=(why:string)=>sink.skip(why,pt)
  if(base<area.minY||top>area.maxY)return skip('岸带厚度超过选区高度')
  const blocked=blockedSpan(grid,x,z,base,top)
  if(blocked)return skip(blocked.reason)
  const states:string[]=[]
  for(let y=base;y<=top;y++){
   const old=grid.block(x,y,z)
   if(old===undefined)return skip('岸带地层未知')
   const oldProps=resolve(old)
   if(!groundMaterial(oldProps,grid.role?.(x,y,z))||oldProps.blockEntity||oldProps.id==='minecraft:bedrock')
    return skip('岸带遇人工结构、基岩或孔洞')
   const s=pickMaterial(material,seed,id,x,y,z),m=resolve(s)
   if(m.air||m.attached||m.fluid||m.blockEntity||underwater&&!m.support){
    sink.issue('岸带或浅滩材料不稳定 '+s,pt)
    return
   }
   if(m.gravity){
    const below=states.at(-1)??grid.block(x,y-1,z)
    if(!below||!resolve(below).support)return skip('沙砾下方支撑不足')
   }
   states.push(s)
  }
  for(let i=0;i<states.length;i++)sink.set(x,base+i,z,states[i],id)
  shoreline++
 }
 for(let z=area.minZ;z<=area.maxZ;z++){
  sink.check()
  for(let x=area.minX;x<=area.maxX;x++){
   const i=r.index(x,z),distance=distances[i]
   if(distance>width||wet[i]&&!spec.shallows)continue
   const c=grid.column(x,z),p=plan(x,z),h=p?.bed??c.ground
   if(c.unknown||h===null){sink.skip(c.unknown??'岸带无裸地',{x,y:area.minY,z});continue}
   if(c.artificial||c.vegetation||!wet[i]&&c.water!==null)continue
   const depth=p?p.level-p.bed:c.depth
   if(wet[i]&&depth>(spec.shallowDepth??1))continue
   const b=line&&bank(line,x,z)
   if(b&&((spec.side&&spec.side!=='both'&&spec.side!==b.side)||(spec.bend&&spec.bend!=='both'&&spec.bend!==b.bend)))continue
   const w=elevation(x-1,z),e=elevation(x+1,z),n=elevation(x,z-1),s=elevation(x,z+1)
   if(w===null||e===null||n===null||s===null){sink.skip('岸带邻域缺失',{x,y:h,z});continue}
   const slope=Math.atan(Math.hypot(e-w,s-n)/2)*180/Math.PI
   const steep=!wet[i]&&(slope>maxSlope||highBank(i,x,z,h))
   if(steep&&!spec.steep)continue
   let rule=wet[i]?'shore-shallow':steep?'shore-steep':'shore-sand'
   let material=wet[i]?spec.shallows:steep?spec.steep:spec.material
   if(!wet[i]&&!steep&&b&&b.bend!=='straight'){
    const override=b.bend==='inner'?spec.inner:spec.outer
    if(override){material=override;rule='shore-'+b.bend}
   }
   if(!material&&recipe){
    const q:RulePoint={x,z,elevation:h,slope,aspect:(360+Math.atan2(w-e,s-n)*180/Math.PI)%360,
     depth,distance,biome:grid.biome(x,h,z),original:grid.block(x,h,z)}
    const layer=recipe.layers(q,area.minY).find(l=>l.role==='bank')
    if(!layer){sink.skip('岸带配方未命中',{x,y:h,z});continue}
    material=layer.material;rule=layer.id
   }
   coating(x,z,h,h-thickness+1,material??[{state:'minecraft:sand',weight:1}],rule,!!wet[i])
  }
 }
 return {shoreline}
}
