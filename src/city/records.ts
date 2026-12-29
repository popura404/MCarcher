import {EDGE} from '../design-limits'
import {makeBuilding} from '../../engine/index.ts'
import {validateArchitecture} from '../architecture'
import type {Bounds,Point} from '../model'
import type {DistrictLot} from '../urban/types'
import {CITY_ALGORITHM,type CityRecord} from './types'

// Historical links can outlive individual objects or style revisions.
// They are descriptions, never executable commands or authority to edit.
function valid(ok:unknown):asserts ok{
 if(!ok)throw Error('工程中的联合规划参数或依赖记录无效')
}
function record(o:unknown,allowed:string){
 valid(o&&typeof o==='object'&&!Array.isArray(o))
 valid(Object.getPrototypeOf(o)===Object.prototype||Object.getPrototypeOf(o)===null)
 const keys=allowed.split(' ')
 valid(Object.keys(o).every(k=>keys.includes(k)))
}
function id(v:unknown){
 valid(typeof v==='string'&&/^[-.\w]{1,128}$/.test(v))
}
function ids(v:unknown,max:number){
 valid(Array.isArray(v)&&v.length<=max&&new Set(v).size===v.length)
 for(const s of v)id(s)
}
const between=(n:number,lo:number,hi:number)=>Number.isSafeInteger(n)&&n>=lo&&n<=hi
function box(b:Bounds,a:Bounds={minX:-EDGE,minZ:-EDGE,minY:-2048,maxX:EDGE,maxZ:EDGE,maxY:2047}){
 record(b,'minX minY minZ maxX maxY maxZ')
 valid(between(b.minX,a.minX,a.maxX)&&between(b.maxX,b.minX,a.maxX)&&
  between(b.minY,a.minY,a.maxY)&&between(b.maxY,b.minY,a.maxY)&&
  between(b.minZ,a.minZ,a.maxZ)&&between(b.maxZ,b.minZ,a.maxZ))
}
function point(p:Point,a:Bounds){
 valid(between(p.x,a.minX,a.maxX)&&between(p.y,a.minY,a.maxY)&&between(p.z,a.minZ,a.maxZ))
}
function reference(ref:{id:string,revision:number}){
 record(ref,'id revision')
 id(ref.id)
 valid(Number.isSafeInteger(ref.revision)&&ref.revision>0)
}

// The frontage runs along X for north/south lots and along Z otherwise.
// Changing a road grade may move the curb while a retained door stays put.
// The setback is measured from the parcel edge, not that retained doorway.
function geometry(l:DistrictLot,a:Bounds,setback:number,rise:number){
 const {bounds:b,front,entry,sidewalk}=l
 box(b,a)
 record(entry,'x y z');point(entry,b)
 record(sidewalk,'x y z');point(sidewalk,a)
 valid(l.y===b.minY&&entry.y===l.y+1+rise&&sidewalk.y===l.y+1)
 const alongX=front==='north'||front==='south'
 const dx=b.maxX-b.minX+1,dz=b.maxZ-b.minZ+1
 valid(l.width===(alongX?dx:dz)&&l.depth===(alongX?dz:dx))
 const distance=setback+1
 if(alongX)valid(entry.x===sidewalk.x&&sidewalk.z===(front==='north'?b.minZ-distance:b.maxZ+distance))
 else valid(entry.z===sidewalk.z&&sidewalk.x===(front==='west'?b.minX-distance:b.maxX+distance))
}
function facade(l:DistrictLot,b:Bounds){
 valid(l.y===b.minY)
 if(l.front==='north'||l.front==='south')valid(l.entry.z===(l.front==='north'?b.minZ:b.maxZ))
 else valid(l.entry.x===(l.front==='west'?b.minX:b.maxX))
}
function attached(a:Bounds,b:Bounds){
 return a.minY<=b.maxY&&b.minY<=a.maxY&&
  Math.max(a.minX-b.maxX,b.minX-a.maxX,a.minZ-b.maxZ,b.minZ-a.maxZ)===1
}

/** Never resurrect private session IDs, lock rectangles or terrain tickets
 * from an archive, including when a project came from another host. */
