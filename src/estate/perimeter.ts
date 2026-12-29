import {generate,type DetailBox,type Emit,type Road} from '../../engine/index.ts'
import {isAir} from '../../engine/states.ts'
import {roadBudget} from '../agent-sample'
import {EDGE} from '../design-limits'
import {compileBoxes} from '../structure'
import type {EstateDistrict,EstateGate,EstateRecord,EstateSpec} from './types'

// u follows the gate offset (always +X or +Z), v increases towards the
// street. Keep the offset convention even when the facade is reversed.
export function estateAxes({boundary:b,gates,wall:{thickness=1}}:EstateSpec,gate=gates[0]){
 const {side}=gate,across=side==='north'||side==='south'
 const sign=side==='north'||side==='west'?-1:1
 const x0=side==='west'?b.maxX:b.minX,z0=side==='north'?b.maxZ:b.minZ
 const at=(u:number,v:number)=>across?{x:x0+u,z:z0+v*sign}:{x:x0+v*sign,z:z0+u}
 const outward=(x:number,z:number)=>sign*(across?z-z0:x-x0)
 const width=b.maxX-b.minX+1,depth=b.maxZ-b.minZ+1
 return {at,outward,thickness,rotation:{south:0,west:90,north:180,east:270}[side],
  span:across?width:depth,reach:across?depth:width}
}

// A lost optional frontage does not move the existing pavement. The saved
// endpoint describes geometry only. The final scene still determines access.
export function preservedExit(prior:EstateRecord|undefined,e:EstateSpec,i:number){
 const old=prior?.spec.estate,gate=e.gates[i],prev=old?.gates[i]
 if(!old||!prev||prev.required||gate.required||old.key!==e.key||
  gate.key!==prev.key||gate.use!==prev.use||gate.side!==prev.side||gate.offset!==prev.offset||
  gate.width!==prev.width||gate.targetRoadIds[0]!==prev.targetRoadIds[0]||
  e.wall.thickness!==old.wall.thickness||(e.walk?.mainWidth??3)!==(old.walk?.mainWidth??3)||
  (e.walk?.surface??'plain')!==(old.walk?.surface??'plain')||
  JSON.stringify(e.boundary)!==JSON.stringify(old.boundary))return
 return prior?.targets[i]
}

/** Stop the connector *before* the first road surface, including rounded
 * end caps. A guessed centreline distance can overwrite lanes on bends. */
export function publicWalks(spec:EstateDistrict,groundY:number,road:Road,roads:Road[]=[road],prior?:EstateRecord){
 const charge=roadBudget()
 return spec.estate.gates.map((gate,i)=>{
  const target=preservedExit(prior,spec.estate,i)
  if(target)return {target:{...target},stop:estateAxes(spec.estate,gate).outward(target.x,target.z)}
  return publicWalk(spec,groundY,roads.find(r=>r.id===gate.targetRoadIds[0])??road,gate,charge)
 })
}

function publicWalk({estate,area}:EstateDistrict,groundY:number,road:Road,gate:EstateGate,charge:ReturnType<typeof roadBudget>){
 const {offset,targetRoadIds:[id]}=gate
 if(road.id!==id||road.network||!road.sidewalk)throw Error('院门 '+gate.key+' 须连接指定的带人行道普通道路')
 const {at,outward,reach}=estateAxes(estate,gate)
 // A read-only target may be the very next cell past the selection.
 const edge=Math.max(outward(area.minX,area.minZ),outward(area.maxX,area.maxZ))
 const end=Math.min(edge+1,Math.max(outward(-EDGE,-EDGE),outward(EDGE,EDGE)))
 const main=estate.walk?.mainWidth??3,half=Math.floor(main/2)
 const a=at(offset-half,reach-1),b=at(offset+half,end)
 const clip={minX:Math.min(a.x,b.x),maxX:Math.max(a.x,b.x),minZ:Math.min(a.z,b.z),maxZ:Math.max(a.z,b.z)}
 charge([road],{...clip,minY:-4096,maxY:4096})
 let first=Infinity,clear=true,lanes=0
 const blocked=new Set<number>()
 const emit:Emit=(x,y,z,state)=>{
  if(y>groundY&&y<=groundY+2&&!isAir(state))blocked.add(outward(x,z))
 }
 emit.roadSurface=({x,y,z,kind})=>{
  const v=outward(x,z)
  if(v<first){first=v;lanes=0;clear=true}
  if(v===first){lanes++;clear&&=kind==='sidewalk'&&y===groundY}
 }
 generate([road],emit,clip)
 if(first===Infinity)throw Error('院门 '+gate.key+' 正前方未找到指定人行道，请调整门位或扩大院外接驳选区')
 if(first<reach||lanes!==main||!clear||blocked.has(first)){
  const p=at(offset,first)
  throw Error('院门 '+gate.key+' 接驳处 ('+p.x+', '+p.z+') 需要连续 '+main+' 格同高、无路灯的院外人行道，请调整门位')
 }
 return {stop:first,target:{...at(offset,first),y:groundY+1}}
}

