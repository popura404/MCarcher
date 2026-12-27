import {bounds as footprint,type Bounds,type Building} from '../model'
import {onRow,type FrontageGrid,type Row} from './lots-fronts'
import {approach,type Parcel} from './lots-cut'
import {inZone} from './lot-zoning'
import type {DistrictCandidate,DistrictLot,DistrictRevision,DistrictSpec,PlanIssue,RoadNetwork,Use} from './types'

const inside=(b:Bounds,r:Bounds)=>b.minX>=r.minX&&b.maxX<=r.maxX&&b.minZ>=r.minZ&&b.maxZ<=r.maxZ
const overlaps=(b:Bounds,r:Bounds)=>b.maxX>=r.minX&&b.minX<=r.maxX&&b.maxZ>=r.minZ&&b.minZ<=r.maxZ
const rowKey=(id:string,front:string,y:number,line:number)=>[id,front,y,line].join(',')

// Use the approved curb and footprint as the coordinate frame. Re-cutting
// the entire street at a different gap would move neighbouring locked lots.
function inspect(lot:DistrictLot,grid:FrontageGrid,rows:Map<string,Row[]>,setback:number):Parcel|string{
 const {bounds:b,front,roadId,y}=lot
 const alongX=front==='north'||front==='south'
 const start=alongX?b.minX:b.minZ,end=alongX?b.maxX:b.maxZ
 const line=alongX?lot.sidewalk.z:lot.sidewalk.x
 const row=rows.get(rowKey(roadId,front,y,line))?.find(r=>r.from<=start&&r.to>=end)
 if(!row)return '原临街路段已移除、断开或改变标高'
 const doors=new Set<number>()
 for(let u=start;u<=end;u++){
  for(let d=1;d<=setback+lot.depth;d++){
   const q=onRow(row,u,d)
   // Only the exact new footprint must respect an increased gap to existing
   // buildings. A reserved doorway, unlike the gap, bars the entire channel.
   const reason=grid.reason(q,d>setback,true)
   if(reason)return reason
  }
  if(grid.open(onRow(row,u,0),roadId))doors.add(u)
 }
 if(!doors.size)return '原入口到人行道的通道已被占用'
 return {lot,row,doors,start}
}

function checkRetained(o:Building,l:DistrictLot,grid:FrontageGrid,setback:number){
 const b=footprint(o),y=o.y
 for(let x=b.minX;x<=b.maxX;x++)for(let z=b.minZ;z<=b.maxZ;z++){
  const point={x,y,z},why=grid.reason(point,true,true)
  if(why)return {point,why}
 }
 const {entry:a,sidewalk:t}=l
 const dx=Math.sign(t.x-a.x),dz=Math.sign(t.z-a.z)
 for(let i=1;i<=setback;i++){
  const point={x:a.x+dx*i,z:a.z+dz*i,y},why=grid.reason(point,false)
  if(why)return {point,why}
 }
 if(!grid.open({...t,y},l.roadId))return {point:t,why:'原人行道不再可用'}
}

function clearAssignment(lot:DistrictLot){
 delete lot.buildingId
 delete lot.use
 delete lot.reason
 lot.status='available'
}

// A local palette, seed or gap should still apply if this plot becomes
// vacant and is later used again. Keep independent settings for each use.
// A palette-only change preserves the reviewed building and repaints it
// in the same material check as newly allocated buildings.
function configure(lot:DistrictLot,base:DistrictSpec,spec:DistrictSpec,edit:DistrictRevision,uses:Use[]){
 let repaint=false
 const kinds=new Set([...uses,...(Object.keys(edit.styles??{}) as Use[])])
 for(const k of kinds){
  if(!inZone(lot.bounds,spec.area,spec.zoning?.[k]))continue
  const style=edit.styles?.[k]
  const prior=lot.local?.[k]?.style??base.styles?.[k]
  const paint=style&&(style.id!==prior?.id||style.revision!==prior?.revision)
  const gap=uses.includes(k)&&spec.gap!==base.gap
  const seed=uses.includes(k)&&spec.seed!==base.seed
  if(!paint&&!gap&&!seed)continue
  lot.local??={}
  const profile=lot.local[k]??={}
  if(paint){
   profile.style={...style}
   if(lot.use===k)repaint=true
  }
  if(gap)profile.gap=spec.gap
  if(seed)profile.seed=spec.seed
 }
 return repaint
}

