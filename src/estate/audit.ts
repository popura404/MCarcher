import {buildingGroundY} from '../../engine/index.ts'
import {checkLane,entryGroups} from '../district-entry'
import {districtSampler,SearchLimit,type DistrictGrid} from '../district-sample'
import {normals,uncertain,walkers,type Obstruction} from '../district-walk'
import type {DistrictBuilding} from '../district-audit'
import type {Point,Project} from '../model'
import {stateResolver} from '../registry'
import {SceneIndex} from '../spatial'
import type {DistrictAccess,PlanIssue} from '../urban/types'
import {estateAxes} from './perimeter'
import {estatePlinth} from './spec'
import type {EstateRecord,RectXZ} from './types'

type Sampler=ReturnType<typeof districtSampler>
interface Exit {
 gateKey:string
 gateInsideFoot:Point
 gateOutsideFoot:Point
 targetRoadId:string
 targetFoot:Point
}
type GateResult=Exit&{required:boolean,status:'pass'|'fail'|'unknown',buildingIds:string[]}
type Home=DistrictBuilding&Partial<Pick<Exit,'gateKey'|'gateInsideFoot'|'gateOutsideFoot'>>
export interface EstateAudit extends Exit {
 gates:GateResult[]
 access:Omit<DistrictAccess,'buildings'>&{buildings:Home[]}
 issues:PlanIssue[]
 issueCount:number
 truncated:boolean
 complete:boolean
 stats:Sampler['stats']
}

const same=(a:Point,b:Point)=>a.x===b.x&&a.y===b.y&&a.z===b.z
const below=({x,y,z}:Point)=>({x,y:y-1,z})
const labels={
 BOUNDARY_LEAK:'院墙有缺口或被覆盖，请检查该处墙体和支撑。',
 GATE_NO_FRONTAGE:'接驳处须由指定道路的同高人行道连续覆盖主路全宽。',
 NO_ESTATE_EXIT:'请检查院路铺装、院门净空和院外接驳。',
 ENTRY_RUN_BLOCKED:'请检查该楼的门扇、平台、直梯朝向和梯脚支撑。',
 ESTATE_AUDIT_INCOMPLETE:'通行证据不足，请检查区块、方块碰撞或缩小施工范围。'
}

// Simplify only after replay. Keep both sides of the opening independently
// of the display cap and the lengths of straight runs.
function evidence(row:Home,steps:Point[],report:GateResult){
 const path=steps.filter((p,i)=>{
  const a=steps[i-1],b=steps[i+1]
  return !a||!b||same(p,report.gateInsideFoot)||same(p,report.gateOutsideFoot)||
   p.x-a.x!==b.x-p.x||p.y-a.y!==b.y-p.y||p.z-a.z!==b.z-p.z
 })
 row.distance=steps.length-1
 row.target=report.targetFoot
 row.roadId=report.targetRoadId
 row.gateKey=report.gateKey
 row.gateInsideFoot=report.gateInsideFoot
 row.gateOutsideFoot=report.gateOutsideFoot
 report.buildingIds.push(row.id)
 if(path.length>64){
  row.pathTruncated=true
  row.path=[...path.slice(0,60),...path.slice(-4)]
 }else row.path=path
}

/** A single immutable sample for the whole courtyard. Keep a separate
 * reverse tree per verified gate, strictly inside the innermost wall.
 * An interior branch and an exterior connection at different gates can
 * never be combined. All gates and replays share the same search budget. */
