import {randomUUID} from 'node:crypto'
import type {Args} from '../src/agent-plan'
import {previewNetwork,networkProject,verifySite,type NetworkReview,type NetworkSpec} from '../src/transport/plan'
import {networkReport} from '../src/transport/report'
import {refresh,type Context} from './district'
import {sampling} from './map'

export class NetworkReviews{
 private reviews=new Map<string,NetworkReview>()
 clear(){this.reviews.clear()}
 get(id:string){
  const v=this.reviews.get(id)
  if(!v)throw Error('路网预览不存在、已失效或已取消')
  return v
 }
 async preview(ctx:Context,spec:NetworkSpec,check:()=>void){
  await refresh(ctx)
  const c=await previewNetwork(sampling(ctx),spec,{signal:ctx.signal})
  check()
  const networkId=randomUUID()
  if(this.reviews.size>=3)this.reviews.delete(this.reviews.keys().next().value!)
  this.reviews.set(networkId,c)
  return {networkId,...networkReport(ctx.project,c)}
 }
 async inspect(ctx:Context,a:Args,check:()=>void){
  if(a.networkId){
   if(a.area||a.routes)throw Error('查询已试算方案时请沿用原选区和路线')
   return networkReport(ctx.project,this.get(a.networkId),a)
  }
  if(!a.area)throw Error('请给出范围 area 或预览编号 networkId')
  await refresh(ctx)
  const c=await previewNetwork(sampling(ctx),{area:a.area,routes:a.routes},{signal:ctx.signal})
  check()
  return networkReport(ctx.project,c,a)
 }
 cancel(id:string){
  this.get(id);this.reviews.delete(id)
  return {cancelled:true,networkId:id}
 }
 async accept(ctx:Context,a:Args,check:()=>void){
  const c=this.get(a.networkId)
  if(!c.ready||a.confirm!==true)throw Error('路网未通过复核或未显式确认')
  await refresh(ctx)
  await verifySite(sampling(ctx),c.evidence,{signal:ctx.signal})
  check()
  this.get(a.networkId)
  const next=networkProject(ctx.project,c)
  return {next,result:{applied:true,ids:c.roads.map(o=>o.id),removed:c.remove,batches:c.batches}}
 }
}
