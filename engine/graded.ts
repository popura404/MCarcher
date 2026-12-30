import {makeRoad,roadPath,type Point,type Road} from './model.ts'
import {canonicalState,isAir} from './states.ts'
import {chainage,checkPoint,closedShape,portAt,positionAt,projectOn,samePoint,sampledPort,sampleShape} from './graded-geometry.ts'
import {GRADES,type Band,type RoadGrade,type RoadNetwork,type RoadOptions,type RoadPreset,type RoadSpan} from './road-types.ts'
export {chainage,positionAt} from './graded-geometry.ts'
export {gradedCells} from './roads.ts'

const grades:Record<RoadGrade,[string,number,number,number,number,number,number]>={
 L1:['快速路',25,41,24,1/12,6,24],
 L2:['城市主干道',17,25,14,1/10,5,20],
 L3:['次干道',11,17,9,1/8,5,16],
 L4:['普通支路',7,11,6,1/6,4,14],
 L5:['小区与厂区道路',5,7,4,1/6,4,12],
 L6:['小巷与乡间道路',3,5,2,1/4,3,12],
 L7:['人行步道',1,3,2,1/3,3,10]
}
export const sectionWidth=(section:readonly Band[])=>section.reduce((a,b)=>a+b.width,0)
function sectionFor(grade:RoadGrade):Band[]{
 const walk=(width:number):Band=>({kind:'sidewalk',width})
 const cycle=(direction:'forward'|'reverse'):Band=>({kind:'cycle',width:2,direction})
 const lane=(width:number,direction:Band['direction']='both'):Band=>({kind:'lane',width,direction})
 const split=(width:number):Band[]=>[lane(width,'reverse'),{kind:'median',width:3},lane(width,'forward')]
 switch(grade){
  case 'L1':return [{kind:'shoulder',width:3},...split(10),{kind:'shoulder',width:3}]
  case 'L2':return [walk(2),cycle('reverse'),...split(5),cycle('forward'),walk(2)]
  case 'L3':return [walk(2),cycle('reverse'),lane(7),cycle('forward'),walk(2)]
  case 'L4':return [walk(2),lane(5),walk(2)]
  case 'L5':return [walk(1),lane(5),walk(1)]
  case 'L6':return [{kind:'shared',width:3}]
  case 'L7':return [{kind:'path',width:2}]
 }
}
export function preset(grade:RoadGrade):RoadPreset{
 if(!GRADES.includes(grade))throw Error('道路等级应为 L1 至 L7')
 const [name,minWidth,maxWidth,minRadius,maxSlope,clearance,lampSpacing]=grades[grade]
 return {grade,name,section:sectionFor(grade),minWidth,maxWidth,minRadius,maxSlope,clearance,lampSpacing,
  vehicles:grade!=='L7',pedestrians:grade!=='L1',freight:grade<'L6',markings:grade<'L6'}
}