export async function auditEstate(project:Project,record:EstateRecord,signal?:AbortSignal):Promise<EstateAudit>{
 signal?.throwIfAborted()
 const {spec:{estate},groundY,target,targets}=record,{boundary:b,gates,wall:{thickness}}=estate
 const y=groundY+1
 const axes=gates.map(gate=>{
  const {at,outward,span,reach}=estateAxes(estate,gate)
  const foot=(u:number,v:number)=>({...at(u,v),y})
  return {foot,outward,span,reach,inside:reach-thickness-1}
 })
 const exits:Exit[]=gates.map((gate,i)=>{
  const {foot,inside,reach}=axes[i]
  return {gateKey:gate.key,gateInsideFoot:foot(gate.offset,inside),gateOutsideFoot:foot(gate.offset,reach),
   targetFoot:targets[i],targetRoadId:gate.targetRoadIds[0]}
 })
 const access:EstateAudit['access']={buildings:[],checked:0,passed:0,failed:0,unknown:0,incomplete:0,notApplicable:0}
 const report:EstateAudit={access,issues:[],issueCount:0,truncated:false,complete:true,...exits[0],
  gates:exits.map((e,i)=>({...e,required:gates[i].required,status:'unknown',buildingIds:[]})),
  stats:{samples:0,writes:0,visited:0,candidates:0,chunks:0,missingChunks:0}}
 const ids=record.groups.flat()
 const heights=ids.map((_,i)=>estatePlinth(estate,i+1))
 const byId=new Map(project.objects.map(o=>[o.id,o]))
 const xs=targets.map(t=>t.x),zs=targets.map(t=>t.z)
 const box={minX:Math.min(b.minX,...xs),maxX:Math.max(b.maxX,...xs),
  minZ:Math.min(b.minZ,...zs),maxZ:Math.max(b.maxZ,...zs),minY:groundY-1,
  maxY:groundY+Math.max(3,estate.wall.height,Math.max(...heights)+2)}
 function failure(code:keyof typeof labels,point:Point,why?:Obstruction,id=report.gateKey,required=true){
  if(why&&uncertain(why))code='ESTATE_AUDIT_INCOMPLETE'
  if(required&&code==='ESTATE_AUDIT_INCOMPLETE')report.complete=false
  const message=labels[code]+(why?' ('+why.code+')':'')
  const {x,y,z}=why?.at??point
  report.issues.push({level:required?'error':'warning',code,point:{x,y,z},message,id})
  return code==='ESTATE_AUDIT_INCOMPLETE'?'unknown':'fail'
 }
 function verdict(row:Home,status:'pass'|'fail'|'unknown'){
  row.status=status
  access.buildings.push(row)
  access.checked++
  if(status==='pass')access.passed++
  else if(status==='fail')access.failed++
  else{access.unknown++;access.incomplete++;report.complete=false}
 }
 function row(id:string):Home{
  return {id,status:'unknown',bounds:box,entryWidth:1,openWidth:0,entry:null,start:null,target:null,roadId:null,distance:null}
 }
 function finish(){
  report.issueCount=report.issues.length
  if(report.issueCount>32){
   report.issues.sort((a,b)=>Number(b.level==='error')-Number(a.level==='error'))
   report.issues.length=32
  }
  report.truncated=report.issueCount>32||access.buildings.some(r=>r.pathTruncated)
  return report
 }
 function stop(status:'fail'|'unknown'){
  if(status==='fail')for(const gate of report.gates)gate.status='fail'
  for(const id of ids.slice(access.checked))verdict(row(id),status)
  return finish()
 }
 if(project.world)return stop(failure('ESTATE_AUDIT_INCOMPLETE',target,{code:'UNKNOWN_CHUNK',at:target}))
 const sampler=districtSampler({project,index:new SceneIndex(project.objects),restore(){},
  async readChunks(){throw Error('仅支持空白平地小区')}},signal)
 report.stats=sampler.stats
 const [g]=await sampler.sample([box])
 try{
  if(!g)throw new SearchLimit()
  await sampler.overlay(g)
  const walk=walkers(g),wall=new Set(record.wallIds),paths=new Set(record.pathIds)
  const resolve=stateResolver(project.catalog?.blocks)
  const rails=['minecraft:iron_bars[east=true,west=true]','minecraft:iron_bars[north=true,south=true]'].map(s=>resolve(s))
  const hedge=resolve('minecraft:oak_leaves[persistent=true]')
  const get=(p:Point)=>g.get(p.x,p.y,p.z)
  const index=(p:Point)=>g.index(p.x,p.y,p.z)
  const shape=(p:Point)=>walk.classify(get(p))
  const check=(p:Point,kind:'solid'|'air'):Obstruction|undefined=>{
   const s=shape(p)
   if(s==='unknown')return walk.unknown(p,get(p))
   if(s!==kind)return {code:kind==='solid'?'ENTRY_UNSUPPORTED':'ENTRY_BLOCKED',at:p}
  }
  // Check each corner once and every wall layer. A broken wall is a
  // global problem. A blocked opening belongs to its own gate below.
  const openings=new Set<number>()
  for(const [i,{offset,width}] of gates.entries()){
   const {foot,inside,reach}=axes[i],half=Math.floor(width/2)
   for(let v=inside+1;v<reach;v++)for(let u=offset-half;u<=offset+half;u++)
    openings.add(index(foot(u,v)))
  }
  const {foot,inside,reach,span}=axes[0]
  if(estate.wall.style!=='openHedge')for(let v=0;v<reach;v++){
   if(!(v%128))await sampler.pause()
   const edge=v<thickness||v>inside
   for(let u=0;u<span;u++){
    if(!edge&&u>=thickness&&u<span-thickness)continue
    const base=foot(u,v)
    if(openings.has(index(base)))continue
    const floor=check(below(base),'solid')??check(below(below(base)),'solid')
    if(floor)return stop(failure('BOUNDARY_LEAK',base,floor))
    for(let h=0;h<estate.wall.height;h++){
     const p={...base,y:y+h},state=get(p).state
     // The upper infill of a rail or a clipped hedge blocks traversal
     // but isn't a load-bearing floor. Only the intended wall may own it.
     const infill=estate.wall.style==='rail'&&h>=Math.floor(estate.wall.height/2)&&rails.includes(state??'')||
      estate.wall.style==='hedge'&&h>=1&&state===hedge
     const why=infill?undefined:check(p,'solid')
     if(why||!wall.has(get(p).objectId!))return stop(failure('BOUNDARY_LEAK',p,why))
    }
   }
  }
  const sidewalks=new Map(g.sidewalks.filter(s=>s.y===groundY).map(s=>[index({...s,y}),s.roadId]))
  const clear=(p:Point):Obstruction|undefined=>{
   const standing=walk.stand(p)
   if('code' in standing)return standing
   if(standing.stairs>=0||g.interior[index(p)]||get(below(p)).protected)
    return {code:'ENTRY_BLOCKED',at:p}
   return check(p,'air')??check({...p,y:y+1},'air')??check(below(below(p)),'solid')
  }
  const owner=(p:Point)=>paths.has(get(below(p)).objectId!)
  // An L7 footpath may link two interior branches. Only accept actual
  // walk surfaces at this elevation still owned by the admitted road.
  // Gate aprons, exterior connectors and public targets stay exclusive.
  const relay=(p:Point)=>{
   if(owner(p))return true
   const id=sidewalks.get(index(p)),o=id&&byId.get(id)
   return !!o&&o.kind==='road'&&o.network?.grade==='L7'&&get(below(p)).objectId===id
  }
  const interior={minX:b.minX+thickness,maxX:b.maxX-thickness,minZ:b.minZ+thickness,maxZ:b.maxZ-thickness}
  const trees:{gate:GateResult,exit:Point[],tree:Awaited<ReturnType<typeof routes>>}[]=[]
  gateLoop:for(const [i,gate] of report.gates.entries()){
   const {offset,width}=gates[i],half=Math.floor(width/2)
   const {foot,outward,reach,inside}=axes[i]
   const {targetFoot:t,targetRoadId:road}=gate,end=outward(t.x,t.z)
   const reject=(code:keyof typeof labels,p:Point,why?:Obstruction)=>{
    gate.status=failure(code,p,why,gate.gateKey,gate.required)
   }
   const frontage=byId.get(road)
   if(frontage?.kind!=='road'||frontage.hidden||frontage.network||end<reach||!same(t,foot(offset,end))){
    reject('GATE_NO_FRONTAGE',t)
    continue
   }
   for(let v=inside+1;v<reach;v++)for(let u=offset-half;u<=offset+half;u++){
    const p=foot(u,v)
    const why=check(below(p),'solid')??check(below(below(p)),'solid')??
     check(p,'air')??check({...p,y:y+1},'air')??check({...p,y:y+2},'air')
    if(why){reject('NO_ESTATE_EXIT',p,why);continue gateLoop}
   }
   // Check every lane between the innermost edge and the public sidewalk.
   const halfWalk=Math.floor((estate.walk?.mainWidth??3)/2)
   const exit:Point[]=[]
   for(let v=inside;v<=end;v++){
    if(!(v%128))await sampler.pause()
    for(let u=offset-halfWalk;u<=offset+halfWalk;u++){
     const p=foot(u,v),why=clear(p)
     if(v===end){
      if(why||sidewalks.get(index(p))!==road||get(below(p)).objectId!==road){
       reject('GATE_NO_FRONTAGE',p,why)
       continue gateLoop
      }
     }else if(why||!owner(p)){
      reject('NO_ESTATE_EXIT',p,why)
      continue gateLoop
     }
    }
    if(v>inside)exit.push(foot(offset,v))
   }
   const tree=await routes(g,sampler,gate.gateInsideFoot,relay,clear,interior,record.pathIds[0])
   if(!tree.connected){
    reject('NO_ESTATE_EXIT',gate.gateInsideFoot,tree.doubt??tree.obstacle)
    continue
   }
   gate.status='pass'
   trees.push({tree,exit,gate})
  }
  const unresolved=report.gates.find(e=>e.status==='unknown')
  if(!trees.length)return stop(unresolved?'unknown':'fail')
  for(const [i,id] of ids.entries()){
   await sampler.pause()
   const o=byId.get(id),r=row(id)
   // This branch generates one required residential door per site. Never
   // silently accept a replacement with more or fewer required entrances.
   if(!o||o.hidden||o.kind!=='building'||o.style!=='residential'||buildingGroundY(o)!==groundY||
     !o.entranceDesign||o.y!==groundY+heights[i]){
    verdict(r,failure('ENTRY_RUN_BLOCKED',report.gateInsideFoot,undefined,id));continue
   }
   const entries=entryGroups(o),lane=entries[0]?.lanes[0]
   if(!lane||entries.length!==1||entries[0].lanes.length!==1){
    verdict(r,failure('ENTRY_RUN_BLOCKED',o,undefined,id));continue
   }
   r.entry=lane.door
   const blocked=checkLane(g,walk,o,lane)
   if(blocked){verdict(r,failure('ENTRY_RUN_BLOCKED',lane.door,blocked,id));continue}
   r.openWidth=1
   r.start=lane.outside
   const landing=lane.run.at(-1)!
   const start=index(landing)
   const choices=trees.filter(t=>t.tree.parent.has(start))
   const distance=(t:typeof trees[number])=>t.tree.parent.get(start)!.distance+t.exit.length
   const best=choices.sort((a,b)=>distance(a)-distance(b))[0]
   if(!best){
    const why=trees.find(t=>t.tree.doubt)?.tree.doubt??trees.find(t=>t.tree.obstacle)?.tree.obstacle
    if(unresolved)verdict(r,failure('ESTATE_AUDIT_INCOMPLETE',unresolved.gateInsideFoot,undefined,id))
    else verdict(r,failure('NO_ESTATE_EXIT',landing,why,id))
    continue
   }
   const {gate,tree,exit}=best
   const steps=lane.run.slice()
   for(let next=tree.parent.get(start)?.next;next;next=tree.parent.get(index(next))?.next)steps.push(next)
   steps.push(...exit)
   const bad=await replay(steps,walk,sampler)
   if(bad){verdict(r,failure('NO_ESTATE_EXIT',landing,bad,id));continue}
   evidence(r,steps,gate)
   verdict(r,'pass')
  }
  sampler.check()
  return finish()
 }catch(e){
  if(!(e instanceof SearchLimit))throw e
  return stop(failure('ESTATE_AUDIT_INCOMPLETE',report.gateInsideFoot,{code:'SEARCH_LIMIT',at:report.gateInsideFoot}))
 }
}