export function feature(id:string,name:string,y:number,boxes:DetailBox[]){
 return compileBoxes(id,{x:0,y,z:0},name,boxes,{cells:0,volume:0,writes:0})
}

export const gatePlaques=['minecraft:red_concrete','minecraft:blue_concrete',
 'minecraft:yellow_concrete','minecraft:green_concrete'] as const

/** Horizontal edges own both corners. Each wall is a separate object,
 * so moving a gate leaves the other three objects unchanged. */
export function estateWalls({boundary:b,wall:{height,postEvery,thickness=1,style='brick',plaques},gates}:EstateSpec,y:number){
 const names={north:'北',south:'南',west:'西',east:'东'}
 return (['north','south','west','east'] as const).map(side=>{
  const horizontal=side==='north'||side==='south'
  const end=horizontal?b.maxX-b.minX:b.maxZ-b.minZ
  const boxes:DetailBox[]=[],openings=gates.filter(g=>g.side===side)
  const skip=horizontal?0:thickness
  for(let i=skip;i<=end-skip;i++){
   let distance=Infinity
   for(const g of openings)distance=Math.min(distance,Math.abs(i-g.offset)-Math.floor(g.width/2))
   if(distance<=0)continue
   const x=horizontal?b.minX+i:side==='west'?b.minX:b.maxX-thickness+1
   const z=horizontal?side==='north'?b.minZ:b.maxZ-thickness+1:b.minZ+i
   const X=horizontal?x:x+thickness-1,Z=horizontal?z+thickness-1:z
   const post=i%postEvery===0||i<thickness||i>end-thickness||distance===1
   if(style==='openHedge'){
    if(i%6!==4&&i%6!==5)boxes.push([x,1,z,X,1,Z,'minecraft:oak_leaves[persistent=true]'])
   }else if(plaques&&distance===1){
    // Replace exactly one block on the outer face. Leave the rest of a
    // thick post intact. No overlapping writes or additional footprint.
    const gate=gates.findIndex(g=>g.side===side&&Math.abs(i-g.offset)===Math.floor(g.width/2)+1)
    const px=side==='east'?X:x,pz=side==='south'?Z:z,stone='minecraft:stone_bricks'
    boxes.push([x,1,z,X,1,Z,stone],[px,2,pz,px,2,pz,gatePlaques[gate]])
    if(thickness>1)boxes.push([x+Number(side==='west'),2,z+Number(side==='north'),
     X-Number(side==='east'),2,Z-Number(side==='south'),stone])
    if(height>2)boxes.push([x,3,z,X,height,Z,stone])
   }else if(post||style==='brick'){
    if(!post)boxes.push([x,1,z,X,height-1,Z,'minecraft:bricks'])
    boxes.push([x,post?1:height,z,X,height,Z,'minecraft:stone_bricks'])
   }else{
    const base=style==='rail'?Math.floor(height/2):1
    const bars=horizontal?'minecraft:iron_bars[east=true,west=true]':'minecraft:iron_bars[north=true,south=true]'
    boxes.push([x,1,z,X,base,Z,style==='rail'?'minecraft:polished_andesite':'minecraft:mossy_stone_bricks'])
    boxes.push([x,base+1,z,X,height,Z,style==='rail'?bars:'minecraft:oak_leaves[persistent=true]'])
   }
  }
  return feature('wall-'+side,names[side]+'院墙',y,boxes)
 })
}
