import {adapterSummary,refreshPacks,validateAdapter} from '../world/adapters.cjs'
import {packList,packSummary,listGenerators} from '../world/packs.cjs'
import {assertCurrentGenerator} from '../world/pack-host.cjs'
import {randomUUID} from 'node:crypto'
import {join as joinPath} from 'node:path'
import {openWorld,type World} from '../world/index.cjs'
import {fresh,uid,touches,dims,projectFormat,type Project,type Bounds} from '../src/model'
import {changedItems,detachGroup,removeGroup} from '../src/assembly'
import {baseBlocks} from '../src/registry'
import {proposal,schema,cleanName,operationRules} from '../src/planner'
import {reviewPlan,objectPage,objectInfo,buildingInfo,findMaterials,type Args} from '../src/agent-plan'
import {exercise,parseSkill} from '../src/skills'
import {editSelection} from '../src/selection'
import {fileFeatures,requiresNewFile} from '../src/assembly-data'
import {templateScope} from '../src/template-scope'
import {workspace,type SavedFile} from './workspace'
import {createSkills} from './skills'
import {queryMap,sceneIndex,advanceIndex,sampling} from './map'
import {inspectRoad} from './road'
import {inspectDistrict} from '../src/district-inspect'
import {entryReview} from '../src/district-plan'
import {replaySource,savedFills} from '../src/infill/record'
import {fillStreets} from '../src/infill/types'
import {historyWarning,needsDraftReview,reviewDraft,reviewedDraft} from '../src/estate/draft'
import {roadReviewError} from '../src/estate/road-review'
import {changeStreetBinding} from '../src/streets/dependencies'
import {importAsset,exportDesign} from './assets'
import {PatchPreviews} from './patch-previews'
import {TerrainReviews} from './terrain'
import {NetworkReviews} from './network'
import {proposedItems,savedCities} from '../src/city/revisit'
import {savedEstates} from '../src/estate/spec'
import {savedLandscapes,savedStreets} from '../src/streets/spec'
import {DistrictReviews} from './district'
import type {DistrictSpec} from '../src/urban/types'
import {changePreset,stylePage,StyleReviews} from './styles'

// One immutable host snapshot per process. Record IDs during validation so
// discovery does not need to expand all district templates a second time.
const documentNames=new Map<string,string>()
// Match the normal Windows Electron profile. Only pack data is read here.
// Independent clients still choose their own explicit document allowlist.
const packHome=process.env.MCARCHER_PACK_HOME||(process.platform==='win32'&&process.env.APPDATA
 ?joinPath(process.env.APPDATA,'MCarcher'):undefined)
refreshPacks(text=>{
 const {name}=parseSkill(text)
 documentNames.set(text,name)
 return {name}
},packHome)
const startupPacks=packList()

type Options={root:string,cacheMiB?:number,project?:string,world?:string,dimension?:string,enabled?:string[],chunkEdits?:'copy'|'in_place'}
const defaults=Object.fromEntries(baseBlocks.map(b=>[b.id,b.name||b.id.slice(10)]))
const selectionFields:Record<string,string[]>={
 inspect:[],copy:['target','includeAir'],move:['target','includeAir'],fill:['state'],clear:[],replace:['state','match']
}
function checkBox(box:Bounds){
 if(dims(box).some(n=>n<1))throw Error('area must be ordered: min <= max on all axes')
}
function describeSchema(topic='all'){
 const all=topic==='all'
 return {operations:schema.operations.filter(op=>all||op.type.split('.')[0]===topic),
  rules:operationRules(topic),limits:schema.limits}
}
type Prepared={objects:Project['objects'],report:ReturnType<typeof reviewPlan>,ids:string[],planId:string,
 groups:{rootId:string,childIds:string[]}[],closure?:true}

