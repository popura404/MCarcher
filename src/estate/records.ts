import type {EstateDistrict,EstateRecord,EstateSpec} from './types'
import {estatePlinth,estateSpec} from './spec'
import {box,DISTRICT_DEFAULTS,DISTRICT_LIMIT} from '../urban/spec'

function valid(ok:unknown):asserts ok{
 if(!ok)throw Error('小区记录、分组或对象归属无效')
}
function exact(raw:unknown,keys:string[]){
 valid(raw&&typeof raw==='object'&&!Array.isArray(raw)&&Object.keys(raw).length===keys.length&&keys.every(k=>Object.hasOwn(raw,k)))
}
const id=(v:unknown)=>typeof v==='string'&&/^[-.\w]{1,128}$/.test(v)
const same=(v:unknown,expected:unknown):boolean=>{
 if(expected===null||typeof expected!=='object')return v===expected
 if(!v||typeof v!=='object'||Array.isArray(expected)!==Array.isArray(v))return false
 const keys=Object.keys(expected)
 return Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k)&&same(Reflect.get(v,k),Reflect.get(expected,k)))
}

function gateBindings(e:EstateSpec){
 return e.gates.map(({key,targetRoadIds:[roadId],required,use})=>({key,roadId,required,...(use?{use}:{})}))
}

// An unchanged review of a legacy record must not force a new save format
// or silently replace a fingerprint belonging to a hand-edited facade.
export function designRecord(spec:EstateDistrict,previous:EstateRecord|undefined,edited:boolean,digests:string[]){
 if(previous&&!previous.gateBindings&&!edited&&same(previous.spec,spec))
  return {digests:previous.digests.slice()}
 return {gateBindings:gateBindings(spec.estate),digests}
}

// Object membership may outlive edits and deletions. Do not repair or execute
// saved plans on load. Reopening checks the live objects and their elevations.
export function validateEstates(records:EstateRecord[]){
 valid(Array.isArray(records)&&records.length<=1024)
 const claimed=new Set<string>(),names=new Set<string>()
 for(const r of records){
  exact(r,['algorithm','spec','ids','groundY','target','targets','groups','wallIds','pathIds','digests',
   ...(r?.gateBindings===undefined?[]:['gateBindings']),...(r?.pendingClosure===undefined?[]:['pendingClosure'])])
  valid(r.pendingClosure===undefined||r.pendingClosure===true)
  valid(r.algorithm==='estate-1')
  const s=r.spec
  exact(s,['estate','area','counts','connections','noBuild','keepIds','excludedLotIds',...Object.keys(DISTRICT_DEFAULTS)])
  const a=box(s.area,'小区施工范围'),w=a.maxX-a.minX+1,d=a.maxZ-a.minZ+1
  valid(w<=1024&&d<=1024&&w*d<=DISTRICT_LIMIT)
  const e=estateSpec(s.estate,a),g=e.gates[0]
  valid(same(s.estate,e)&&!names.has(e.key))
  if(r.gateBindings!==undefined)valid(same(r.gateBindings,gateBindings(e)))
  else valid(!e.wall.plaques&&!e.plinths&&e.wall.style!=='openHedge'&&e.gates.every(other=>
   !other.use&&other.side===g.side&&other.targetRoadIds[0]===g.targetRoadIds[0]))
  names.add(e.key)
  valid(same(s.connections,[])&&same(s.excludedLotIds,[]))
  valid(Array.isArray(s.noBuild)&&s.noBuild.length<=64&&Array.isArray(s.keepIds)&&s.keepIds.length<=512&&s.keepIds.every(id))
  s.noBuild.forEach(b=>box(b,'小区禁建区'))
  for(const k of Object.keys(DISTRICT_DEFAULTS) as (keyof typeof DISTRICT_DEFAULTS)[])
   valid(Number.isSafeInteger(s[k])&&s[k]>=0&&s[k]<=2147483647)
  exact(s.counts,['warehouse','residential','shop'])
  const n=s.counts.residential
  valid(Number.isSafeInteger(n)&&n>=1&&n<=32&&s.counts.warehouse===0&&s.counts.shop===0)
  valid(!e.facades?.some(f=>f.home>n)&&!e.plinths?.some(p=>p.home>n))
  const homes=Array.from({length:n},(_,i)=>'home-'+(i+1))
  const walls=['wall-north','wall-south','wall-west','wall-east'],paths=['path-core','path-gate']
  const keys=[...homes,...walls,...paths]
  exact(r.ids,keys)
  for(const k of keys){
   const value=r.ids[k]
   valid(id(value)&&e.gates.every(gate=>value!==gate.targetRoadIds[0])&&!claimed.has(value))
   claimed.add(value)
  }
  const groups=Math.ceil(n/8)
  valid(Array.isArray(r.groups)&&r.groups.length===groups)
  let index=0
  for(let i=0;i<groups;i++){
   const size=Math.floor(n/groups)+Number(i<n%groups)
   valid(same(r.groups[i],homes.slice(index,index+size).map(k=>r.ids[k])))
   index+=size
  }
  valid(same(r.wallIds,walls.map(k=>r.ids[k]))&&same(r.pathIds,paths.map(k=>r.ids[k])))
  valid(Array.isArray(r.digests)&&r.digests.length===keys.length&&r.digests.every(d=>typeof d==='string'&&/^[a-f0-9]{1,8}-[a-f0-9]{1,8}$/.test(d)))
  const highest=Math.max(...homes.map((_,i)=>estatePlinth(e,i+1)))
  const y=r.groundY,roof=y+Math.max(highest+e.building.floors*5+2,e.wall.height)
  valid(Number.isInteger(y)&&y>=Math.max(-64,a.minY)&&roof<=Math.min(319,a.maxY))
  valid(Array.isArray(r.targets)&&r.targets.length===e.gates.length&&same(r.target,r.targets[0]))
  for(const [i,t] of r.targets.entries()){
   exact(t,['x','y','z'])
   const b=e.boundary,g=e.gates[i]
   valid(t.y===y+1&&Number.isInteger(t.x)&&Number.isInteger(t.z))
   valid(g.side==='south'||g.side==='north'?
    t.x===b.minX+g.offset&&(g.side==='south'?t.z>b.maxZ&&t.z<=a.maxZ+1:t.z<b.minZ&&t.z>=a.minZ-1):
    t.z===b.minZ+g.offset&&(g.side==='east'?t.x>b.maxX&&t.x<=a.maxX+1:t.x<b.minX&&t.x>=a.minX-1))
  }
 }
}
