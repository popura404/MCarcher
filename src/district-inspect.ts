import type {SamplingContext} from './agent-sample'
import {auditDistrict} from './district-audit'
import {auditEstate} from './estate/audit'
import type {EstateRecord} from './estate/types'
import {sidewalkProfiles} from '../engine/index.ts'
import {auditWalkWidth} from './streets/width'

/** Shared read-only tool dispatch. Geometry can only come from a saved
 * record or the host's cached review, never from an inspection request. */
export async function inspectDistrict(ctx:SamplingContext,args:Record<string,unknown>,signal:AbortSignal,candidate?:EstateRecord){
 if(args.mode==='sidewalkWidth'){
  const road=ctx.project.objects.find(o=>o.id===args.roadId)
  if(!road||road.kind!=='road'||road.network||road.hidden||
    Object.keys(args).some(k=>!['mode','roadId','clearWidth'].includes(k)))
   throw Error('sidewalkWidth 请提供可见的普通道路 roadId 和可选净宽 clearWidth')
  const min=road.sidewalkProfile?sidewalkProfiles[road.sidewalkProfile].clear:Math.min(2,road.sidewalk||1)
  const target=args.clearWidth===undefined?min:args.clearWidth
  if(typeof target!=='number'||target<min)throw Error('净宽不能低于道路预设的 '+min+' 格')
  return {mode:args.mode,roadId:road.id,...auditWalkWidth(ctx.project,road,target,signal)}
 }
 if(args.mode!=='estateExit')return auditDistrict(ctx,args,signal)
 signal.throwIfAborted()
 const {estateKey,includePath}=args
 if(Object.keys(args).some(k=>!['mode','estateKey','includePath'].includes(k))||
    typeof estateKey!=='string'||!/^[-.\w]{1,128}$/.test(estateKey)||
    includePath!==undefined&&typeof includePath!=='boolean')
  throw Error('estateExit 请提供 estateKey 和可选的 includePath，不接受其他几何或半径参数')
 const matches=(candidate?[candidate]:ctx.project.estates??[]).filter(r=>r.spec.estate.key===estateKey)
 if(matches.length!==1)throw Error('未找到唯一的小区记录，请核对 estateKey 与候选方案')
 const report=await auditEstate(ctx.project,matches[0],signal)
 if(!includePath)for(const b of report.access.buildings){delete b.path;delete b.pathTruncated}
 return structuredClone({mode:'estateExit',estateKey,...report})
}