const directions=['forward','reverse','both']
const roles=['lane','median','cycle','shoulder','green','sidewalk','shared','path']
function number(value:number,lo:number,hi:number,name:string,integer=true){
 if(!Number.isFinite(value)||value<lo||value>hi||integer&&!Number.isInteger(value))
  throw Error(name+' 须在 '+lo+' 至 '+hi+' 之间')
}
function text(value:string,name:string){
 if(typeof value!=='string'||!value.trim()||value.length>256||/[\u0000-\u001F]/.test(value))throw Error(name+' 无效')
}
function list(items:unknown[],max:number,name:string){
 if(!Array.isArray(items)||items.length>max)throw Error(name+' 须为数组且不超过 '+max+' 项')
}
function record(value:object,names:string[],name:string){
 if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(k=>!names.includes(k)))
  throw Error(name+' 含未知属性或格式错误')
}
function solid(s:string){
 if(isAir(canonicalState(s)))throw Error('道路材质不能为空气')
}
function section(parts:Band[],grade:RoadGrade){
 list(parts,64,'横断面')
 let lane=false,path=false
 for(const b of parts){
  record(b,['kind','width','material','direction'],'横断面条带')
  number(b.width,1,255,'条带宽度')
  if(!roles.includes(b.kind)||b.direction!==undefined&&!directions.includes(b.direction))throw Error('横断面类型或方向无效')
  if(b.material!==undefined)solid(b.material)
  lane||=b.kind==='lane'||b.kind==='shared'
  path||=b.kind==='path'||b.kind==='sidewalk'||b.kind==='shared'
 }
 number(sectionWidth(parts),1,255,'道路总宽')
 if(grade==='L7'?lane||!path:!lane||grade==='L1'&&path)throw Error('当前道路等级与断面通行方式不符')
}
function dimensions(parts:Band[],spans:RoadSpan[]){
 const sets=[parts,...spans.flatMap(s=>s.section?[s.section]:[])]
 const total=Math.max(...sets.map(sectionWidth))
 const side=(set:Band[],index:number)=>set[index]?.kind==='sidewalk'?set[index].width:0
 const sidewalk=Math.min(64,Math.floor((total-1)/2),...sets.map(set=>Math.min(side(set,0),side(set,set.length-1))))
 return {total,width:total-sidewalk*2,sidewalk}
}
function resize(parts:Band[],o:RoadOptions):Band[]{
 const {width,sidewalk}=dimensions(parts,[])
 if(o.width===undefined&&o.sidewalk===undefined)return parts
 const goal=o.width??width,edge=o.sidewalk??sidewalk
 number(goal,1,255,'道路宽度');number(edge,0,64,'路缘宽度')
 const bands=parts.filter(b=>b.kind!=='sidewalk').map(b=>({...b}))
 const drive=bands.filter(b=>['lane','shared','path'].includes(b.kind))
 let delta=goal-sectionWidth(bands)
 for(let i=0;i<drive.length;i++){
  const change=Math.trunc(delta/(drive.length-i))
  drive[i].width+=change
  delta-=change
 }
 return edge?[{kind:'sidewalk',width:edge},...bands,{kind:'sidewalk',width:edge}]:bands
}
function sampled(n:RoadNetwork){
 const {total}=dimensions(n.section,n.spans)
 return sampleShape(n.controls,n.shape,n.radius,Math.max(n.minRadius,Math.floor(total/2)+1))
}
function radial(n:RoadNetwork){
 const [center,handle]=n.controls
 if(center&&handle&&(n.shape==='circle'||n.shape==='roundabout'))return Math.hypot(handle.x-center.x,handle.z-center.z)
}
// Validate baked structure snapshots against the sampled road itself.
// A long diagonal has an enormous rectangular bound. Neither a distant
// corner of that box nor a stack high above the tunnel is a valid work.
function corridor(r:Road,n:RoadNetwork,width:number){
 const {runs,points}=roadPath(r.points),pad=width/2+3
 const clear=Math.max(r.clearance??0,...n.spans.map(s=>s.clearance??0))+3
 const bulbs=n.ports.filter(p=>p.end==='tee'||p.end==='circle')
 type Branch={x:number,z:number,X:number,Z:number,high:number,first:number,last:number,left?:Branch,right?:Branch}
 function branch(first:number,last:number):Branch{
  const b:Branch={x:Infinity,z:Infinity,X:-Infinity,Z:-Infinity,high:-Infinity,first,last}
  for(let i=first;i<=last;i++){
   const p=points[i]
   b.x=Math.min(b.x,p.x);b.z=Math.min(b.z,p.z);b.X=Math.max(b.X,p.x);b.Z=Math.max(b.Z,p.z)
   b.high=Math.max(b.high,p.y)
  }
  if(last-first>16){
   const mid=first+last>>1
   b.left=branch(first,mid);b.right=branch(mid,last)
  }
  return b
 }
 if(!runs.length)throw Error('道路结构缺少对应的道路')
 const tree=branch(0,points.length-1)
 function near(b:Branch,x:number,z:number,y:number):boolean{
  if(x<b.x-pad||x>b.X+pad||z<b.z-pad||z>b.Z+pad||y>b.high+clear)return false
  if(b.left&&b.right)return near(b.left,x,z,y)||near(b.right,x,z,y)
  for(let i=b.first+1;i<=b.last;i++){
   const a=points[i-1],d=points[i],dx=d.x-a.x,dz=d.z-a.z
   const t=Math.min(1,Math.max(0,((x-a.x)*dx+(z-a.z)*dz)/(dx*dx+dz*dz)))
   if((x-a.x-dx*t)**2+(z-a.z-dz*t)**2<=pad*pad&&y<=Math.round(a.y+(d.y-a.y)*t)+clear)return true
  }
  return false
 }
 return (x:number,z:number,y:number)=>near(tree,x,z,y)||bulbs.some(p=>y<=p.y+clear&&
  (x-p.x)**2+(z-p.z)**2<=(width+3)**2)
}
function endpoints(id:string,n:RoadNetwork,points:Point[]){
 if(closedShape(n.shape)||samePoint(points[0],points.at(-1)!))return
 for(const [index,p] of [points[0],points.at(-1)!].entries()){
  if(!n.ports.some(q=>samePoint(q,p)))n.ports.push({...p,id:id+(index?'-b':'-a'),layer:n.layer,end:'open'})
 }
}
function validate(n:RoadNetwork,r:Road,verify:boolean){
 if(r.sidewalkProfile!==undefined||r.sidewalkDetail!==undefined)throw Error('分级道路请用横断面设置人行道')
 record(n,['version','grade','shape','controls','radius','layer','direction','ports','crossings','turns','section','spans',
  'minRadius','maxSlope','vehicles','pedestrians','freight','connector','style','works'],'道路网络')
 if(n.version!==1||!GRADES.includes(n.grade))throw Error('不支持的道路网络版本或等级')
 if(!directions.includes(n.direction)||n.connector!==undefined&&n.connector!=='ramp')throw Error('无效的道路方向或连接类型')
 if(n.shape==='roundabout'&&n.direction==='both')throw Error('环岛须指定单向绕行方向')
 if(![n.vehicles,n.freight,n.pedestrians,r.lamps,r.markings].every(b=>typeof b==='boolean'))throw Error('道路通行或设施开关无效')
 if(n.grade==='L7'&&(n.vehicles||n.freight||r.markings)||n.grade==='L1'&&(n.pedestrians||n.crossings?.length))
  throw Error('快速路禁止平面过街，步道禁止机动车及机动车标线')
 number(n.minRadius,1,30_000_000,'最小半径',false)
 number(n.maxSlope,0,1,'最大坡度',false)
 number(n.layer,-4096,4096,'标高层')
 if(n.radius!==undefined)number(n.radius,1,30_000_000,'曲线半径',false)
 for(const s of [r.material,r.sidewalkMaterial,r.markingMaterial,r.poleMaterial,r.lampMaterial,r.plinthMaterial])if(s!==undefined)solid(s)
 number(r.clearance??0,0,64,'净空')
 number(r.foundation??0,0,64,'路基厚度')
 number(r.lampSpacing??12,4,1024,'灯距')
 if(n.style){
  record(n.style,['id','revision'],'道路风格')
  text(n.style.id,'风格编号');number(n.style.revision,1,2147483647,'风格修订')
 }
 list(n.controls,32768,'道路控制点')
 section(n.section,n.grade)
 list(n.spans,4096,'道路分段')
 let end=0
 const {length,points,runs}=roadPath(r.points)
 for(const s of n.spans){
  record(s,['from','to','kind','section','lampSpacing','material','clearance','pierSpacing','keepWater',
   'maxCut','maxFill','lining','rail','light','foundation'],'道路分段')
  if(!Number.isFinite(s.from)||!Number.isFinite(s.to)||s.from<end||s.from>=s.to||s.to>Math.ceil(length)+1e-6)
   throw Error('分段须按里程排列且互不重叠，终点不能超出道路长度 '+length.toFixed(2))
  end=s.to
  if(!['ground','ramp','viaduct','bridge','tunnel'].includes(s.kind))throw Error('无效的道路分段结构')
  if(s.section!==undefined)section(s.section,n.grade)
  if(s.clearance!==undefined)number(s.clearance,0,64,'分段净空')
  if(s.lampSpacing!==undefined)number(s.lampSpacing,4,1024,'分段灯距')
  if(s.pierSpacing!==undefined)number(s.pierSpacing,1,4096,'桥墩间距')
  if(s.maxCut!==undefined)number(s.maxCut,0,4096,'最大开挖量')
  if(s.maxFill!==undefined)number(s.maxFill,0,4096,'最大填方量')
  if(s.keepWater!==undefined&&typeof s.keepWater!=='boolean')throw Error('保留水道开关无效')
  for(const state of [s.material,s.lining,s.rail,s.light,s.foundation])if(state!==undefined)solid(state)
 }
 const dims=dimensions(n.section,n.spans)
 if(dims.total!==r.width+2*r.sidewalk)throw Error('道路宽度须与最大横断面总宽一致')
 if(verify){
  const points=sampled(n)
  if(points.length!==r.points.length||!points.every((p,i)=>samePoint(p,r.points[i])))
   throw Error('道路采样与控制点不一致，请重新采样')
 }
 const ids=new Set<string>(),ports=new Set<string>()
 const first=r.points[0],last=r.points.at(-1)!,ring=samePoint(first,last)
 // Use the same integer projection as graph-geometry. Checking only the
 // nearest continuous point can miss the other deck of a self-crossing.
 function onLine(p:Point){
  for(const run of runs){
   if(p.x<run.minX||p.x>run.maxX||p.z<run.minZ||p.z>run.maxZ)continue
   for(let i=run.start;i<=run.end;i++)if(sampledPort(points[i-1],points[i],p)!==undefined)return true
  }
  return false
 }
 list(n.ports,32768,'道路接点');list(n.crossings,8192,'过街点');list(n.turns,32768,'转向规则')
 for(const p of [...n.ports,...n.crossings]){
  text(p.id,'接点编号');checkPoint(p)
  if(ids.has(p.id))throw Error('同一道路接点编号重复 '+p.id)
  ids.add(p.id)
 }
 for(const p of n.ports){
  record(p,['x','y','z','id','end','layer'],'道路接点')
  number(p.layer,-4096,4096,'接点层')
  if(p.end!==undefined&&!['open','reserve','external','end','circle','tee'].includes(p.end))throw Error('道路端头类型无效')
  const at=[p.x,p.y,p.z].join()
  if(ports.has(at))throw Error('同一道路接点坐标重复 '+at)
  ports.add(at)
  if(!samePoint(first,p)&&!samePoint(last,p)&&!onLine(p))throw Error('接点不在同高道路中心线上 '+p.id+' ('+at+')')
  if(p.end&&p.end!=='open'&&(ring||!samePoint(first,p)&&!samePoint(last,p)))throw Error('闭环及道路内部不能设置尽端')
 }
 if(!closedShape(n.shape)&&!samePoint(r.points[0],r.points.at(-1)!)&&
   ![r.points[0],r.points.at(-1)!].every(p=>n.ports.some(q=>samePoint(p,q))))throw Error('道路端点缺少接点编号')
 for(const p of n.crossings){
  record(p,['x','y','z','id','width'],'过街点')
  if(p.width!==undefined)number(p.width,1,64,'过街宽度')
  const q=positionAt(r,projectOn(r,p))
  if(Math.abs(q.y-p.y)>.5000001||Math.hypot(q.x-p.x,q.z-p.z)>dims.total/2+.5)
   throw Error('过街点不在同高路面上 '+p.id)
 }
 for(const t of n.turns){
  record(t,['at','to','allow'],'转向规则')
  checkPoint(t.at);text(t.to,'转向目标')
  if(typeof t.allow!=='boolean')throw Error('转向规则类型无效')
 }
 if(n.works!==undefined){
  list(n.works,1250000,'道路结构')
  if(!n.works.length)return
  const states=new Set<string>()
  const nearby=corridor(r,n,dims.total)
  let writes=0
  for(const w of n.works){
   record(w,['x','z','lo','hi','state','role'],'结构区间')
   checkPoint({...w,y:w.lo});number(w.hi,w.lo,4096,'结构区间顶界')
   text(w.role,'结构类型')
   if((writes+=w.hi-w.lo+1)>1250000)throw Error('道路结构超过 125 万格，请分段设计')
   if(!nearby(w.x,w.z,w.hi))throw Error('结构区间超出道路附近的施工范围 '+[w.x,w.hi,w.z])
   if(!states.has(w.state)){canonicalState(w.state);states.add(w.state)}
  }
 }
}
export function validateNetworkRoad(road:Road):void{
 if(road.network!==undefined)validate(road.network,road,true)
}

