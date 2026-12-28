import type {Clip,Road} from '../../engine/model.ts'
import {chainage,gradedCells,positionAt} from '../../engine/graded.ts'
import type {RoadSpan} from '../../engine/road-types.ts'
import type {TerrainGrid} from '../terrain/types'
import type {PlanOptions} from '../urban/types'
import {maxEarthwork} from '../urban/roads-site'
import {bridge,surveyBridge} from './structures-bridge'
import {tunnel} from './structures-tunnel'
import {columnKey,createSite,fault,sides,type Deck,type Reach,type Site} from './structures-site'
import type {ProfilePoint,StructureResult} from './types'

const visible=(r:Road)=>!(r as Road&{hidden?:boolean}).hidden
const locked=(r:Road)=>!!(r as Road&{locked?:boolean}).locked

// Painting a junction chooses a single winner for each voxel. Check the
// underlying footprints before the merge can hide a locked contributor
// or turn two incompatible layers at the same height into one surface.
function overlaps(site:Site,lookup:Map<string,Road>,updated:Road[],clip:Clip){
 const editing=new Set(updated)
 const existing=[...lookup.values()].filter(r=>!editing.has(r))
 const frozen=existing.some(locked)
 const ramp=(r:Road)=>r.network?.connector==='ramp'
 const layer=(r:Road)=>r.network?.layer??0
 const separate=new Set([...lookup.values()].filter(r=>!ramp(r)).map(layer)).size>1
 if(!frozen&&!separate)return
 const seen=new Map<number,{road:Road,y:number,lo:number,hi:number}[]>()
 // Each pass merges only roads subject to the same rules. A connector
 // may end on a different layer, but cannot overwrite a locked road.
 function scan(roads:Road[],edit:boolean,fixed:boolean){
  const groups=new Map<number,Road[]>()
  for(const r of roads){
   if(!fixed&&(!separate||ramp(r))&&!(edit&&frozen))continue
   const key=ramp(r)?Infinity:layer(r)
   const group=groups.get(key)??[]
   group.push(r);groups.set(key,group)
  }
  for(const group of groups.values())for(const p of gradedCells(group,clip)){
   site.check()
   const road=lookup.get(p.roadId)!
   const key=columnKey(p.x,p.z),list=seen.get(key)??[]
   const lo=p.y-(p.structure==='ground'?road.foundation??0:0),hi=p.y+Math.max(p.clearance,p.lamp?5:0)
   for(const other of list){
    if(fixed&&lo<=other.hi&&hi>=other.lo)
     site.report(other.road,fault('ROAD_PROTECTED','锁定道路「'+road.name+'」占用施工位置',
      {x:p.x,y:Math.max(lo,other.lo),z:p.z},'请绕开保留道路或留足跨层净空'))
    else if(other.y===p.y&&!ramp(other.road)&&!ramp(road)&&layer(other.road)!==layer(road))
     site.report(other.road,fault('ROAD_CLEARANCE','不同层的路面在同一格重合',p,
      '请为上下层设置不同标高并留出净空，或通过匝道连接'))
   }
   if(edit){list.push({road,y:p.y,lo,hi});seen.set(key,list)}
  }
 }
 scan(updated,true,false)
 if(frozen)scan(existing.filter(locked),false,true)
 if(separate)scan(existing.filter(r=>!locked(r)),false,false)
}

function section(road:Road,s:number,length:number){
 const spans=road.network?.spans
 if(!spans?.length)return
 let a=0,b=spans.length
 while(a<b){
  const mid=(a+b)>>1
  if(spans[mid].from<=s+1e-7)a=mid+1
  else b=mid
 }
 const span=spans[a-1]
 if(span&&(s<span.to-1e-7||s>=length-1e-7&&span.to>=length-1e-7))return span
}

// Adjacent spans can change the palette or the width halfway across a
// river. A material boundary is neither a new abutment nor a tunnel mouth.
function reaches(roads:readonly Road[]){
 const spans=new Map<RoadSpan,Reach>(),all:Reach[]=[]
 for(const road of roads){
  let last:Reach|undefined,bore=false
  for(const span of road.network?.spans??[]){
   if(span.kind==='ground'){last=undefined;continue}
   if(last&&last.to===span.from&&bore===(span.kind==='tunnel'))last.to=span.to
   else{
    last={road,from:span.from,to:span.to,cells:[],sections:[]}
    all.push(last)
    bore=span.kind==='tunnel'
   }
   last.sections.push(span)
   spans.set(span,last)
  }
 }
 return {all,spans}
}

