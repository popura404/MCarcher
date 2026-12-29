import {buildingGroundY} from '../../engine/index.ts'
import {checkLane,checkSupport,entryGroups} from '../district-entry'
import {districtSampler,SearchLimit,type DistrictGrid} from '../district-sample'
import {normals,uncertain,walkers,type Obstruction} from '../district-walk'
import type {DistrictBuilding} from '../district-audit'
import {bounds,type Point,type Project} from '../model'
import {stateResolver} from '../registry'
import {SceneIndex} from '../spatial'
import {supportLayers} from '../urban/roads-site'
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
type GateResult=Exit&{required:boolean,use?:'mixed'|'vehicle',status:'pass'|'fail'|'unknown',buildingIds:string[]}
type Home=DistrictBuilding&{entryKey:'main'}&Partial<Pick<Exit,'gateKey'|'gateInsideFoot'|'gateOutsideFoot'>>
type EstateIssue=PlanIssue&{
 cause:Obstruction['code']|'NO_ENTRY_METADATA'|'NO_SIDEWALK_TARGET'|'NO_WALKABLE_PATH'|'WALL_CROSSING'
 blockerId?:string
 entryKey?:'main'
 entryDistance?:number
 roadId?:string
}
export interface EstateAudit extends Exit {
 gates:GateResult[]
 access:Omit<DistrictAccess,'buildings'>&{buildings:Home[]}
 issues:EstateIssue[]
 issueCount:number
 truncated:boolean
 complete:boolean
 stats:Sampler['stats']
}