function fitted(road:Road,n:RoadNetwork,points:Point[]){
 const {width,sidewalk}=dimensions(n.section,n.spans)
 const r={...road,points,network:n,width,sidewalk}
 validate(n,r,false)
 return r
}
/** Create an independent editable network, including stable port identities.
 * Defaults are deliberately kept separate from project-specific palettes. */
export function gradedRoad(id:string,controls:readonly Point[],grade:RoadGrade,options:RoadOptions={}):Road{
 if(Object.hasOwn(options,'sidewalkProfile')||Object.hasOwn(options,'sidewalkDetail'))throw Error('分级道路请用横断面设置人行道')
 text(id,'道路编号')
 const d=preset(grade),o=structuredClone(options)
 const shape=o.shape??'line'
 const n:RoadNetwork={
  version:1,grade,shape,controls:controls.map(p=>({x:p.x,y:p.y,z:p.z})),
  layer:o.layer??0,direction:o.direction??(shape==='roundabout'?'forward':'both'),
  ports:o.ports??[],crossings:o.crossings??[],turns:o.turns??[],
  section:o.section??resize(d.section,o),spans:o.spans??[],
  minRadius:o.minRadius??d.minRadius,maxSlope:o.maxSlope??d.maxSlope,
  vehicles:o.vehicles??d.vehicles,pedestrians:o.pedestrians??d.pedestrians,freight:o.freight??d.freight,
  ...(o.style!==undefined?{style:o.style}:{}),...(o.connector!==undefined?{connector:o.connector}:{}),
  ...(o.radius!==undefined?{radius:o.radius}:{})
 }
 if(n.radius===undefined){
  const r=radial(n)
  if(r!==undefined)n.radius=r
  if(shape==='rounded')n.radius=Math.max(n.minRadius,Math.floor(dimensions(n.section,n.spans).total/2)+1)
 }
 const points=sampled(n)
 endpoints(id,n,points)
 const road=makeRoad(id,points,{
  name:o.name??d.name,material:o.material??(grade==='L7'?'minecraft:smooth_stone':grade==='L6'?'minecraft:andesite':'minecraft:black_concrete'),
  sidewalkMaterial:o.sidewalkMaterial??'minecraft:smooth_stone',markingMaterial:o.markingMaterial??'minecraft:white_concrete',
  markings:o.markings??d.markings,lamps:o.lamps??grade<'L6',lampSpacing:o.lampSpacing??d.lampSpacing,
  clearance:o.clearance??d.clearance,foundation:o.foundation??0
 })
 for(const k of ['lampMaterial','poleMaterial','plinthMaterial'] as const)if(o[k]!==undefined)road[k]=o[k]
 return fitted(road,n,points)
}