export async function createSession(opts:Options){
 const disk=workspace(opts.root),skills=createSkills(opts.root,opts.enabled,documentNames)
 const prefix=randomUUID().slice(0,12)
 let counter=0
 const revision=()=>prefix+'-'+counter
 let project=fresh('MCarcher'),world:World|undefined,file:SavedFile|undefined
 let saved=project,fileFormat=project.format,savedFeatures=fileFeatures(project)
 const terrain=new TerrainReviews()
 const networks=new NetworkReviews()
 const undo:Project[]=[],redo:Project[]=[]
 const plans=new Map<string,Prepared>()
 const districts=new DistrictReviews()
 const styleReviews=new StyleReviews()
 let patchPreviews=new PatchPreviews()
 let catalog:Project['catalog'],names:Record<string,string>=defaults
 function labels(){
  if(catalog!==project.catalog){
   catalog=project.catalog
   names=catalog?{...defaults,...Object.fromEntries(catalog.blocks.map(b=>[b.id,b.name||b.id])),...catalog.names}:defaults
  }
  return names
 }
 function advance(){
  counter++
  plans.clear()
  districts.clear()
  terrain.clear()
  networks.clear()
  styleReviews.clear()
  patchPreviews=new PatchPreviews()
 }
 function commit(next:Project,barrier=false){
  advanceIndex(project,next)
  if(barrier)undo.length=0
  else{
   undo.push(project)
   if(undo.length>12)undo.shift()
  }
  redo.length=0
  project=next
  advance()
 }
 function status(){
  const info=world?.info
  return {project:cleanName(project.name),file:file?.relative??null,dirty:saved!==project,format:projectFormat(project.objects,project.patches),
   cityPlans:savedCities(project),estates:savedEstates(project),fills:savedFills(project),streets:savedStreets(project),landscapes:savedLandscapes(project),chunkEdits:opts.chunkEdits??'copy',
   ground:project.ground,objects:project.objects.length,zones:project.zones.length,templates:project.library.length,
   pendingPatches:project.patches.filter(h=>h.status==='pending').length,undo:undo.length,redo:redo.length,
   world:info?{name:cleanName(info.name),dimension:info.dimension,spawn:info.spawn,dataVersion:info.dataVersion,
    minY:info.minY,maxY:info.maxY,regions:info.regionCount,chunkBounds:info.bounds,cache:world!.stats()}:null}
 }
 async function open(a:Args,signal:AbortSignal){
  if(a.mode==='refresh'){
   if(!world||!project.world)throw Error('No linked world')
  }else if(project!==saved&&!a.discard)throw Error('Unsaved changes. Call save_project first or explicitly set discard=true.')
  let next=fresh(a.name||'MCarcher'),nextFile:SavedFile|undefined
  if(a.mode==='open'){
   if(!a.path)throw Error('Provide a .mcs path')
   const loaded=await disk.load(a.path)
   next=loaded.project;nextFile=loaded.file
   if(a.worldPath&&!next.world)throw Error('worldPath only relocates a linked world')
  }else if(a.mode==='refresh'){next=project;nextFile=file}
  else if(a.mode==='new')next.ground=a.ground??64
  else if(a.mode!=='world')throw Error('Invalid project mode')
  let linked:World|undefined
  try{
   if(a.mode==='world'||next.world){
    const ref=next.world
    const relative=a.mode==='world'?a.path:(a.mode==='open'?a.worldPath:undefined)??ref?.path
    if(!relative)throw Error('Provide a relative world directory')
    linked=await openWorld(await disk.input(relative),ref?.dimension??a.dimension,{cacheMiB:opts.cacheMiB??64})
    const {name,dimension,dataVersion}=linked.info
    if(ref&&(ref.name!==name||ref.dimension!==dimension||ref.dataVersion!==dataVersion))
     throw Error('World name, dimension or data version does not match this project')
    if(!ref)next.name=a.name||name
    next={...next,world:{path:relative,name,dimension,dataVersion}}
   }
   signal.throwIfAborted()
  }catch(e){await linked?.close();throw e}
  const prior=world,dirty=project!==saved
  world=linked;project=next;file=nextFile
  if(a.mode!=='refresh'){
   fileFormat=next.format
   savedFeatures=fileFeatures(next)
  }
  if(a.mode!=='refresh'||!dirty)saved=next
  if(a.mode==='open'&&a.worldPath)saved=fresh()
  undo.length=0;redo.length=0;advance()
  await prior?.close()
  return status()
 }
 function nearby(a:Args){
  if((a.x===undefined)!==(a.z===undefined))throw Error('Provide both x and z')
  const x=a.x??world?.info.spawn.x??0,z=a.z??world?.info.spawn.z??0,r=a.radius??128
  const box={minX:x-r,minZ:z-r,maxX:x+r,maxZ:z+r,minY:-4096,maxY:4096}
  const objects=sceneIndex(project).query(box)
  const zones=project.zones.filter(b=>touches(b,box))
  const offset=a.offset??0,limit=a.limit??16
  return {x,z,radius:r,ground:project.ground,...objectPage({...project,objects},{offset,limit}),
   zoneCount:zones.length,zones:zones.slice(offset,offset+limit).map(({id,name,minX,minY,minZ,maxX,maxY,maxZ})=>
    ({id,name:cleanName(name),minX,minY,minZ,maxX,maxY,maxZ})),
   templateCount:project.library.length,library:project.library.slice(offset,offset+limit).map((t,i)=>({
    index:offset+i,name:cleanName(t.name),width:t.width,height:t.height,depth:t.depth
   }))}
 }
 function prepare(a:Args):Prepared{
  if(!!a.template===!!a.operations)throw Error('Supply operations OR template with origin')
  if(!!a.template!==!!a.origin)throw Error('Only template requires origin={x,y,z}')
  if(a.variant!==undefined&&!a.template)throw Error('variant requires template')
  if(a.area)checkBox(a.area)
  const text=a.template?exercise(skills.get(a.template),a.origin,a.variant):JSON.stringify({operations:a.operations})
  const plan=proposal(text,project,a.area,labels())
  const report=reviewPlan(plan,project,box=>sceneIndex(project).query(box))
  const lo=world?.info.minY??-64,hi=world?.info.maxY??319
  if(report.changed.some(o=>o.bounds.minY<lo||o.bounds.maxY>hi)){
   report.valid=false;report.issues.push('Design exceeds world height '+lo+'..'+hi)
  }
  const changed=changedItems(project.objects,plan.objects)
  const rootIds=changed.map(o=>o.kind==='prefab'&&o.binding?o.binding.parentId:o.id)
  for(let i=0;i<report.changed.length;i++){
   const item=report.changed[i]
   if(item.kind==='terrain')continue
   for(let j=0;j<i;j++){
    if(rootIds[i]===rootIds[j])continue
    const other=report.changed[j]
    if(other.kind==='terrain'||(other.kind==='road'&&item.kind==='road'))continue
    if(report.warnings.length<10&&touches(item.bounds,other.bounds))
     report.warnings.push('Check overlap: '+other.name+' / '+item.name)
   }
  }
  const ids=changed.map(o=>o.id)
  const groups=changed.flatMap(o=>o.kind==='building'&&o.assembly?[{rootId:o.id,childIds:Object.values(o.assembly.slots)}]:[])
  if(a.template){
   const scope=templateScope(JSON.parse(text).operations)
   if(scope)report.warnings.push(scope)
  }
  if(file&&!savedFeatures.sidewalkProfile&&changed.some(o=>o.kind==='road'&&o.sidewalkProfile))
   report.warnings.push('旧工程首次加入人行道铺装预设时须另存为新文件。')
  if(file&&!savedFeatures.sidewalkDetail&&changed.some(o=>o.kind==='road'&&o.sidewalkDetail))
   report.warnings.push('旧工程首次加入人行道构造时须另存为新文件。')
  if(!savedFeatures.shop&&changed.some(o=>o.kind==='building'&&o.assembly?.recipe==='shop-house'))
   report.warnings.push('商住楼联动需要 MCarcher v0.11.0 或更新版本。旧工程首次加入时须另存为新文件。')
  else if(groups.length&&projectFormat(project.objects)==='mc-map-studio-1')
   report.warnings.push('联动建筑需保存为 mc-map-studio-2，旧客户端无法打开。建议另存为新的 .mcs。')
  return {objects:plan.objects,report,ids,groups,planId:randomUUID()}
 }
 async function designCall(a:Args,apply:boolean,signal:AbortSignal){
  if(a.planId&&(a.template||a.variant!==undefined||a.origin||a.operations||a.area))throw Error('planId must be used alone with revision')
  const batch=a.planId?plans.get(a.planId):prepare(a)
  if(!batch)throw Error('Plan expired. Validate again or supply operations directly.')
  const confirmed=apply&&a.confirmEstateClosure===true
  if(confirmed&&(!a.planId||!batch.closure))throw Error('有意封门须先试算，核对风险后提交该方案的 planId')
  const {report,ids,groups,planId,objects}=batch
  if(!report.valid)return {applied:false,...report}
  const candidate={...project,objects}
  let next=candidate
  if(!apply||needsDraftReview(project,candidate)){
   const districtAudit=await entryReview(sampling({project:candidate,world,signal}),project.objects,signal)
   signal.throwIfAborted()
   if(a.revision!==revision()||a.planId&&plans.get(a.planId)!==batch)throw Error('Stale revision. Validate again.')
   const audit=districtAudit.estateRoads
   const blocked=districtAudit.supportIssue??districtAudit.greenery?.problem??roadReviewError(audit)
   const closable=!districtAudit.supportIssue&&!districtAudit.greenery?.problem&&!!audit?.mayConfirmClosure
   if(confirmed&&!closable)throw Error('封门复核结果已变化，请重新试算')
   if(!apply&&(!blocked||closable)){
    if(plans.size>=3)plans.delete(plans.keys().next().value!)
    plans.set(planId,closable?{...batch,closure:true}:batch)
   }
   if(blocked&&!confirmed)return {...report,applied:false,valid:false,issues:[...report.issues,blocked],districtAudit,
    ...(closable?{...(!apply?{planId}:{}),requiresEstateClosureConfirmation:true,
     warnings:[...report.warnings,'将使小区失去通行。仅在确需封门时，先核对试算的 planId，再显式确认。']}:{})}
   if(!apply)return {planId,ids,groups,...report,changed:report.changed.map((o,i)=>({...o,id:ids[i]})),districtAudit}
   next=reviewedDraft(candidate,audit,confirmed)
  }
  commit(next)
  return {applied:true,ids,groups,writes:report.generatedWrites,warnings:confirmed?
   [...report.warnings,'已按确认封门，小区待修复。移除阻挡并复核后才能恢复通行。']:report.warnings,...(!a.planId?{changed:report.changed}:{})}
 }
 // Ordinary tools do not inherit an exception from a different proposal.
 async function guarded(next:Project,signal:AbortSignal){
  const base=project
  if(!needsDraftReview(base,next))return next
  const review=await reviewDraft(base,next,()=>sampling({project:next,world,signal}),signal)
  return reviewedDraft(next,review)
 }
 async function ordinary(next:Project,expected:string,signal:AbortSignal){
  const checked=await guarded(next,signal)
  signal.throwIfAborted()
  if(expected!==revision())throw Error('Stale revision. Validate again.')
  commit(checked)
 }
 async function manage(a:Args,signal:AbortSignal){
  if(a.action==='undo'||a.action==='redo'){
   const [stack,dest]=a.action==='undo'?[undo,redo]:[redo,undo]
   const next=stack.at(-1)
   if(!next)throw Error('Nothing to '+a.action)
   // Restore only the original approved snapshot, including any recorded
   // closure. A prior damaged file must also remain recoverable by undo.
   const warning=await historyWarning(project,next,signal)
   signal.throwIfAborted()
   if(a.revision!==revision()||stack.at(-1)!==next)throw Error('Stale revision. Retry history operation.')
   advanceIndex(project,next)
   stack.pop();dest.push(project);project=next;advance()
   if(warning)return {...status(),historyWarning:warning}
  }else if(a.action==='detach_street'||a.action==='rebind_street'){
   const detach=a.action==='detach_street'
   if(!a.id||detach&&a.targetRoadId!==undefined||!detach&&!a.targetRoadId)throw Error('请指定原道路 id，改绑时另需 targetRoadId')
   const next=changeStreetBinding(project,a.id,a.targetRoadId,signal)
   await ordinary(next,a.revision,signal)
  }else if(a.action==='remove'){
   if(!a.ids?.length)throw Error('Expected ids')
   let objects=project.objects
   for(const id of new Set(a.ids)){
    const o=objects.find(o=>o.id===id)
    if(!o||o.locked||o.hidden)throw Error('Object missing, hidden or locked')
    objects=removeGroup({...project,objects},o)
   }
   await ordinary({...project,objects},a.revision,signal)
  }else if(a.action==='detach_group'){
   const o=project.objects.find(o=>o.id===a.id&&!o.hidden)
   if(!o)throw Error('Expected visible group member id')
   await ordinary({...project,objects:detachGroup(project,o)},a.revision,signal)
  }else if(a.action==='protect'){
   if(!a.area)throw Error('Expected area')
   checkBox(a.area)
   const zone={...a.area,id:uid(),name:a.name||'Protected'}
   await ordinary({...project,zones:[...project.zones,zone]},a.revision,signal)
   return {id:zone.id,protected:true}
  }else if(a.action==='unprotect'){
   const zones=project.zones.filter(z=>z.id!==a.id)
   if(!a.id||zones.length===project.zones.length)throw Error('Unknown zone id')
   await ordinary({...project,zones},a.revision,signal)
  }else throw Error('Unknown draft action')
  return status()
 }

 async function chunks(a:Args,write:boolean,signal:AbortSignal){
  if(!world||!project.world)throw Error('Open a linked world first')
  if((a.rect===undefined)===(a.chunks===undefined))throw Error('Provide rect OR chunks')
  const {mode,rect,chunks}=a
  const selection={mode,rect,chunks,zones:project.zones,signal}
  // Recheck the linked path in case a directory became a junction since open.
  await disk.input(project.world.path)
  if(!write)return world.manageChunks({...selection,action:mode===undefined?'inspect':'preview'})
  if(mode!=='copy'&&mode!=='in_place')throw Error('Expected chunk deletion mode copy or in_place')
  if(mode==='in_place'&&opts.chunkEdits!=='in_place')
   throw Error('In-place chunk edits are disabled. Preview and delete in copy mode or start with --chunk-edits in_place.')
  if(!a.confirm)throw Error('Pass confirm from inspect_chunks with the same mode and selection')
  const parent=await disk.outputParent(a.parent)
  signal.throwIfAborted()
  const result=await world.manageChunks({...selection,action:'delete',parent,confirm:a.confirm})
  if(mode==='in_place'){
   // The world cache was refreshed by manageChunks. Invalidate draft plans
   // computed against the previous terrain, just as for open_project refresh.
   undo.length=redo.length=0
   advance()
  }
  return a.parent===undefined?result:{...result,parent:a.parent}
 }

 async function dispatch(name:string,a:Args,signal:AbortSignal):Promise<object>{
  const ctx={project,world,signal,input:disk.input,output:disk.output}
  switch(name){
   case 'studio_status':return {...status(),adapters:adapterSummary(),packs:packSummary(),generators:listGenerators()}
   case 'list_styles':return stylePage(project,a)
   case 'read_map':return nearby(a)
   case 'edit_selection':{
    const {action,area,revision:expected,dryRun:preview,...fields}=a
    if(!area||!Object.hasOwn(selectionFields,action))throw Error('Expected selection action and area')
    checkBox(area)
    const allowed=selectionFields[action]
    for(const key of Object.keys(fields))if(!allowed.includes(key))throw Error(action+' does not accept '+key)
    for(const key of allowed)if(key!=='includeAir'&&fields[key]===undefined)throw Error(action+' requires '+key)
    const dryRun=action==='inspect'||preview!==false
    const start=revision()
    if((!dryRun||expected!==undefined)&&expected!==start)throw Error('Stale revision. Preview the selection again.')
    const {items,summary}=await editSelection(sampling(ctx),{action,area,...fields},signal)
    signal.throwIfAborted()
    if(start!==revision())throw Error('Stale revision. Preview the selection again.')
    const applied=!dryRun&&items.length>0
    if(items.length){
     const next=await guarded({...project,objects:[...project.objects,...items]},signal)
     signal.throwIfAborted()
     if(start!==revision())throw Error('Stale revision. Preview the selection again.')
     if(applied)commit(next)
    }
    return {...summary,action,dryRun,applied,ids:applied?items.map(o=>o.id):[]}
   }
   case 'inspect_chunks':return chunks(a,false,signal)
   case 'design_schema':return describeSchema(a.topic)
   case 'list_objects':return objectPage(project,a)
   case 'read_object':return objectInfo(project,a)
   case 'inspect_building':return buildingInfo(project,a)
   case 'inspect_road':return inspectRoad(ctx,a)
   case 'search_blocks':return findMaterials(project,labels(),a)
   case 'list_skills':return skills.list(a)
   case 'read_skill':return skills.read(a)
   case 'read_blocks':case 'read_surface':case 'capture_view':{
    const data=await queryMap(ctx,name,a)
    if('image' in data){
     const {image,...meta}=data
     return {...meta,imageBase64:image.data}
    }
    return data
   }
  }
  if(a.revision!==revision())throw Error('Stale revision. Call studio_status and re-read affected objects.')
  const checkRevision=()=>{
   signal.throwIfAborted()
   if(a.revision!==revision())throw Error('Stale revision. 工程已更改，请重新规划。')
  }
  const checkDistrict=(spec:DistrictSpec)=>{
   checkRevision()
   // Only a disk-backed snapshot needs a second source check. In-memory
   // providers are checked directly by districtSpec against their own data.
   const pin=spec.estate?.generator??spec.parameterPack
   if(pin&&startupPacks&&startupPacks===packList()){
    try{assertCurrentGenerator(pin,validateAdapter,parseSkill,packHome)}
    catch(e){districts.expirePack(pin.ref);throw e}
   }
  }
  switch(name){
   case 'open_project':return open(a,signal)
   case 'save_project':{
    if(a.terrainId!==undefined){
     if(!a.path)throw Error('请提供独立地形的 .mcs 新路径')
     const {next}=await terrain.accept(ctx,a,checkRevision,true)
     const copy=await disk.save(next,a.path,undefined,signal)
     terrain.cancel(a.terrainId)
     return {path:copy.file.relative,bytes:copy.bytes,format:projectFormat(next.objects),independent:true,dirty:saved!==project}
    }
    if(a.confirm!==undefined)throw Error('仅另存独立自然图层时需要 confirm')
    const format=projectFormat(project.objects,project.patches)
    const features=fileFeatures(project)
    if(file&&requiresNewFile(fileFormat,format,savedFeatures,features)&&(!a.path||a.path===file.relative)){
     const reason=features.infill&&!savedFeatures.infill&&!features.estate&&!features.landscape?'首次保存街区填充记录':
      features.pendingClosure&&!savedFeatures.pendingClosure?'首次保存待修复的封门小区':
      features.estate&&!savedFeatures.estate?'首次保存住宅小区':
      features.estateStyle&&!savedFeatures.estateStyle?'首次保存小区年代或建筑包':
      features.advancedEstate&&!savedFeatures.advancedEstate?'首次保存多侧门、开放院界或单楼台基':
      features.customDoors&&!savedFeatures.customDoors?'首次保存独立入口配置':
      features.advancedGreen&&!savedFeatures.advancedGreen?'首次保存高级绿化或街景':
      features.street&&!savedFeatures.street?'首次保存街道绿化':
      features.landscape&&!savedFeatures.landscape?'首次保存公共绿化':
      features.sidewalkDetail&&!savedFeatures.sidewalkDetail?'首次保存人行道构造':
      features.sidewalkProfile&&!savedFeatures.sidewalkProfile?'首次保存人行道铺装预设':
      features.entrance&&!savedFeatures.entrance?'首次保存台基与入口':
      features.specialEntrance&&!savedFeatures.specialEntrance?'首次保存特殊基座或扩展门廊':
      features.infill&&!savedFeatures.infill?'首次保存街区填充记录':
      features.shop&&!savedFeatures.shop?'首次使用商住楼联动':
      features.frontage&&!savedFeatures.frontage?'首次保存临街立面变化参数':'首次升级 '+format
     throw Error(reason+' 需指定新文件名，旧文件将保留')
    }
    const savedFile=await disk.save(project,a.path??file?.relative,file,signal)
    fileFormat=format
    savedFeatures=features
    saved=project;file=savedFile.file
    advance()
    return {path:file.relative,bytes:savedFile.bytes,format,dirty:false}
   }
   case 'manage_design':return manage(a,signal)
   case 'edit_style':{
    const {next,result}=changePreset(project,a)
    if(next!==project)commit(next)
    return result
   }
   case 'preview_style':return styleReviews.preview(ctx,{ref:a.ref,target:a.target,excludeIds:a.excludeIds,grade:a.grade},checkRevision)
   case 'cancel_style':return styleReviews.cancel(a.previewId)
   case 'apply_style':{
    const {next,result}=await styleReviews.accept(ctx,a.previewId,a.confirm)
    checkRevision()
    styleReviews.get(a.previewId)
    await ordinary(next,a.revision,signal)
    return result
   }
   case 'delete_chunks':return chunks(a,true,signal)
   case 'preview_network':return networks.preview(ctx,a.spec,checkRevision)
   case 'inspect_network':return networks.inspect(ctx,a,checkRevision)
   case 'cancel_network':return networks.cancel(a.networkId)
   case 'apply_network':{
    const {next,result}=await networks.accept(ctx,a,checkRevision)
    checkRevision()
    networks.get(a.networkId)
    await ordinary(next,a.revision,signal)
    return result
   }
   case 'preview_terrain':return terrain.preview(ctx,a,checkRevision)
   case 'inspect_terrain':return terrain.inspect(ctx,a,checkRevision)
   case 'cancel_terrain':return terrain.cancel(a.terrainId)
   case 'apply_terrain':{
    const {next,result}=await terrain.accept(ctx,a,checkRevision)
    checkRevision()
    terrain.get(a.terrainId)
    await ordinary(next,a.revision,signal)
    return result
   }
   case 'interpret_district':return districts.interpret(ctx,a.prompt,a.base,a.districtId,a.reply)
   case 'replan_district':return districts.revise(ctx,a.districtId,a.edit,checkDistrict)
   case 'plan_district':{
    const {revision:_,...params}=a
    return districts.preview(ctx,params,checkDistrict)
   }
   case 'cancel_district':return districts.cancel(a.districtId)
   case 'apply_district':{
    const {next,result}=await districts.accept(ctx,a.districtId,a.confirm,checkRevision)
    checkDistrict(districts.get(a.districtId).spec)
    commit(next)
    return result
   }
   case 'inspect_district':{
    const {revision:expected,planId,districtId,...args}=a
    if(planId!==undefined&&districtId!==undefined)throw Error('请只提供 planId 或 districtId 其中一个')
    const district=districtId===undefined?undefined:districts.get(districtId)
    const fill=district?.fill,estate=district?.estate?.record??fill?.estates.find(e=>e.spec.estate.key===args.estateKey)
    if(district&&args.mode==='estateExit'&&!estate)throw Error('此候选没有可复核的小区记录')
    const plan=planId===undefined?undefined:plans.get(planId)
    if(planId!==undefined&&!plan)throw Error('Plan expired. Validate again before inspecting.')
    const street=district?.street?.record
    const base=district?.spec.fill?.mode==='replay'?replaySource(project,district.spec.fill.from!):project
    const scene=plan?{...project,objects:plan.objects}:district?{...base,objects:proposedItems(project,district),
     ...(street?{streets:[...base.streets?.filter(r=>r.spec.roadId!==street.spec.roadId)??[],street]}:{}),
     ...(fill?{estates:[...base.estates??[],...fill.estates],streets:[...base.streets??[],...fillStreets(fill)],
      landscapes:[...base.landscapes??[],...fill.landscapes]}:{})}:project
    const report=await inspectDistrict(sampling({...ctx,project:scene}),args,signal,estate)
    signal.throwIfAborted()
    if(revision()!==expected||plan&&plans.get(planId)!==plan)throw Error('Stale district inspection. Retry with the current revision.')
    if(district)districts.get(districtId)
    return {scope:plan||district?'candidate':'draft',...report}
   }
   case 'validate_design':case 'apply_design':return designCall(a,name==='apply_design',signal)
   case 'import_asset':{
    const {project:next,result}=await importAsset(ctx,a)
    signal.throwIfAborted()
    const box='bounds' in result?result.bounds:undefined
    if(box&&project.zones.some(z=>touches(z,box)))
     throw Error('Terrain overlaps a protected area')
    // An imported catalog or heightmap may itself be tens of MiB. Keep
    // only one pre-import snapshot across consecutive large asset loads.
    const checked=await guarded(next,signal)
    checkRevision()
    if(a.kind!=='template')undo.length=0
    commit(checked)
    return result
   }
   case 'export_design':{
    const {project:next,result}=await exportDesign({...ctx,patchPreviews},a)
    if(next){commit(next,true);return {...result,saveRequired:true}}
    return result
   }
   default:throw Error('Unknown tool')
  }
 }
 if(opts.project||opts.world)await open({mode:opts.project?'open':'world',path:opts.project||opts.world,dimension:opts.dimension},new AbortController().signal)
 return {
  async call(name:string,a:Args,signal:AbortSignal){
   signal.throwIfAborted()
   const data=await dispatch(name,a,signal)
   return {...data,revision:revision()}
  },
  async close(){await world?.close()}
 }
}
