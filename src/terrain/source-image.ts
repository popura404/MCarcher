import {AIR} from '../../engine/model.ts'
import {sampleHeight,type Heightfield} from '../heightfield'
import {groundMaterial,materialResolver} from './properties'
import {compileRecipe,defaultRecipe,pickMaterial,type RulePoint} from './recipes'
import type {HeightSource,Mask,SourceReport,StrataSource} from './source-types'
import {relief,UNKNOWN_HEIGHT} from './factors'
import type {TerrainGrid,TerrainSink} from './types'

/** Crop source pixels before destination scaling. The public Heightfield
 * continues to use the existing pixel-centred, full-precision sampler. */
function cropImage(field:Heightfield,crop?:HeightSource['crop']):Heightfield{
 if(!crop)return field
 const {x,z,width,depth}=crop,sourceWidth=field.sourceWidth??field.width
 const heights=new Uint16Array(width*depth)
 for(let i=0;i<depth;i++){
  const start=(z+i)*sourceWidth+x
  heights.set(field.heights.subarray(start,start+width),i*width)
 }
 return {...field,heights,sourceWidth:width,sourceDepth:depth}
}
function maskSampler(mask:Mask|undefined,field:Pick<Heightfield,'width'|'depth'|'x'|'z'|'flipX'|'flipZ'>,
 crop?:HeightSource['crop']){
 if(!mask)return
 const m=cropImage({...field,heights:mask.heights,sourceWidth:mask.width,sourceDepth:mask.depth,
  min:0,max:65535,invert:false,sampling:mask.sampling??'nearest'},crop)
 const unknown=mask.unknown
 return (x:number,z:number)=>{
  if(unknown!==undefined&&m.sampling==='linear'){
   // Never interpolate a no-data token into a usable weight.
   const sw=m.sourceWidth!,sd=m.sourceDepth!
   const source=(pos:number,n:number,s:number,flip=false)=>{
    const i=flip?n-1-pos:pos
    return Math.max(0,Math.min(s-1,((2*i+1)*s-n)/(2*n)))
   }
   const u=source(x-field.x,m.width,sw,m.flipX),v=source(z-field.z,m.depth,sd,m.flipZ)
   for(const j of [Math.floor(v),Math.ceil(v)])for(const i of [Math.floor(u),Math.ceil(u)])
    if(m.heights[j*sw+i]===unknown)return
  }
  const value=sampleHeight(m,x,z)
  return value===unknown&&m.sampling!=='linear'?undefined:value
 }
}
const labels=['zone','weight','wet','preserve'] as const
export function applyImage(spec:HeightSource|StrataSource,target:TerrainGrid,sink:TerrainSink,report:SourceReport){
 const {area,catalog}=target,{baseY}=spec
 const source=spec.kind==='heightmap'?spec:undefined,crop=source?.crop
 const field=source?cropImage(source.field,crop):undefined
 const painting=spec.kind==='strata'
 const footprint=field??{x:area.minX,z:area.minZ,width:area.maxX-area.minX+1,depth:area.maxZ-area.minZ+1}
 const {x:minX,z:minZ,width,depth}=footprint,maxX=minX+width-1,maxZ=minZ+depth-1
 const masks=labels.flatMap(k=>spec[k]?[{key:k,read:maskSampler(spec[k],footprint,crop)!}]:[])
 const {heights,index,water,factors}=relief({minX,maxX,minZ,maxZ})
 const skip=new Uint8Array(width*depth)
 const zone=spec.zone?new Uint16Array(width*depth):undefined
 const weights=spec.weight?new Uint16Array(width*depth):undefined
 const resolver=materialResolver(catalog?.blocks)
 const {recipe,layers}=compileRecipe(spec.recipe??defaultRecipe(),catalog?.blocks)
 const publicY=Math.max(target.minY,area.minY)
 const inArea=(x:number,z:number)=>x>=area.minX&&x<=area.maxX&&z>=area.minZ&&z<=area.maxZ
 if(baseY<target.minY||baseY>target.maxY)throw Error('填充底界超出世界高程')
 if(minX>area.maxX||maxX<area.minX||minZ>area.maxZ||maxZ<area.minZ)throw Error('高度图与可编辑范围不相交')
 if(source&&field){
  const sw=field.sourceWidth??width,sd=field.sourceDepth??depth
  const kept=Math.min(sw,width)*Math.min(sd,depth)
  const clipped=source.field.heights.length-sw*sd
  if(clipped)report.losses['裁剪移除的源像素']=clipped
  if(sw*sd>kept)report.losses['缩小后减少的独立采样点']=sw*sd-kept
  if(width*depth>kept)report.losses[field.sampling==='nearest'?'放大后重复采样的列':'放大后新增插值列']=width*depth-kept
  const inside=(Math.min(maxX,area.maxX)-Math.max(minX,area.minX)+1)*(Math.min(maxZ,area.maxZ)-Math.max(minZ,area.minZ)+1)
  if(inside<width*depth)report.losses['未落入选区的列']=width*depth-inside
 }

 // Determine the entire input relief before evaluating the first output
 // stratum. A tile clipped at X=0 can still measure the west-side slope.
 for(let z=minZ;z<=maxZ;z++){
  sink.check()
  for(let x=minX;x<=maxX;x++){
   const i=index(x,z),inside=inArea(x,z)
   let wet=false
   for(const {key,read} of masks){
    const n=read(x,z)
    if(n===undefined){skip[i]=1;break}
    if(key==='preserve'&&n){skip[i]=2;break}
    if(key==='zone')zone![i]=n
    if(key==='weight')weights![i]=n
    if(key==='wet')wet=!!n
   }
   if(skip[i]){
    if(inside){
     if(skip[i]===1)report.unknown++
     else report.protected++
     sink.skip(skip[i]===1?'遮罩未提供数据':'保留遮罩',{x,y:publicY,z})
    }
    continue
   }
   const c=inside||painting||source?.relative?target.column(x,z):undefined
   if(c?.unknown||c?.ground===null&&(painting||source?.relative)){
    if(inside){report.unknown++;sink.issue(c?.unknown??'没有可用于相对映射的裸地',{x,y:publicY,z})}
    continue
   }
   const elevation=field?sampleHeight(field,x,z)+(source?.relative?c!.ground!:0):c!.ground!
   if(elevation<target.minY||elevation>target.maxY||elevation<baseY||
     inside&&(elevation<area.minY||elevation>area.maxY)){
    if(inside)sink.issue('目标高程低于填充底界或超出可编辑范围',{x,y:elevation,z})
    continue
   }
   heights[i]=elevation
   if(painting?(spec.wet?wet:c!.depth>0):wet&&source!.waterY!>elevation)water[i]=1
  }
 }
 for(let z=Math.max(minZ,area.minZ);z<=Math.min(maxZ,area.maxZ);z++){
  sink.check()
  for(let x=Math.max(minX,area.minX);x<=Math.min(maxX,area.maxX);x++){
   const i=index(x,z),y=heights[i]
   if(y===UNKNOWN_HEIGHT||skip[i])continue
   const c=target.column(x,z)
   if(c.artificial)report.artificial++
   if(c.vegetation)report.vegetation++
   const original=c.ground!==null?target.block(x,c.ground,z):undefined
   const p:RulePoint={...factors(x,z),depth:painting?c.depth:water[i]?source!.waterY!-y:0,
    original:original&&resolver(original).state,biome:target.biome(x,y,z),zone:zone?.[i],weight:weights&&weights[i]/65535}
   const spans=layers(p,baseY)
   const top=spans.reduce((hi,r)=>Math.max(hi,r.hi),y)
   if(top>area.maxY||top>target.maxY){
    sink.issue('覆盖物或水位超出目标高度',{x,y:top,z})
    continue
   }
   if(!painting&&c.top!==null&&c.top>area.maxY){
    sink.issue('原地表超出选区，不能安全挖填',{x,y:c.top,z})
    continue
   }
   if(!spans.some(s=>s.lo<=y&&s.hi>=y)){
    sink.skip('表层未命中规则，保留原列',{x,y,z})
    report.unmatched++
    continue
   }
   if(!painting&&c.artificial){
    sink.issue('目标列含人工结构，无法直接挖填',{x,y:c.top??y,z})
    continue
   }
   if(!painting&&p.depth&&!spans.some(s=>s.role==='water')){
    sink.issue('指定了湿区和水位，配方缺少对应水体层',{x,y,z})
    continue
   }

   let units=0,lowest=y+1
   for(const {id,role,material,lo,hi} of spans){
    if(role!=='cover'&&role!=='water')lowest=Math.min(lowest,lo)
    if(painting&&(spec.roles?!spec.roles.includes(role):role==='water'||role==='cover'))continue
    const start=Math.max(lo,publicY),end=Math.min(hi,area.maxY)
    if(start>end)continue
    report.coverage[id]=(report.coverage[id]??0)+1
    if(!painting&&material.length===1){
     sink.fill(x,z,start,end,material[0].state,id)
     units+=end-start+1
     continue
    }
    for(let h=start;h<=end;h++){
     const state=pickMaterial(material,recipe.seed,id,x,h,z)
     if(painting){
      const before=target.block(x,h,z)
      if(before===undefined){sink.issue('原方块未知，不能重绘地层',{x,y:h,z});continue}
      const m=resolver(before)
      const use=target.role?.(x,h,z)
      if(m.air||m.blockEntity||m.vegetation&&use!=='cover'||m.fluid!==(role==='water')||
         !groundMaterial(m,use)&&role!=='water'&&role!=='cover'||state===m.state)continue
      if(role==='cover'&&use!=='cover'&&m.id!=='minecraft:snow')continue
      const next=resolver(state)
      if(next.air||next.fluid!==m.fluid){sink.issue('材质重绘不能改变地层或水体范围',{x,y:h,z});continue}
     }
     sink.set(x,h,z,state,id)
     units++
    }
   }
   if(lowest>Math.max(baseY,publicY)){
    report.unmatched+=lowest-Math.max(baseY,publicY)
    report.first['未覆盖地层']??={x,y:lowest-1,z}
   }
   // Unspecified lowlands stay dry. Only explicit wet areas receive water.
   if(!painting&&c.top!==null&&c.top>top){
    sink.fill(x,z,top+1,c.top,AIR,'excavate')
    units+=c.top-top
   }
   if(units){report.columns++;report.copied+=units}
  }
 }
}
