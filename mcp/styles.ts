import {randomUUID} from 'node:crypto'
import type {Args} from '../src/agent-plan'
import {cleanName} from '../src/design-limits'
import type {Item,Project} from '../src/model'
import {editStyle,extractStyle,listStyles} from '../src/styles/presets'
import {previewStyle,styleProject} from '../src/styles/preview'
import {styleMaterialIssues} from '../src/styles/paint'
import {buildingKeys,roadKeys,exampleIds} from '../src/styles/data'
import type {StyleEdit,StylePreview,StylePreset,StyleRequest} from '../src/styles/types'
import {verifySite} from '../src/urban/evidence'
import {sampling} from './map'
import {refresh,type Context} from './district'

const describe=(p:Project,s:StylePreset)=>({...s,name:cleanName(s.name),builtin:exampleIds.some(id=>id===s.id),materials:styleMaterialIssues(p,s)})

export function stylePage(p:Project,a:Args){
 const list=listStyles(p),offset=a.offset??0,limit=a.limit??20
 return {total:list.length,offset,styles:list.slice(offset,offset+limit).map(s=>describe(p,s)),hasMore:offset+limit<list.length}
}

export function changePreset(p:Project,input:Args){
 const {revision:_,...edit}=input
 const keys:Record<string,string[]>={
  create:['draft'],extract:['objectId','name'],copy:['ref','name'],rename:['ref','name'],update:['ref','draft'],delete:['ref']
 }
 const fields=keys[edit.action]
 if(!Object.hasOwn(keys,edit.action)||Object.keys(edit).some(k=>k!=='action'&&!fields.includes(k))||
    fields.some(k=>edit[k]===undefined))throw Error('风格操作参数不完整或含多余字段')
 let next:Project
 if(edit.action==='extract'){
  const target=p.objects.find(o=>o.id===edit.objectId&&!o.hidden)
  if(!target)throw Error('找不到可见的风格源对象')
  next=editStyle(p,{action:'create',draft:extractStyle(target,edit.name)})
 }else next=editStyle(p,edit as StyleEdit)
 const current=edit.action==='delete'?undefined:edit.action==='extract'||edit.action==='create'||edit.action==='copy'?
  next.stylePresets?.at(-1):next.stylePresets?.find(s=>s.id===edit.ref.id)
 return {next,result:{changed:next!==p,style:current?describe(next,current):null}}
}

function delta(before:Item,after:Item){
 const keys=before.kind==='road'?roadKeys:[...buildingKeys,'facade','finish']
 const fields=keys.filter(k=>Reflect.get(before,k)!==Reflect.get(after,k))
 const values=(item:Item)=>Object.fromEntries(fields.map(k=>[k,Reflect.get(item,k)??null]))
 return {id:before.id,name:cleanName(before.name),kind:before.kind,before:values(before),after:values(after)}
}

export class StyleReviews {
 private reviews=new Map<string,StylePreview>()
 clear(){this.reviews.clear()}
 get(id:string){
  const r=this.reviews.get(id)
  if(!r)throw Error('风格预览已过期或已取消')
  return r
 }
 cancel(id:string){
  this.get(id)
  this.reviews.delete(id)
  return {cancelled:true,previewId:id}
 }
 async preview(ctx:Context,request:StyleRequest,check:()=>void){
  await refresh(ctx)
  const r=await previewStyle(sampling(ctx),request,{signal:ctx.signal})
  check()
  const previewId=randomUUID(),old=new Map(ctx.project.objects.map(o=>[o.id,o]))
  if(this.reviews.size>=4)this.reviews.delete(this.reviews.keys().next().value!)
  this.reviews.set(previewId,r)
  return structuredClone({previewId,ready:r.ready,affected:r.affected,materials:r.materials,ref:r.request.ref,
   skippedCount:r.skipped.length,skipped:r.skipped.slice(0,128).map(o=>({...o,name:cleanName(o.name)})),
   issueCount:r.issues.length,issues:r.issues.slice(0,128),
   changes:r.changes.slice(0,128).map(o=>delta(old.get(o.id)!,o))})
 }
 async accept(ctx:Context,id:string,confirm:unknown){
  if(confirm!==true)throw Error('请确认整片配色后设置 confirm=true')
  const preview=this.get(id)
  if(!preview.ready)throw Error('风格没有可应用的变更或未通过复核')
  await refresh(ctx)
  try{await verifySite(sampling(ctx),preview.evidence,{signal:ctx.signal})}
  catch(e){this.reviews.delete(id);throw e}
  ctx.signal.throwIfAborted()
  return {next:styleProject(ctx.project,preview),result:{applied:true,affected:[...preview.affected],saveRequired:true}}
 }
}