// A merged junction can retain an old road ID but acquire the new road's
// higher clearance or markings. Those writes must still respect the old
// tunnel roof, neighbouring supports and any protected ground.
function mergedSurface(site:Site,d:Deck,editor:Road){
 const {x,y,z,clearance,lamp,structure}=d
 const hi=y+Math.max(clearance,lamp?5:0)
 const issue=site.conflict(x,z,y,hi)??site.range(x,z,y,hi,
  structure==='tunnel'?'tunnel':structure==='ground'?'earth':'bridge')
 if(issue)site.report(editor,issue)
 else site.material({...d,road:editor,roadId:editor.id},d.state,x,y,z,true,true)
}

function earthwork(site:Site,d:Deck){
 const {x,y,z,road,span,profile}=d
 const g=profile.ground
 if(g===null)return site.fail(d,fault('ROAD_SUPPORT','路面下没有可核实的连续地层',d,'请重新取样或改线'))
 if(profile.water!==null)return site.fail(d,fault('ROAD_WATER','地面路侵入水道',{x,y:profile.water,z},
  '请绕行或改用跨水桥梁'))
 const cut=profile.cut=Math.max(0,g-y)
 const fill=profile.fill=Math.max(0,y-g)
 if(cut>Math.min(span?.maxCut??maxEarthwork,d.clearance)||fill>(span?.maxFill??maxEarthwork))
  return site.fail(d,fault('ROAD_EARTHWORK','地面路全宽挖填超限',{x,y:g,z},'请调整纵坡、分段挖填上限或桥隧范围'))
 const depth=Math.max(road.foundation??0,span?.foundation?1:0)
 const base=Math.min(g,y-1-depth)
 site.footing(d,x,z,base)
 site.put(d,x,z,base+1,y-1,span?.foundation??'minecraft:stone','foundation')
 profile.support??='连续支撑至 Y'+base
 // A dry road can still puncture the side of an existing lake. Probe
 // neighbouring cells along the entire height actually being removed.
 for(let h=y+1;h<=g;h++)for(const [dx,dz] of sides){
  const issue=site.inspect(x+dx,h,z+dz,'bank')
  if(issue)return site.fail(d,issue)
 }
}

function surface(site:Site,d:Deck){
 const {x,y,z,road,clearance,profile}=d
 const min=d.kind==='sidewalk'||d.kind==='path'?2:3
 if(clearance<min)site.fail(d,fault('ROAD_CLEARANCE','该断面需要至少 '+min+' 格净空',d,'请提高路段净空'))
 const issue=site.range(x,z,y,y+Math.max(clearance,d.lamp?5:0),
  d.structure==='tunnel'?'tunnel':d.structure==='ground'?'earth':'bridge')
 if(issue)site.fail(d,issue)
 site.material(d,d.state,x,y,z,true,true)
 if(d.lamp){
  site.material(d,road.plinthMaterial??'minecraft:polished_andesite',x,y+1,z)
  site.material(d,road.poleMaterial??'minecraft:polished_basalt[axis=y]',x,y+2,z,false)
  site.material(d,road.lampMaterial??'minecraft:sea_lantern',x,y+5,z,false)
 }
 if(d.structure==='ground')earthwork(site,d)
 // A jump between consecutive spans is not a grade-separated crossing.
 for(const [dx,dz] of sides)for(const c of site.at(x+dx,z+dz))if(c.road===road&&c.along>d.along&&
    c.along-d.along<=1.5&&Math.abs(c.y-y)>1)
  site.fail(d,fault('ROAD_STEP','道路接坡存在两格以上断层',profile,'请延长接坡，连接相邻路面'))
}

/** Review all edited roads on a grid from which these roads have been
 * removed. Other roads can extend beyond the selection: reserve only their
 * local pavement, headroom and existing works. No edits on any failure. */