export function validateCityPlans(list:CityRecord[]){
 valid(Array.isArray(list)&&list.length<=1024)
 const claims=new Set<string>()
 for(const plan of list){
  record(plan,'algorithm spec variant links local parcels digests defaults omittedStreets')
  valid(plan.algorithm===CITY_ALGORITHM&&[0,1].includes(plan.variant))
  if(plan.omittedStreets!==undefined){
   const names=plan.omittedStreets
   ids(names,128)
   valid(names.length&&names.every(k=>/^[a-z]+(?:-\d+)?$/.test(k)))
  }
  const {spec,links,local}=plan
  record(spec,'area city connections counts seed mainWidth branchWidth sidewalk spacing maxSlope setback gap waterBuffer noBuild keepIds excludedLotIds zoning styles appearance entranceDesign')
  const entrance=spec.entranceDesign
  if(entrance!==undefined){
   validateArchitecture({...makeBuilding('home',0,0,0,{style:'residential'}),entranceDesign:entrance})
   valid(spec.setback>=entrance.porch.depth+entrance.base.plinthHeight+1)
  }
  valid(spec.appearance===undefined||spec.appearance==='frontage-v1')
  box(spec.area)
  const a=spec.area,w=a.maxX-a.minX+1,d=a.maxZ-a.minZ+1
  valid(w<=1024&&d<=1024&&w*d<=393216)
  ids(spec.keepIds,512);ids(spec.excludedLotIds,512)
  valid(Array.isArray(spec.connections)&&spec.connections.length<=8)
  for(const p of spec.connections){
   record(p,'x y z roadId');point(p,a)
   if(p.roadId!==undefined)id(p.roadId)
  }
  valid(new Set(spec.connections.map(p=>[p.x,p.y,p.z].join())).size===spec.connections.length)
  valid(Array.isArray(spec.noBuild)&&spec.noBuild.length<=64)
  for(const b of spec.noBuild)box(b)
  const use='warehouse residential shop'
  record(spec.counts,use)
  const counts=[spec.counts.warehouse,spec.counts.residential,spec.counts.shop]
  valid(counts.every(n=>Number.isInteger(n)&&n>=0)&&counts.reduce((s,n)=>s+n,0)<=128)
  if(spec.styles!==undefined){
   record(spec.styles,use+' road')
   for(const v of Object.values(spec.styles))reference(v)
  }
  if(spec.zoning!==undefined){
   record(spec.zoning,use)
   valid(Object.values(spec.zoning).every(z=>['any','west','east','north','south','main'].includes(z)))
  }
  const c=spec.city
  record(c,'water river minWidth maxWidth waterY depth hills bank beach trees biomes waterBiome bankBiome hillBiome boulevard street walk required source')
  valid(['new','existing','none'].includes(c.water)&&['L2','L3'].includes(c.boulevard)&&['L3','L4','L5'].includes(c.street))
  valid(Array.isArray(c.river)&&c.river.length<=64&&(c.water==='new'?c.river.length>=2:!c.river.length))
  for(const [i,p] of c.river.entries()){
   record(p,'x z')
   valid(between(p.x,a.minX,a.maxX)&&between(p.z,a.minZ,a.maxZ)&&(i?c.river[i-1].x<p.x:p.x===a.minX))
  }
  if(c.water==='new')valid(c.river.at(-1)?.x===a.maxX)
  for(const s of [c.hillBiome,c.bankBiome,c.waterBiome])
   valid(typeof s==='string'&&s.length<=512&&/^[-a-z0-9_.]+:[a-z0-9_./-]+$/.test(s))
  valid([c.beach,c.biomes,c.walk,c.required].every(o=>typeof o==='boolean'))
  valid(between(spec.seed,0,2147483647)&&between(spec.mainWidth,3,21)&&between(spec.branchWidth,3,spec.mainWidth)&&
   between(spec.sidewalk,1,6)&&(spec.spacing===0||between(spec.spacing,24,512))&&between(spec.maxSlope,2,32)&&
   between(spec.gap,1,32)&&between(spec.setback,1,14)&&between(spec.waterBuffer,0,32))
  valid(between(c.waterY,a.minY,a.maxY)&&between(c.minWidth,2,96)&&between(c.maxWidth,c.minWidth,96)&&
   between(c.depth,1,32)&&between(c.hills,0,64)&&between(c.bank,1,16)&&between(c.trees,0,100))
  if(c.source!==undefined){
   const s=c.source
   record(s,'id revision recipeId recipeRevision')
   reference({id:s.id,revision:s.revision})
   if(s.recipeId!==undefined||s.recipeRevision!==undefined)
    valid(typeof s.recipeId==='string'&&/^[-.\w:]{1,96}$/.test(s.recipeId)&&
     !['constructor','prototype','__proto__'].includes(s.recipeId)&&between(s.recipeRevision!,1,2147483647))
  }
  valid(Array.isArray(links)&&links.length>0&&links.length<=4096)
  const occupied=new Set<string>()
  for(const l of links){
   record(l,'id stage area needs lot entry')
   id(l.id)
   valid(!claims.has(l.id))
   claims.add(l.id)
   // Dependencies may also name the input layer or external roads, and
   // turning rules can point forward. They need not be owned by this plan.
   ids(l.needs,4096)
   valid(!l.needs.includes(l.id))
   box(l.area,a)
   valid(['site','land','banks','network','lots','buildings','finish'].includes(l.stage))
   if(l.lot!==undefined){
    id(l.lot)
    valid(l.stage==='buildings'&&!occupied.has(l.lot)&&l.entry!==undefined)
    occupied.add(l.lot)
    record(l.entry,'x y z');point(l.entry,l.area)
   }else valid(l.entry===undefined)
  }
  const parcels=new Set<string>()
  const bodies=new Map<string,Bounds>()
  const owned=new Map(links.map(l=>[l.id,l]))
  if(plan.defaults!==undefined){
   record(plan.defaults,'gap seed')
   valid(between(plan.defaults.gap,1,32)&&between(plan.defaults.seed,0,2147483647))
  }
  if(plan.digests!==undefined||plan.parcels!==undefined){
   valid(Array.isArray(plan.digests)&&plan.digests.length===links.length)
   for(const d of plan.digests)valid(typeof d==='string'&&/^[0-9a-f]{1,8}-[0-9a-f]{1,8}$/.test(d))
   valid(Array.isArray(plan.parcels)&&plan.parcels.length<=8192)
   for(const l of plan.parcels){
    record(l,'id roadId front bounds width depth y entry sidewalk use buildingId status reason')
    id(l.id);id(l.roadId)
    valid(!parcels.has(l.id))
    parcels.add(l.id)
    valid(['built','available','excluded','blocked'].includes(l.status)&&['north','south','east','west'].includes(l.front))
    const road=owned.get(l.roadId)
    valid(road?road.stage==='network':l.status==='blocked')
    const door=l.use==='residential'?entrance:undefined
    geometry(l,a,spec.setback,door?.base.plinthHeight??0)
    const built=l.status==='built'
    valid(built===(l.buildingId!==undefined)&&built===(l.use!==undefined))
    if(l.buildingId!==undefined){
     id(l.buildingId)
     valid(l.use!==undefined&&use.split(' ').includes(l.use))
     const building=owned.get(l.buildingId)
     valid(road&&building?.lot===l.id&&building.entry&&building.needs.includes(l.roadId))
     point({...l.sidewalk,y:l.y},road.area)
     // The saved link includes all writes, but the parcel ends at the
     // facade. Remove only the documented projection on its front side.
     const body={...building.area}
     if(door){
      const run=door.porch.depth+door.base.plinthHeight,r=door.porch.width>>1
      if(l.front==='north')body.minZ+=run
      if(l.front==='south')body.maxZ-=run
      if(l.front==='west')body.minX+=run
      if(l.front==='east')body.maxX-=run
      valid(l.front==='north'||l.front==='south'?
       l.entry.x-r>=body.minX&&l.entry.x+r<=body.maxX:l.entry.z-r>=body.minZ&&l.entry.z+r<=body.maxZ)
     }
     box(body,l.bounds)
     facade(l,body)
     bodies.set(building.id,body)
     valid(building.entry.x===l.entry.x&&building.entry.y===l.entry.y&&building.entry.z===l.entry.z)
     occupied.delete(l.id)
    }
    valid(l.reason===undefined||typeof l.reason==='string'&&l.reason.length<=4096)
   }
   valid(!occupied.size)
   // Both v1 residential recipes attach each fixture one block outside
   // its parent wall. Check the recorded boxes, never the live objects.
   for(const l of links)if(l.stage==='buildings'&&!l.lot){
    const parents=l.needs.map(n=>owned.get(n)).filter(n=>n?.lot)
    valid(parents.length===1&&attached(l.area,bodies.get(parents[0]!.id)!))
   }
  }
  valid(Array.isArray(local)&&local.length<=8192)
  valid(new Set(local.map(v=>v?.id)).size===local.length)
  for(const item of local){
   if(plan.parcels)valid(parcels.has(item?.id))
   record(item,'id local');id(item.id);record(item.local,use)
   for(const value of Object.values(item.local)){
    record(value,'gap seed style')
    if(value.gap!==undefined)valid(between(value.gap,1,32))
    if(value.seed!==undefined)valid(between(value.seed,0,2147483647))
    if(value.style!==undefined)reference(value.style)
   }
  }
 }
}
