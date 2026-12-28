import {cleanName} from '../design-limits'
import {cityPrompt} from '../city/intent-params'
import {bounds,center,hit,touches,type Bounds,type Item,type Point,type Project} from '../model'
import {nearestJoin} from '../network'
import {listStyles} from '../styles/presets'
import {districtSpec} from './spec'
import type {Connection,DistrictCandidate,DistrictSpec} from './types'

type Street=Extract<Item,{kind:'road'}>
export type Region='east'|'west'|'north'|'south'
export const labels={east:'东侧',west:'西侧',north:'北侧',south:'南侧',main:'主路沿街',any:'不限方位'}
export function half(area:Bounds,side:Region):Bounds{
 const {x,z}=center(area)
 if(side==='west')return {...area,maxX:x-1}
 if(side==='east')return {...area,minX:x}
 if(side==='north')return {...area,maxZ:z-1}
 return {...area,minZ:z}
}

const privateText=/(?:[a-z]:[\\/]|\\\\|(?:^|[\s，。])(?:\/|~\/)[\w.-]+\/|https?:\/\/|(?:sk-|bearer\s+)[a-z0-9_-]{6,}|(?:api[_ -]?key|password|token|密钥)\s*[:=：])/i
const publicId=(id:string)=>/^[-.\w]{1,128}$/.test(id)&&!privateText.test(id)
const label=(name:string)=>privateText.test(name)?'未命名':cleanName(name).slice(0,48)
const same=(a:Point,b:Point)=>a.x===b.x&&a.y===b.y&&a.z===b.z
const present=(area:Bounds,p:Point)=>hit(area,p.x,p.z)&&p.y>=area.minY&&p.y<=area.maxY

function approach(o:Street,spec:DistrictSpec){
 const a=spec.area,{x,z}=center(a)
 const margin=Math.floor(spec.mainWidth/2)+spec.sidewalk
 const usable=(p:Point)=>present(a,p)&&p.x>=a.minX+margin&&p.x<=a.maxX-margin&&p.z>=a.minZ+margin&&p.z<=a.maxZ-margin
 const ends=[o.points[0],o.points.at(-1)!]
 const distance=(p:Point)=>Math.hypot(p.x-x,p.z-z)
 const p=ends.filter(usable).sort((a,b)=>distance(a)-distance(b))[0]??o.points.find(usable)
 if(p)return {x:p.x,y:p.y,z:p.z,roadId:o.id}
}

/** Prefer a pair of incoming ground streets on opposite boundaries.
 * Internal streets which terminate on the same corner are not extra pins. */
function incoming(roads:Street[],spec:DistrictSpec,joint=!!spec.city){
 const a=spec.area
 const candidates=roads.flatMap(o=>{
  const p=approach(o,spec)
  if(!p)return []
  const outside=[o.points[0],o.points.at(-1)!].find(t=>!hit(a,t.x,t.z))
  if(!outside)return []
  const side=outside.x<a.minX?'west':outside.x>a.maxX?'east':outside.z<a.minZ?'north':'south'
  return [{p,side}]
 })
 const mid=center(a),axis=a.maxX-a.minX>=a.maxZ-a.minZ
 for(const x of [axis,!axis]){
  const score=(p:Point)=>Math.abs(x?p.z-mid.z:p.x-mid.x)
  const best=(side:string)=>candidates.filter(c=>c.side===side).sort((a,b)=>score(a.p)-score(b.p))[0]?.p
  const l=best(x?'west':'north'),r=best(x?'east':'south')
  if(l&&r&&!same(l,r))return [l,r]
 }
 // New waterfronts often take one northern collector across the river
 // and one freight road from the west. Both are real incoming endpoints.
 if(joint&&candidates.length===2&&candidates[0].side!==candidates[1].side){
  const pair=candidates.sort((a,b)=>Number(b.side==='north')-Number(a.side==='north')).map(c=>c.p)
  if(!same(pair[0],pair[1]))return pair
 }
 if(joint&&candidates.length===1)return [candidates[0].p]
 return []
}