export function resample(road:Road,controls:readonly Point[]):Road{
 if(!road.network)return makeRoad(road.id,controls,road)
 const n=structuredClone(road.network)
 n.controls=controls.map(p=>({x:p.x,y:p.y,z:p.z}))
 // The handle defines the new radius on a drag. A translation of the
 // pair retains any exact numeric override, including fractional radii.
 const radius=radial(n)
 if(radius!==undefined&&radius!==radial(road.network))n.radius=radius
 const points=sampled(n),next={...road,points}
 const old=chainage(road),length=chainage(next)
 if(points.length!==road.points.length||!points.every((p,i)=>samePoint(p,road.points[i]))){
  delete n.works
  for(const s of n.spans){
   s.from=s.from/old*length
   s.to=Math.min(s.to/old,1)*length
  }
  for(const p of [...n.ports,...n.crossings,...n.turns.map(t=>t.at)]){
   Object.assign(p,portAt(next,projectOn(road,p)/old*length))
  }
 }
 endpoints(road.id,n,points)
 return fitted(road,n,points)
}
export function regrade(road:Road,grade:RoadGrade,reset=false):Road{
 const n=road.network,base=n&&preset(n.grade),d=preset(grade)
 if(!reset&&n?.grade===grade)return structuredClone(road)
 const keep=<T>(current:T,previous:T|undefined,next:T)=>!reset&&current!==previous?current:next
 const spans=n?.spans.map(s=>{
  const copy={...s}
  if(reset){
   delete copy.material;delete copy.section;delete copy.lampSpacing;delete copy.clearance
  }
  return copy
 })
 const next=gradedRoad(road.id,n?.controls??road.points,grade,{
  name:road.name,shape:n?.shape,radius:n?.radius,layer:n?.layer,direction:n?.direction,
  ports:n?.ports,crossings:grade==='L1'?[]:n?.crossings,turns:n?.turns,spans,
  connector:n?.connector,style:reset?undefined:n?.style,
  minRadius:keep(n?.minRadius,base?.minRadius,d.minRadius),maxSlope:keep(n?.maxSlope,base?.maxSlope,d.maxSlope),
  vehicles:grade==='L7'?false:keep(n?.vehicles,base?.vehicles,d.vehicles),
  freight:grade==='L7'?false:keep(n?.freight,base?.freight,d.freight),
  pedestrians:grade==='L1'?false:keep(n?.pedestrians,base?.pedestrians,d.pedestrians),
  markings:grade==='L7'?false:keep(road.markings,base?.markings??true,d.markings),
  lamps:keep(road.lamps,base?base.grade<'L6':undefined,grade<'L6'),
  lampSpacing:keep(road.lampSpacing,base?.lampSpacing,d.lampSpacing),
  clearance:keep(road.clearance,base?.clearance,d.clearance),foundation:road.foundation,
  ...(!reset?{material:road.material,sidewalkMaterial:road.sidewalkMaterial,markingMaterial:road.markingMaterial,
    lampMaterial:road.lampMaterial,poleMaterial:road.poleMaterial,plinthMaterial:road.plinthMaterial}:{})
 })
 // Preserve project flags (locks, visibility, hand edits), but never
 // reintroduce a removed optional palette entry via the original object.
 const {lampMaterial,poleMaterial,plinthMaterial,sidewalkProfile,sidewalkDetail,...item}=road
 return {...item,...next}
}