export function buildStructures(roads:readonly Road[],grid:TerrainGrid,options:PlanOptions={},
 active?:ReadonlySet<string>):StructureResult{
 const site=createSite(grid,options)
 const profile:ProfilePoint[]=[],decks:Deck[]=[]
 const input=roads.filter(visible)
 const selected=(r:Road)=>!!r.network&&visible(r)&&(!active||active.has(r.id))
 const updated=input.filter(selected)
 const originals={roads:roads.slice(),issues:site.issues,profile,cut:0,fill:0,piers:0,works:0}
 options.signal?.throwIfAborted()
 if(!updated.length)return originals
 const lookup=new Map<string,Road>(),lengths=new Map<Road,number>()
 const {minX,minY,minZ,maxX,maxY,maxZ}=grid.area
 for(const road of input){
  if(lookup.has(road.id))throw Error('重复的道路编号 '+road.id)
  lookup.set(road.id,road)
  if(road.network?.spans.length)lengths.set(road,chainage(road))
  if(!selected(road)){
   for(const w of road.network?.works??[])site.keep(road,w)
   continue
  }
  for(const p of road.points)if(p.x<minX||p.x>maxX||p.z<minZ||p.z>maxZ||p.y<minY||p.y>maxY){
   site.report(road,fault('ROAD_BOUNDS','控制线超出选区',p,'请扩大施工范围或缩短路线'))
   return originals
  }
 }
 options.onProgress?.('复核道路全宽与上下层净空',0,input.length)
 const structural=reaches(updated)
 // One extra cell catches an out-of-selection shoulder. Never clip Y:
 // a road just outside the vertical interval can have a pier in it.
 const clip={minX:minX-1,maxX:maxX+1,minZ:minZ-1,maxZ:maxZ+1}
 overlaps(site,lookup,updated,clip)
 const cells=gradedCells(input,clip)
 for(const c of cells){
  site.check()
  const road=lookup.get(c.roadId)!
  const edit=selected(road)
  const {x,y,z}=c
  const col=edit?grid.column(x,z):undefined
  const row:ProfilePoint={roadId:road.id,x,y,z,along:c.along,ground:col?.ground??null,water:col?.water??null,
   depth:col?.depth,kind:c.structure,clearance:c.clearance,cut:0,fill:0}
  const d:Deck={...c,road,profile:row}
  if(road.network?.spans.length)d.span=section(road,c.along,lengths.get(road)!)
  if(!edit){
   const editor=c.roadIds?.map(id=>lookup.get(id)!).find(selected)
   if(editor)mergedSurface(site,d,editor)
   site.reserve(d,true)
   continue
  }
  if(col?.unknown)site.fail(d,fault('ROAD_UNKNOWN',col.unknown,d,'请核对地表和地下取样'))
  decks.push(d)
  if(d.span)structural.spans.get(d.span)?.cells.push(d)
 }
 // Reserve *all* road envelopes first. Pier placement cannot depend on
 // whether the road passing underneath happened to be processed first.
 for(const d of decks)site.reserve(d)
 for(let i=0;i<decks.length;i++){
  if(!(i&2047)){
   options.onProgress?.('检查路基、净空和挖填',i,decks.length)
   options.signal?.throwIfAborted()
  }
  surface(site,decks[i])
 }
 const rims=new Map<Reach,ReturnType<typeof surveyBridge>>()
 for(const r of structural.all)if(r.cells.length&&r.cells[0].structure!=='tunnel'){
  options.signal?.throwIfAborted()
  rims.set(r,surveyBridge(site,r))
 }
 for(const [i,r] of structural.all.entries()){
  if(!r.cells.length){
   const p=positionAt(r.road,r.from)
   site.report(r.road,fault('ROAD_STRUCTURE','此结构段没有可施工的路面格',
    {x:Math.round(p.x),y:Math.round(p.y),z:Math.round(p.z)},'请延长分段或移开重叠的既有路面'))
   continue
  }
  const bore=r.cells[0].structure==='tunnel'
  options.onProgress?.(bore?'核查洞口、衬砌与渗水':'核查桥台、桥墩与下穿水道',i,structural.all.length)
  options.signal?.throwIfAborted()
  if(bore)tunnel(site,r)
  else bridge(site,r,rims.get(r)!)
 }
 options.onProgress?.('完成全断面复核',decks.length,decks.length)
 options.signal?.throwIfAborted()
 // The condensed longitudinal profile keeps the first row in a tie.
 // Surface the pier at a station even when the shoulder was drawn first.
 for(const d of decks)if(d.bearing)profile.push(d.profile)
 for(const d of decks)if(!d.bearing)profile.push(d.profile)
 for(const row of profile){originals.cut+=row.cut;originals.fill+=row.fill}
 if(site.issues.length)return originals
 const edited=roads.map(r=>{
  if(!r.network||!selected(r))return r
  const works=site.works.get(r.id)??[]
  originals.works+=works.length
  return {...r,network:{...r.network,works}}
 })
 return {...originals,roads:edited,piers:site.piers}
}
