import {roadPath,roadRadius} from '../../engine/index.ts'
import {planTreeRows} from '../districts/shaded-trees'
import type {EstateRecord} from '../estate/types'
import {hit,type Bounds,type Road} from '../model'
import {variation} from '../urban/lot-appearance'
import type {StreetSpec,Streetscape} from './types'

export const facing=[[0,1],[-1,0],[0,-1],[1,0]]
export interface Slot {
 key:string
 role:'tree'|'seat'|'lamp'|'box'|Exclude<Streetscape,'none'|'auto'>
 x:number
 z:number
 rotation:number
 yard:boolean
 seed:number
 shifts:number[]
}

// Use the original arc distance, not a running count of accepted plants.
// Clipping a selection or introducing an obstacle must not reseed its neighbours.
export function streetSlots(road:Road,s:StreetSpec,area:Bounds,estates:EstateRecord[],
 path:(x:number,z:number)=>boolean,soil:(x:number,z:number)=>boolean,signal?:AbortSignal){
 const {spacing,setback,seed}=s,slots:Slot[]=[]
 const token=(id:string)=>Math.floor(variation(1997,'street-1/'+id)*4294967296).toString(36)
 const street=token(road.id)
 const profile=road.sidewalkProfile
 const extra=s.streetscape==='auto'?(profile==='arcade'?'arcade':profile==='riverside'?'railing':
  profile==='market'||profile==='arterial'?'shelter':undefined):s.streetscape==='none'?undefined:s.streetscape
 let work=0
 function charge(){
  if((work&4095)===0)signal?.throwIfAborted()
  if(++work>1_000_000||slots.length>=16384)throw Error('街道与院内绿化候选点过多，请缩小选区或增大株距')
 }
 function add(x:number,z:number,rotation:number,id:string,facility:boolean,station?:number,kind?:Slot['role']){
  if(!hit(area,x,z))return
  const key=street+'-'+id
  if(!facility&&variation(seed,'select/'+key)>=s.density/100)return
  const role=kind??(facility?(['seat','lamp','box'] as const)[Math.floor(variation(1997,key)*3)]:'tree')
  const yard=station===undefined,[dx,dz]=facing[rotation/90]
  const shifts=[0,-1,1,-2,2].filter(k=>{
   if(station===undefined)return facility||soil(x+k*dz,z-k*dx)
   const d=station+(id[0]==='l'?k:-k)
   return d>=setback&&d<=length-setback
  })
  if(shifts.length)slots.push({x,z,rotation,yard,role,shifts,key:role+'-'+key,
   seed:Math.floor(variation(seed,'shape/'+key)*4294967296)})
 }
 const {points,length}=roadPath(road.points),offset=roadRadius(road)+.5
 const shift=road.width%2===0?.5:0
 let arc=0
 for(let i=1;i<points.length;i++){
  const a=points[i-1],b=points[i],dx=b.x-a.x,dz=b.z-a.z,len=Math.hypot(dx,dz)
  const alongX=Math.abs(dx)>=Math.abs(dz),sx=alongX?0:shift,sz=alongX?shift:0
  const start:[number,number]=[a.x+sx,a.z+sz],end:[number,number]=[b.x+sx,b.z+sz]
  // Project the work rectangle onto the segment before enumerating stations.
  // Long roads crossing a small selection should cost only a few candidates.
  const x=dx>=0?area.minX:area.maxX,z=dz>=0?area.minZ:area.maxZ
  const lo=((x-a.x)*dx+(z-a.z)*dz)/len-2
  const hi=lo+(Math.abs(dx)*(area.maxX-area.minX)+Math.abs(dz)*(area.maxZ-area.minZ))/len+4
  const runs=['tree',...(s.furniture?['furniture']:[]),...(extra?['street']:[])]
  for(const run of runs){
   const large=run==='street',facility=run!=='tree'
   const step=large?(extra==='arcade'?7:extra==='shelter'?36:5):spacing*(facility?2:1)
   const first=setback+(large?3:facility?Math.floor(spacing/2):0)
   const at=first+Math.max(0,Math.ceil((arc+Math.max(0,lo)-first)/step))*step
   const stations:number[]=[]
   for(let d=at;d<arc+len&&d<=arc+hi&&d<=length-setback;d+=step){
    charge()
    stations.push(d-arc)
   }
   if(!stations.length)continue
   for(const p of planTreeRows({start,end,offset,stations:{left:stations,right:stations}})){
    const station=Math.round(arc+p.station)
    add(p.x,p.z,p.rotation,p.side[0]+'-'+station,facility,station,large?extra:undefined)
   }
  }
  arc+=len
 }
 for(const r of estates){
  const e=r.spec.estate
  const b=e.boundary,margin=e.wall.thickness+Math.floor(spacing/2),prefix='yard-'+token(e.key)+'-'
  const x0=b.minX+margin,z0=b.minZ+margin
  const X=Math.min(area.maxX,b.maxX-e.wall.thickness-1),Z=Math.min(area.maxZ,b.maxZ-e.wall.thickness-1)
  const align=(min:number,origin:number)=>origin+Math.max(0,Math.ceil((min-origin)/spacing))*spacing
  for(let z=align(area.minZ,z0);z<=Z;z+=spacing)for(let x=align(area.minX,x0);x<=X;x+=spacing){
   charge()
   const id=prefix+(x-b.minX)+'-'+(z-b.minZ)
   add(x,z,Math.floor(variation(seed,id)*4)*90,id,false)
  }
  // Seats face the actual edge of a courtyard path. Work in estate-local
  // coordinates so editing a different stretch of path cannot renumber them.
  if(s.furniture)for(let z=Math.max(area.minZ,b.minZ+1);z<=Z;z++)for(let x=Math.max(area.minX,b.minX+1);x<=X;x++){
   charge()
   if(path(x,z))continue
   for(const [turn,[dx,dz]] of facing.entries()){
    const along=dx?z-b.minZ:x-b.minX
    if(along%(spacing*2)!==spacing||!path(x+dx,z+dz))continue
    add(x,z,turn*90,prefix+(x-b.minX)+'-'+(z-b.minZ),true)
    break
   }
  }
 }
 return slots.sort((a,b)=>Number(b.role===extra)-Number(a.role===extra)||Number(b.role==='lamp')-Number(a.role==='lamp')||
  Number(b.role==='tree')-Number(a.role==='tree')||a.seed-b.seed)
}
