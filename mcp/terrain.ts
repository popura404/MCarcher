import {randomUUID} from 'node:crypto'
import {readHeight} from '../world/height.cjs'
import {biomeIndex} from '../src/registry'
import {natureRequest,previewNature,acceptNature,inspectNature,type NaturePreview} from '../src/terrain/plan'
import type {Bounds} from '../src/model'
import {describeTerrain} from '../src/terrain/report'
import {parseRecipe} from '../src/terrain/recipes'
import {verifySite} from '../src/urban/evidence'
import {sampling} from './map'
import {refresh,type Context} from './district'
import {bytes} from './assets'

type Host=Context&{input:(relative:string)=>Promise<string>}
type Args=Record<string,any>

/** Resolve data-only resources once inside the workspace. Confirmation uses
 * that exact immutable image and recipe, even if a file is later replaced. */
async function inputs(ctx:Host,a:Args){
 const {revision,heightPath,recipePath,maskPaths,...params}=a
 const spec={...params.spec}
 if(heightPath!==undefined){
  if(spec.kind!=='heightmap'||spec.field?.heights!==undefined)throw Error('heightPath 只替代高度图 field 中的像素样本')
  const image=readHeight(await bytes(await ctx.input(heightPath),128,ctx.signal))
  const {minX:x,minZ:z}=params.area as Bounds
  const {width,depth,heights}=image
  spec.field={x,z,width,depth,invert:false,sampling:'linear',...spec.field,sourceWidth:width,sourceDepth:depth,heights}
 }
 if(recipePath!==undefined){
  if(spec.recipe)throw Error('请只选择一种配方来源')
  const data=await bytes(await ctx.input(recipePath),8,ctx.signal)
  spec.recipe=parseRecipe(JSON.parse(data.toString('utf8')),ctx.project.catalog?.blocks)
 }
 if(maskPaths!==undefined){
  for(const [k,file] of Object.entries(maskPaths)){
   if(!['wet','zone','preserve','weight'].includes(k)||typeof file!=='string'||spec[k]?.heights!==undefined)throw Error('遮罩类型或路径无效')
   const {width,depth,heights}=readHeight(await bytes(await ctx.input(file),128,ctx.signal))
   spec[k]={...spec[k],width,depth,heights}
  }
 }
 return natureRequest(ctx.project,{...params,spec})
}

export function terrainReport(c:NaturePreview,terrainId:string){
 const {stats,report,item,independent,ready,retained}=c
 const entries=(d:Record<string,number>)=>Object.fromEntries(Object.entries(d).sort((a,b)=>b[1]-a[1]).slice(0,128))
 return structuredClone({
  terrainId,ready,independent,objectId:item?.id,operation:item?.nature?.operation,area:item?.nature?.area,
  retained:retained.slice(0,128),retainedCount:retained.length,report,...(c.replacement?{replacement:c.replacement}:{}),
  stats:{...stats,rules:entries(stats.rules),materials:entries(stats.materials)},
  hint:independent?'复核后用 save_project 携带 terrainId、confirm=true 和新路径保存独立工程，不切换草稿。':
   '复核后用 apply_terrain 携带 terrainId 和 confirm=true 确认一次可撤销的修改。另行保存和导出。'
 })
}
export class TerrainReviews{
 private readonly reviews=new Map<string,NaturePreview>()
 clear(){this.reviews.clear()}
 get(id:string){
  const c=this.reviews.get(id)
  if(!c)throw Error('自然环境预览已过期或已取消，请重新试算')
  return c
 }
 cancel(id:string){
  this.get(id)
  this.reviews.delete(id)
  return {terrainId:id,cancelled:true}
 }
 async preview(ctx:Host,a:Args,check:()=>void){
  const request=await inputs(ctx,a)
  await refresh(ctx)
  const c=await previewNature(sampling(ctx),request,{signal:ctx.signal})
  check()
  const id=randomUUID()
  if(this.reviews.size>=3)this.reviews.delete(this.reviews.keys().next().value!)
  this.reviews.set(id,c)
  return terrainReport(c,id)
 }
 async inspect(ctx:Host,a:Args,check:()=>void){
  const c=a.terrainId===undefined?undefined:this.get(a.terrainId)
  if(a.inspect?.kind==='biomes'){
   const ids=[...biomeIndex(ctx.project.catalog?.biomes)]
   return {ids:ids.slice(a.offset??0,(a.offset??0)+(a.limit??128)),total:ids.length}
  }
  const area=a.area??c?.item?.nature?.area
  if(!area)throw Error('取样需提供 area 或已通过检查的 terrainId')
  if(a.inspect?.kind==='section'&&(area.maxY-area.minY+1)*Math.max(area.maxX-area.minX+1,area.maxZ-area.minZ+1)>262144)
   throw Error('请缩小剖面高度或水平范围')
  await refresh(ctx)
  const site=sampling(ctx),options={signal:ctx.signal}
  if(c)await verifySite(site,c.evidence,options)
  const result=await inspectNature(site,area,a.inspect??{kind:'map'},options,c)
  check()
  if(c)this.get(a.terrainId)
  return structuredClone(describeTerrain(result,a))
 }
 async accept(ctx:Host,a:Args,check:()=>void,copy=false){
  if(a.confirm!==true)throw Error('须复核自然环境预览并显式设置 confirm=true')
  const c=this.get(a.terrainId)
  if(copy!==c.independent)throw Error(copy?'仅独立地形副本可直接另存':'请用 save_project 指定新路径另存独立副本')
  await refresh(ctx)
  const next=await acceptNature(sampling(ctx),c,{signal:ctx.signal})
  check()
  this.get(a.terrainId)
  return {next,result:{applied:true,objectId:c.item!.id,terrainId:a.terrainId,changed:c.stats.changed,
   biomes:c.stats.biomes,saveRequired:true}}
 }
}