const same=(a:Point,b:Point)=>a.x===b.x&&a.y===b.y&&a.z===b.z
const below=({x,y,z}:Point)=>({x,y:y-1,z})
const overwritten=(at:Point):Obstruction=>({code:'OBJECT_OVERWRITE',at})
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
  gates:exits.map((e,i)=>({...e,required:gates[i].required,...(gates[i].use?{use:gates[i].use}:{}),status:'unknown',buildingIds:[]})),
  stats:{samples:0,writes:0,visited:0,candidates:0,chunks:0,missingChunks:0}}
 const ids=record.groups.flat()
 const heights=ids.map((_,i)=>estatePlinth(estate,i+1))
 const byId=new Map(project.objects.map(o=>[o.id,o]))
 const xs=targets.map(t=>t.x),zs=targets.map(t=>t.z)
 const box={minX:Math.min(b.minX,...xs),maxX:Math.max(b.maxX,...xs),
  minZ:Math.min(b.minZ,...zs),maxZ:Math.max(b.maxZ,...zs),minY:groundY-supportLayers,
  maxY:groundY+Math.max(3,estate.wall.height,Math.max(...heights)+2)}
 let grid:DistrictGrid|undefined
 function failure(code:keyof typeof labels,point:Point,why?:Obstruction,id=report.gateKey,required=true,entryDistance?:number){
  if(why&&uncertain(why))code='ESTATE_AUDIT_INCOMPLETE'
  if(required&&code==='ESTATE_AUDIT_INCOMPLETE')report.complete=false
  const cause=why?.code??(code==='ENTRY_RUN_BLOCKED'?'NO_ENTRY_METADATA':code==='GATE_NO_FRONTAGE'?'NO_SIDEWALK_TARGET':'NO_WALKABLE_PATH')
  const where=entryDistance===undefined?'':entryDistance===0?'主门处，':
   '主门向'+(entryDistance<0?'内':'外')+'第 '+Math.abs(entryDistance)+' 格，'
  const message=where+labels[code]+' ('+cause+')'
  const {x,y,z}=why?.at??point
  const blockerId=why&&why.code!=='SEARCH_LIMIT'&&grid?.get(x,y,z).objectId
  const roadId=why?.roadId??(code==='GATE_NO_FRONTAGE'?report.gates.find(t=>t.gateKey===id)?.targetRoadId:undefined)
  report.issues.push({level:required?'error':'warning',code,point:{x,y,z},message,id,cause,
   ...(ids.includes(id)?{entryKey:'main'}:{}),...(entryDistance!==undefined?{entryDistance}:{}),
   ...(blockerId?{blockerId}:{}),...(roadId?{roadId}:{})})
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
  return {id,entryKey:'main',status:'unknown',bounds:box,entryWidth:1,openWidth:0,entry:null,start:null,target:null,roadId:null,distance:null}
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
  grid=g
  const walk=walkers(g),wall=new Set(record.wallIds),paths=new Set(record.pathIds)
  const footprint=await sampler.overlay(g,paths)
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
     if(why||!wall.has(get(p).objectId!))return stop(failure('BOUNDARY_LEAK',p,why??overwritten(p)))
    }
   }
  }
  if(estate.wall.style!=='openHedge'){
   const crossing=await overWall(project,sampler,b,thickness,groundY+estate.wall.height,
    (x,z)=>openings.has(g.index(x,y,z)))
   if(crossing){
    if('doubt' in crossing){
     const {code:cause,at:point,roadId}=crossing.doubt
     report.complete=false
     report.issues.push({level:'error',code:'ESTATE_AUDIT_INCOMPLETE',cause,point,
      ...(roadId?{roadId}:{}),...(crossing.blockerId?{blockerId:crossing.blockerId}:{}),
      message:'院墙内外可能存在越墙通路，须核实该处碰撞和支撑。 ('+cause+')'})
     return stop('unknown')
    }
    report.issues.push({level:'error',code:'BOUNDARY_LEAK',cause:'WALL_CROSSING',...crossing,
     message:'院墙内外有可步行的越墙通路，请检查贴墙台阶或搭桥。'})
    return stop('fail')
   }
  }
  const sidewalks=new Map(g.sidewalks.filter(s=>s.y===groundY).map(s=>[index({...s,y}),s.roadId]))
  const clear=(p:Point):Obstruction|undefined=>{
   const standing=walk.stand(p)
   if('code' in standing)return standing
   if(standing.stairs>=0||get(below(p)).protected)return {code:'ENTRY_BLOCKED',at:below(p)}
   if(g.interior[index(p)])return {code:'ENTRY_BLOCKED',at:p}
   return check(p,'air')??check({...p,y:y+1},'air')??check(below(below(p)),'solid')
  }
  const owner=(p:Point)=>paths.has(get(below(p)).objectId!)
  // An L7 footpath may link two interior branches. Only accept actual
  // walk surfaces at this elevation still owned by the admitted road.
  // Gate aprons, exterior connectors and public targets stay exclusive.
  const relay=(p:Point)=>{
   if(owner(p))return true
   const id=sidewalks.get(index(p)),o=id&&byId.get(id)
   if(o&&o.kind==='road'&&o.network?.grade==='L7')return get(below(p)).objectId===id
   // False is a lost path surface. Undefined is ordinary unpaved land,
   // never a reason to report a failure on the paved network.
   return footprint.has(index(below(p)))?false:undefined
  }
  const interior={minX:b.minX+thickness,maxX:b.maxX-thickness,minZ:b.minZ+thickness,maxZ:b.maxZ-thickness}
  // Validate the fixed runs once. A reverse search must reach one of
  // these actual landings, not just any remaining fragment of paving.
  const homes=ids.map((id,i)=>{
   const o=byId.get(id),building=o?.kind==='building'?o:undefined
   const entries=building&&entryGroups(building),lane=entries?.[0]?.lanes[0]
   if(!building||building.hidden||building.style!=='residential'||buildingGroundY(building)!==groundY||
     !building.entranceDesign||building.y!==groundY+heights[i]||!lane||entries.length!==1||entries[0].lanes.length!==1)
    return {id,entry:lane?.door}
   const blocked=checkSupport(g,building)??checkLane(g,walk,building,lane)
   return {id,entry:lane.door,lane,blocked,start:index(lane.run.at(-1)!)}
  })
  const usable=homes.some(h=>h.lane&&!h.blocked)
  const trees:{gate:GateResult,exit:Point[],tree:Awaited<ReturnType<typeof routes>>}[]=[]
  let unresolved:Obstruction|undefined
  gateLoop:for(const [i,gate] of report.gates.entries()){
   const {offset,width}=gates[i],half=Math.floor(width/2)
   const {foot,outward,reach,inside}=axes[i]
   const {targetFoot:t,targetRoadId:road}=gate,end=outward(t.x,t.z)
   const reject=(code:keyof typeof labels,p:Point,why?:Obstruction)=>{
    gate.status=failure(code,p,why,gate.gateKey,gate.required)
    if(why&&uncertain(why))unresolved??=why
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
       reject('GATE_NO_FRONTAGE',below(p),why??(get(below(p)).objectId===road?undefined:overwritten(below(p))))
       continue gateLoop
      }
     }else if(why||!owner(p)){
      reject('NO_ESTATE_EXIT',p,why??overwritten(below(p)))
      continue gateLoop
     }
    }
    if(v>inside)exit.push(foot(offset,v))
   }
   const tree=await routes(g,sampler,gate.gateInsideFoot,relay,clear,interior,record.pathIds[0])
   // Vehicles still require an internal paved connection, but never
   // count as evidence of a residential pedestrian route.
   if(gate.use==='vehicle'){
    if(tree.coreReached)gate.status='pass'
    else reject('NO_ESTATE_EXIT',gate.gateInsideFoot,tree.doubt??tree.obstacle)
    continue
   }
   const reached=homes.filter(h=>h.start!==undefined&&tree.parent.has(h.start))
   if(!reached.some(h=>!h.blocked)){
    const doubt=reached.find(h=>h.blocked&&uncertain(h.blocked))?.blocked??tree.doubt
    // If every entrance is already invalid, report the exact per-home
    // reasons below instead of duplicating them once per connected gate.
    if(!usable)gate.status=homes.some(h=>h.blocked&&uncertain(h.blocked))?'unknown':'fail'
    else reject('NO_ESTATE_EXIT',gate.gateInsideFoot,doubt??tree.obstacle??reached[0]?.blocked)
    continue
   }
   gate.status='pass'
   trees.push({tree,exit,gate})
  }
  for(const {id,lane,entry,blocked} of homes){
   await sampler.pause()
   const r=row(id)
   r.entry=entry??null
   if(!lane){
    verdict(r,failure('ENTRY_RUN_BLOCKED',r.entry??report.gateInsideFoot,undefined,id));continue
   }
   if(blocked){
    const {door,outside}=lane
    const d=(blocked.at.x-door.x)*(outside.x-door.x)+(blocked.at.z-door.z)*(outside.z-door.z)
    verdict(r,failure('ENTRY_RUN_BLOCKED',lane.door,blocked,id,true,d));continue
   }
   r.openWidth=1
   r.start=lane.outside
   if(!trees.length){verdict(r,unresolved?'unknown':'fail');continue}
   const landing=lane.run.at(-1)!
   const start=index(landing)
   const choices=trees.filter(t=>t.tree.parent.has(start))
   const distance=(t:typeof trees[number])=>t.tree.parent.get(start)!.distance+t.exit.length
   const best=choices.sort((a,b)=>distance(a)-distance(b))[0]
   if(!best){
    const why=trees.find(t=>t.tree.doubt)?.tree.doubt??trees.find(t=>t.tree.obstacle)?.tree.obstacle
    if(unresolved)verdict(r,failure('ESTATE_AUDIT_INCOMPLETE',unresolved.at,unresolved,id))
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

// A continuous wall can still be crossed via a pair of stairs or a deck.
// Require an actual walk from an inside landing to an outside landing.
// Sample only the four strips above the wall, including one neighbour on
// each side so every step (even around a corner) uses a single grid.
async function overWall(project:Project,sampler:Sampler,b:RectXZ,t:number,top:number,
 opening:(x:number,z:number)=>boolean){
 const {minX,maxX,minZ,maxZ}=b
 let inside=false,outside=false,highest=top
 for(const [i,o] of project.objects.entries()){
  if(!(i%256))await sampler.pause()
  if(o.hidden)continue
  const a=bounds(o)
  if(a.maxY<top)continue
  const intersects=(d:number)=>a.maxX>=minX+d&&a.minX<=maxX-d&&a.maxZ>=minZ+d&&a.minZ<=maxZ-d
  const reaches=(d:number)=>a.minX<=minX+d||a.maxX>=maxX-d||a.minZ<=minZ+d||a.maxZ>=maxZ-d
  if(intersects(t)&&reaches(t))inside=true
  if(intersects(-1)&&reaches(-1))outside=true
  if(intersects(0)&&reaches(t-1))highest=Math.max(highest,a.maxY)
 }
 if(!inside||!outside)return
 // The last stair can rise one block higher than the deck. Include both
 // body cells at that landing. All work shares the normal audit limits.
 const box={minX:minX-1,maxX:maxX+1,minZ:minZ-1,maxZ:maxZ+1,minY:top,maxY:highest+3}
 const strips=await sampler.sample([{...box,maxZ:minZ+t},{...box,minX:maxX-t},
  {...box,minZ:maxZ-t},{...box,maxX:minX+t}])
 const sides:{g:DistrictGrid,walk:ReturnType<typeof walkers>}[]=[]
 type Doubt={doubt:Obstruction,blockerId?:string}
 let assumption:Doubt|undefined,possible:Doubt|undefined
 for(const g of strips){
  if(!g)throw new SearchLimit()
  await sampler.overlay(g)
  sides.push({g,walk:walkers(g,doubt=>{
   const {x,y,z}=doubt.at
   assumption??={doubt,blockerId:g.get(x,y,z).objectId}
  })})
 }
 // Only a complete path to an outside landing can cast doubt on closure.
 // A known path to the same point always supersedes a speculative one.
 const queue:{point:Point,via?:Doubt}[]=[],certain=new Set<string>(),tentative=new Set<string>()
 const interior=(x:number,z:number)=>x>=minX+t&&x<=maxX-t&&z>=minZ+t&&z<=maxZ-t
 function step(side:typeof sides[number],from:Point,dir:number,via?:Doubt){
  const {g,walk}=side
  const [dx,dz]=normals[dir],x=from.x+dx,z=from.z+dz
  const beyond=x<minX||x>maxX||z<minZ||z>maxZ
  if(interior(x,z)||!beyond&&opening(x,z))return
  assumption=via
  const standing=walk.stand(from)
  if('code' in standing||g.interior[g.index(from.x,from.y,from.z)])return
  const next=walk.step(from,standing,dir)
  if('code' in next||'code' in walk.arrival(next,dir,from)||g.interior[g.index(x,next.y,z)])return
  if(beyond){
   if(assumption){possible??=assumption;return}
   const point=below(next)
   return {point,blockerId:g.get(x,point.y,z).objectId}
  }
  const key=x+','+next.y+','+z
  if(certain.has(key)||assumption&&tentative.has(key))return
  const seen=assumption?tentative:certain
  seen.add(key)
  queue.push({point:next,via:assumption})
 }
 for(const [dir,side] of sides.entries()){
  const alongX=dir%2===0
  for(let u=(alongX?minX:minZ)+t;u<=(alongX?maxX:maxZ)-t;u++){
   if(!(u%64))await sampler.pause()
   const x=alongX?u:dir===1?maxX-t:minX+t,z=!alongX?u:dir===2?maxZ-t:minZ+t
   for(let y=top+1;y<=highest+2;y++)step(side,{x,y,z},dir)
  }
 }
 for(const {point,via} of queue){
  await visit(sampler)
  const {x,z}=point
  const side=sides[z<minZ+t?0:x>maxX-t?1:z>maxZ-t?2:3]
  for(let dir=0;dir<4;dir++){
   const crossing=step(side,point,dir,via)
   if(crossing)return crossing
  }
 }
 return possible
}

/** Reverse the flat paved network. All accepted cells have a solid floor,
 * no door or stair and two clear body cells, hence edges are symmetric. */
async function routes(g:DistrictGrid,sampler:Sampler,inside:Point,owner:(p:Point)=>boolean|undefined,
 clear:(p:Point)=>Obstruction|undefined,b:RectXZ,core:string){
 const parent=new Map<number,{next:Point|null,distance:number}>([[g.index(inside.x,inside.y,inside.z),{next:null,distance:0}]])
 const queue=[inside]
 let coreReached=false
 let doubt:Obstruction|undefined,obstacle:Obstruction|undefined
 for(let i=0;i<queue.length;i++){
  await visit(sampler)
  const p=queue[i]
  if(g.get(p.x,p.y-1,p.z).objectId===core)coreReached=true
  const distance=parent.get(g.index(p.x,p.y,p.z))!.distance+1
  for(const [dx,dz] of normals){
   const x=p.x+dx,z=p.z+dz,y=p.y
   if(x<b.minX||x>b.maxX||z<b.minZ||z>b.maxZ)continue
   const key=g.index(x,y,z),q={x,y,z}
   if(parent.has(key))continue
   const surface=owner(q)
   if(surface===undefined)continue
   const issue=clear(q)??(!surface?overwritten(below(q)):undefined)
   if(issue){
    if(uncertain(issue))doubt??=issue
    else obstacle??=issue
    continue
   }
   parent.set(key,{next:p,distance})
   queue.push(q)
  }
 }
 return {parent,doubt,obstacle,coreReached}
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
