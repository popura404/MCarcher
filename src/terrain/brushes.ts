import {matches,noise,unit} from './conditions'
import {groundMaterial,materialResolver} from './properties'
import {pickMaterial} from './recipes'
import {blockedSpan,lerp,neighbours,projection,raster,slopeAt,strokeDistance} from './tool-geometry'
import type {TerrainGrid,TerrainSink} from './types'
import type {NatureReport,TerrainBrush} from './tool-types'

function amount(spec:TerrainBrush,d:number){
 const core=spec.radius*(spec.hardness??.5),strength=spec.strength??1
 if(d<=core||core===spec.radius)return strength
 const t=(spec.radius-d)/(spec.radius-core)
 return strength*(spec.falloff==='linear'?t:t*t*(3-2*t))
}

/** Fixed 3×3 binomial stencil. A tile edge is not a sampling boundary. */
function smooth(grid:TerrainGrid,x:number,z:number){
 let sum=0
 for(let dz=-1;dz<=1;dz++)for(let dx=-1;dx<=1;dx++){
  const c=grid.column(x+dx,z+dz)
  if(c.ground===null||c.unknown)return
  sum+=c.ground*(dx?1:2)*(dz?1:2)
 }
 return sum/16
}

export function applyBrush(grid:TerrainGrid,sink:TerrainSink,spec:TerrainBrush):NatureReport{
 const {area,catalog}=grid,{mode,path,seed=1997}=spec
 const distance=strokeDistance(area,spec,sink),r=raster(area)
 const resolve=materialResolver(catalog?.blocks)
 const samples:NonNullable<NatureReport['samples']>=[]
 const start=mode==='grade'?spec.startY??grid.column(path[0].x,path[0].z).ground:0
 const end=mode==='grade'?spec.endY??grid.column(path[1].x,path[1].z).ground:0
 if(start===null||end===null)throw Error('定坡端点高程未知，请先加载端点或明确指定高程')
 const filters={slope:spec.slope,elevation:spec.elevation,original:spec.original}
 const rule='brush-'+mode
 for(let i=0;i<distance.length;i++){
  if(!(i%512))sink.check()
  if(!Number.isFinite(distance[i]))continue
  const gain=amount(spec,distance[i])
  if(!gain)continue
  const {x,z}=r.point(i),c=grid.column(x,z),h=c.ground
  const skip=(why:string,y=h??area.minY)=>sink.skip(why,{x,y,z})
  if(c.unknown||h===null){skip(c.unknown??'无可用裸地');continue}
  const top=grid.block(x,h,z)
  if(!top){skip('原地层未读取');continue}
  if(c.artificial||c.vegetation||mode!=='paint'&&c.water!==null){
   skip('保留原有结构、植被或水体')
   continue
  }
  const slope=spec.slope?slopeAt(grid,x,z):0
  if(slope===undefined){skip('坡度邻域未读取');continue}
  if(!matches(filters,{x,z,elevation:h,slope,aspect:0,depth:c.depth,distance:0,original:resolve(top).state},seed,rule)){
   skip('未命中笔刷条件')
   continue
  }
  let y=h
  switch(mode){
   case 'raise':y=h+spec.amount!;break
   case 'lower':y=h-spec.amount!;break
   case 'flatten':y=spec.targetY!;break
   case 'grade':y=lerp(start,end,projection(path[0],path[1],x,z));break
   case 'noise':y=h+spec.amount!*(2*noise(seed,rule,x,z,spec.noiseScale!)-1);break
   case 'smooth':{
    const a=smooth(grid,x,z)
    if(a===undefined){skip('平滑邻域未读取');continue}
    y=a;break
   }
   case 'paint':if(unit(seed,rule+'-coverage',x,h,z)>=gain)continue
  }
  // Round the displacement symmetrically, including exact half blocks.
  y=gain===1&&mode==='grade'?Math.round(y):h+Math.sign(y-h)*Math.round(Math.abs(y-h)*gain)
  const paint=mode==='paint'
  if(y===h&&!paint)continue
  const hi=paint?h-spec.offset!:Math.max(h,y,c.top??h)
  const lo=paint?hi-spec.thickness!+1:Math.min(h,y)
  if(lo<area.minY||hi>area.maxY){skip('挖填或涂层超出选区高度',lo<area.minY?lo:hi);continue}
  const protectedPart=blockedSpan(grid,x,z,lo,hi)
  if(protectedPart){
   const {reason,point}=protectedPart
   if(!paint&&/道路|建筑入口|地基|方块实体/.test(reason))sink.issue(reason,point)
   else sink.skip(reason,point)
   continue
  }
  const below=grid.block(x,lo-1,z)
  if(!below||!resolve(below).support){skip('下方存在洞穴或支撑未知',lo-1);continue}
  let safe=true
  for(let k=lo;k<=hi;k++){
   const old=grid.block(x,k,z),m=old&&resolve(old)
   if(!m||m.blockEntity||m.id==='minecraft:bedrock'||(k<=h?!groundMaterial(m,grid.role?.(x,k,z)):!m.air&&!m.replaceable)){
    skip('保留孔洞、基岩或已有结构',k);safe=false;break
   }
  }
  if(!safe)continue
  if(paint){
   const states:string[]=[]
   for(let k=lo;k<=hi;k++){
    const state=pickMaterial(spec.material!,seed,rule,x,k,z)
    if(resolve(state).gravity&&!resolve(states.at(-1)??below).support){skip('重力材料缺少支撑',k);safe=false;break}
    states.push(state)
   }
   if(!safe)continue
   for(let k=0;k<states.length;k++)sink.set(x,lo+k,z,states[k],rule)
  }else{
   if(y<h){
    for(const [dx,dz] of neighbours){
     const n=grid.column(x+dx,z+dz)
     if(n.unknown||n.water!==null&&n.water>y){
      sink.issue(n.unknown??'降低岸坡可能造成水体外泄',{x,y,z})
      safe=false;break
     }
    }
    if(!safe)continue
   }
   const state=spec.material?pickMaterial(spec.material,seed,rule,x,y,z):top
   // Lift the surface skin; fill the new interior from the immediate
   // substrate instead of burying a stack of grass blocks.
   if(y>h){
    const filler=resolve(below)
    if(!groundMaterial(filler,grid.role?.(x,h-1,z))||filler.blockEntity||filler.id==='minecraft:bedrock'){
     skip('无法确定安全填料',h-1);continue
    }
    sink.fill(x,z,h,y-1,filler.state,rule+'-fill')
   }
   sink.set(x,y,z,state,rule)
   if(y<hi)sink.fill(x,z,y+1,hi,'minecraft:air',rule+'-cut')
  }
  if(samples.length<256)samples.push({x,z,before:h,after:y})
 }
 return {samples}
}