async function visit(sampler:Sampler){
 if(sampler.stats.visited>=100000)throw new SearchLimit()
 if(!(sampler.stats.visited++%256))await sampler.pause()
}

/** Reverse the flat paved network. All accepted cells have a solid floor,
 * no door or stair and two clear body cells, hence edges are symmetric. */
async function routes(g:DistrictGrid,sampler:Sampler,inside:Point,owner:(p:Point)=>boolean,
 clear:(p:Point)=>Obstruction|undefined,b:RectXZ,core:string){
 const parent=new Map<number,{next:Point|null,distance:number}>([[g.index(inside.x,inside.y,inside.z),{next:null,distance:0}]])
 const queue=[inside]
 let connected=false
 let doubt:Obstruction|undefined,obstacle:Obstruction|undefined
 for(let i=0;i<queue.length;i++){
  await visit(sampler)
  const p=queue[i]
  if(g.get(p.x,p.y-1,p.z).objectId===core)connected=true
  const distance=parent.get(g.index(p.x,p.y,p.z))!.distance+1
  for(const [dx,dz] of normals){
   const x=p.x+dx,z=p.z+dz,y=p.y
   if(x<b.minX||x>b.maxX||z<b.minZ||z>b.maxZ)continue
   const key=g.index(x,y,z),q={x,y,z}
   if(parent.has(key)||!owner(q))continue
   const issue=clear(q)
   if(issue){
    if(uncertain(issue))doubt??=issue
    else obstacle??=issue
    continue
   }
   parent.set(key,{next:p,distance})
   queue.push(q)
  }
 }
 return {parent,doubt,obstacle,connected}
}

async function replay(steps:Point[],walk:ReturnType<typeof walkers>,sampler:Sampler):Promise<Obstruction|undefined>{
 let standing=walk.stand(steps[0])
 if('code' in standing)return standing
 for(let i=1;i<steps.length;i++){
  await visit(sampler)
  const a=steps[i-1],b=steps[i]
  const dir=normals.findIndex(([dx,dz])=>a.x+dx===b.x&&a.z+dz===b.z)
  if(dir<0)return {code:'ENTRY_BLOCKED',at:b}
  const step=walk.step(a,standing,dir)
  if('code' in step)return step
  if(!same(step,b))return {code:'ENTRY_BLOCKED',at:b}
  standing=walk.arrival(step,dir,a)
  if('code' in standing)return standing
 }
}