/** Restore untouched items from the reviewed snapshot, including their
 * applied materials. Only candidate-local identifiers leave this function. */
export async function reuseLots(spec:DistrictSpec,network:RoadNetwork,grid:FrontageGrid,
 previous:DistrictCandidate,edit:DistrictRevision,uses:Use[],pause:()=>Promise<void>){
 const ids=new Set(previous.lots.map(l=>l.id))
 const locked=new Set(edit.lockLotIds)
 for(const id of locked)if(!ids.has(id))throw Error('锁定的地块不存在，请重新选择 '+id)
 const rows=new Map<string,Row[]>()
 for(const row of grid.rows){
  const key=rowKey(row.roadId,row.front,row.y,row.line)
  const list=rows.get(key)
  if(list)list.push(row)
  else rows.set(key,[row])
 }
 const main=new Set(network.roads.filter(o=>o.role==='main').map(o=>o.id))
 const objects=new Map(previous.items.map(o=>[o.id,o]))
 const removed=new Set(edit.removeRoadIds),excluded=new Set(spec.excludedLotIds)
 const lots=structuredClone(previous.lots),parcels:Parcel[]=[],issues:PlanIssue[]=[]
 const buildings:Building[]=[],retainedLotIds:string[]=[],repaintLotIds:string[]=[]
 for(const [i,lot] of lots.entries()){
  if(!(i%16))await pause()
  const {id,bounds,buildingId,use}=lot
  const fixed=locked.has(id)||edit.lockAreas?.some(b=>overlaps(bounds,b))||
   edit.area&&!inside(bounds,edit.area)||lot.status==='blocked'
  if(removed.has(lot.roadId)){
   if(buildingId)throw Error('移除道路会影响地块 '+id+' 的建筑入口，请先复核道路依赖')
   lot.status='blocked'
   lot.reason='临街道路已移除，暂不可建'
   continue
  }
  const keep=fixed||lot.status==='excluded'&&excluded.has(id)
  const eligible=use?uses.includes(use):uses.some(k=>inZone(bounds,spec.area,spec.zoning?.[k]))
  const repaint=!keep&&(eligible||!use||edit.styles?.[use])&&
   configure(lot,previous.spec,spec,edit,uses)
  if(keep||!eligible){
   if(repaint)repaintLotIds.push(id)
   else retainedLotIds.push(id)
   if(lot.status!=='built')continue
   const saved=buildingId&&objects.get(previous.ids[buildingId])
   if(!buildingId||!saved||saved.kind!=='building'||saved.style!==use)
    throw Error('原方案缺少地块 '+id+' 的建筑记录，请重新规划')
   const unsafe=checkRetained(saved,lot,grid,spec.setback)
   if(unsafe)issues.push({level:'error',code:'RETAINED_UNSAFE',point:unsafe.point,id,
    message:'保留建筑「'+saved.name+'」地基或通道无法复核，'+unsafe.why})
   buildings.push({...structuredClone(saved),id:buildingId})
   if(excluded.has(id))issues.push({level:'warning',code:'LOT_RETAINED',point:lot.entry,id,
    message:'该地块已锁定或不在本次重算范围，保留原有建筑'})
   continue
  }
  clearAssignment(lot)
  if(excluded.has(id)){lot.status='excluded';lot.reason='已排除，保留为空地';continue}
  const p=inspect(lot,grid,rows,spec.setback)
  if(typeof p==='string'){
   lot.status='blocked';lot.reason=p
   issues.push({level:'warning',code:'LOT_UNAVAILABLE',point:lot.entry,id,message:'此处留空，'+p})
   continue
  }
  Object.assign(lot,approach(p.row,p.start,lot.width,spec.setback,p.doors))
  parcels.push(p)
 }
 return {lots,parcels,issues,main,retainedLotIds,repaintLotIds,buildings}
}