export function intentSite(project:Project,prompt:string,base?:Partial<DistrictSpec>,previous?:DistrictCandidate){
 if(typeof prompt!=='string'||!prompt.trim())throw Error('请描述想规划的街区或希望调整的内容')
 if(prompt.length>4096||/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(prompt))throw Error('规划要求请使用不超过 4096 个字符的文本')
 if(privateText.test(prompt))throw Error('请移除规划要求中的本地路径、链接或密钥')
 if(!base?.area&&!previous?.spec.area)throw Error('请先框选规划范围或在表单中指定边界')
 const supplied=base?.area?base:previous?.spec
 const spec=districtSpec(project,supplied)
 const {area,counts,seed,gap,mainWidth,branchWidth,sidewalk,spacing,setback,maxSlope,waterBuffer}=spec
 const objects=project.objects.filter(o=>!o.hidden&&touches(bounds(o),area))
 const locked=new Set(spec.keepIds)
 const roads=objects.filter((o):o is Street=>o.kind==='road'&&!o.locked&&!locked.has(o.id))
 const styles=listStyles(project)
 const refersTo=(o:{id:string,name:string})=>prompt.includes(o.id)||!!o.name&&prompt.includes(o.name)
 const priority=(o:Item)=>refersTo(o)?0:locked.has(o.id)||o.locked?1:o.kind==='road'?2:3
 const buckets:Item[][]=[[],[],[],[]]
 for(const o of objects)if(publicId(o.id)){
  const list=buckets[priority(o)]
  if(list.length<64)list.push(o)
 }
 const visible=buckets.flat().slice(0,64)
 const applied=Object.values(spec.styles??{})
 const selected=(o:{id:string,name:string})=>refersTo(o)||applied.some(ref=>ref.id===o.id)
 const choices=styles.filter(s=>publicId(s.id)).sort((a,b)=>Number(selected(b))-Number(selected(a))).slice(0,32)
 const joint=!!spec.city||cityPrompt(prompt.normalize('NFKC').replace(/\s+/g,'')).active
 const suggestion=incoming(roads,spec,joint)
 const wet=objects.some(o=>o.kind==='terrain'&&(o.nature?
  o.nature.chunks.some(t=>t.palette.some(s=>/^minecraft:water(\[|$)/.test(s))):o.water&&o.min<o.sea))
 const mid=center(area)
 const context={
  selection:{width:area.maxX-area.minX+1,depth:area.maxZ-area.minZ+1,
   protected:project.zones.filter(b=>touches(b,area)).length+spec.noBuild.length,
   water:wet?'设计水面':project.world?'需本地勘测':'未见水面'},
  parameters:{counts,seed,gap,mainWidth,branchWidth,sidewalk,spacing,setback,maxSlope,waterBuffer},
  ...(spec.city?{city:{water:spec.city.water,minWidth:spec.city.minWidth,maxWidth:spec.city.maxWidth,
   waterY:spec.city.waterY,depth:spec.city.depth,hills:spec.city.hills,bank:spec.city.bank,trees:spec.city.trees,
   beach:spec.city.beach,biomes:spec.city.biomes,boulevard:spec.city.boulevard,street:spec.city.street,
   walk:spec.city.walk,required:spec.city.required}}:{}),
  existing:visible.map(o=>{
   const p=center(bounds(o))
   return {id:o.id,name:label(o.name),kind:o.kind==='building'?o.style:o.kind,
    side:[p.x<mid.x?'west':'east',p.z<mid.z?'north':'south'],reserved:!!o.locked||locked.has(o.id)}
  }),
  selectedPinCount:spec.connections.length,
  selectedRoadIds:spec.connections.filter(p=>visible.some(o=>o.id===p.roadId)).map(p=>p.roadId),
  suggestedRoadIds:suggestion.filter(p=>visible.some(o=>o.id===p.roadId)).map(p=>p.roadId),
  styles:choices.map(({id,revision,name,appliesTo})=>({id,revision,name:label(name),appliesTo:[...appliesTo],
   activeFor:appliesTo.filter(k=>spec.styles?.[k]?.id===id)})),
  ...(previous?{previous:{counts:{warehouse:previous.placed.warehouse,residential:previous.placed.residential,shop:previous.placed.shop},
   gap:previous.spec.gap,seed:previous.spec.seed}}:{})
 }
 return {project,prompt:prompt.trim(),spec,previous,context,objects,roads,styles,wet,supplied}
}
export type Site=ReturnType<typeof intentSite>

function defaultPins(spec:DistrictSpec){
 const {area:a,connections}=spec
 if(!connections.length)return true
 if(connections.length!==2||connections.some(p=>p.roadId))return false
 const mid=center(a),x=a.maxX-a.minX>=a.maxZ-a.minZ
 const margin=Math.min(12,Math.floor(Math.max(a.maxX-a.minX,a.maxZ-a.minZ)/4))
 return connections.every(p=>x?
  Math.abs(p.z-mid.z)<=1&&(p.x===a.minX+margin||p.x===a.maxX-margin):
  Math.abs(p.x-mid.x)<=1&&(p.z===a.minZ+margin||p.z===a.maxZ-margin))
}

export function contacts(site:Site,spec:DistrictSpec,roadIds:string[]){
 const roads=site.roads.filter(o=>!spec.keepIds.includes(o.id))
 const out:Connection[]=[],auto=defaultPins(spec)
 function add(q:Connection){
  if(q.roadId){
   const road=roads.find(o=>o.id===q.roadId)
   if(!road)throw Error('接入道路不存在、已锁定或同时被要求保留，请另选接点')
   const snap=nearestJoin([road],q,.5)??nearestJoin([road],q,road.width/2)
   if(!snap||snap.point.y!==q.y)throw Error('指定接点不在对应道路的同一标高，请核对接点')
  }
  const duplicate=out.find(p=>same(q,p))
  if(!duplicate)out.push({...q})
  else if(!duplicate.roadId&&q.roadId)duplicate.roadId=q.roadId
 }
 if(!auto)for(const p of spec.connections)add(p)
 const incomingIds=spec.city&&auto?incoming(roads,spec).map(q=>q.roadId!):[]
 const selected=incomingIds.length===roadIds.length&&incomingIds.every(id=>roadIds.includes(id))?incomingIds:roadIds
 for(const id of selected){
  if(out.some(p=>p.roadId===id))continue
  const road=roads.find(o=>o.id===id)
  if(!road)throw Error('要求接入的道路不在选区内，或已锁定、保留，请核对道路')
  const p=approach(road,spec)
  if(!p)throw Error('所选道路缺少可接入的路点，请在地图上指定接入位置')
  add(p)
 }
 if(auto&&!out.length){
  const suggested=incoming(roads,spec)
  for(const p of suggested.length?suggested:spec.connections)add(p)
 }
 return out
}
