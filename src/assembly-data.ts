import {quarter,type DetailBox} from '../engine/model.ts'
import {canonicalState,transformState,transformXZ} from '../engine/states.ts'
import {buildingGeometry} from '../engine/building-geometry.ts'
import {buildingEntrances} from '../engine/buildings.ts'
import {courtyardV1} from './assembly-recipes/courtyard'
import {residenceV1} from './assembly-recipes/cn-residence'
import {shopHouseV1} from './assembly-recipes/shop-house'
import type {Item,Project,Template} from './model'
import {compileBoxes,type Budget} from './structure'

const slots=['front','east'] as const
const shopSlots=['front'] as const
type Slot=typeof slots[number]
export type Assembly=
 | {recipe:'cn-residence'|'courtyard-residence';version:1;slots:Record<Slot,string>}
 | {recipe:'shop-house';version:1;slots:{front:string;east?:never}}
export type Binding={parentId:string;slot:Slot}
type Root=Extract<Item,{kind:'building'}>
type Child=Extract<Item,{kind:'prefab'}>

function exact(input:unknown,keys:readonly string[]){
 return !!input&&typeof input==='object'&&!Array.isArray(input)&&
  Object.keys(input).length===keys.length&&keys.every(k=>Object.hasOwn(input,k))
}
function checkRecipe(a:Assembly){
 if(!['cn-residence','courtyard-residence','shop-house'].includes(a.recipe)||a.version!==1)
  throw Error('不支持的联动规则或版本，当前支持 cn-residence、courtyard-residence 和 shop-house v1')
}
// External operations can choose only a built-in recipe. Persistent IDs
// always come from the host and are never part of that operation schema.
export function newAssembly(input:unknown,uid:()=>string):Assembly{
 if(!exact(input,['recipe','version']))throw Error('assembly 仅允许指定 recipe 和 version')
 const a=input as Assembly
 checkRecipe(a)
 const front=uid()
 if(a.recipe==='shop-house')return {recipe:a.recipe,version:1,slots:{front}}
 return {recipe:a.recipe,version:1,slots:{front,east:uid()}}
}
type Part={name:string;boxes:DetailBox[]}
function recipeParts(root:Root,recipe:Assembly['recipe']):{front:Part;east?:Part}{
 switch(recipe){
  case 'cn-residence':return residenceV1(root)
  case 'courtyard-residence':return courtyardV1(root)
  case 'shop-house':return shopHouseV1(root)
 }
}
// A recipe extends outside the parent's local rectangle. Sample in that
// same frame so facade and eaves use exactly the same lattice phase as the
// building. Bake only these derived snapshots, never the editable parent.
function rotatedAttachment(root:Root,boxes:DetailBox[]):DetailBox[]{
 const geo=buildingGeometry(root),doors=buildingEntrances(root)
 const output:DetailBox[]=[]
 for(const [x,y,z,X,Y,Z,state] of boxes){
  const corners=[geo.project(x,z),geo.project(X,z),geo.project(x,Z),geo.project(X,Z)]
  const xs=corners.map(p=>p[0]),zs=corners.map(p=>p[1])
  const left=Math.floor(Math.min(...xs)),right=Math.ceil(Math.max(...xs))
  const back=Math.floor(Math.min(...zs)),front=Math.ceil(Math.max(...zs))
  const rotated=transformState(state,root.rotation)
  function write(i:number,j:number){
   const entry=doors.some(p=>root.x+i===p.x+p.dx&&root.z+j===p.z+p.dz)
   if(entry&&y<=2&&Y>=1){
    if(y===0)output.push([i,0,j,i,0,j,rotated])
    if(Y>=3)output.push([i,3,j,i,Y,j,rotated])
   }else output.push([i,y,j,i,Y,j,rotated])
  }
  const before=output.length
  for(let i=left;i<=right;i++)for(let j=back;j<=front;j++){
   const [u,v]=geo.toLocal(i,j)
   if(u>=x&&u<=X&&v>=z&&v<=Z)write(i,j)
  }
  // A one-column pipe or support may fall between all voxel centres.
  // Keep its base and upper section together on the same exterior face.
  if(before===output.length&&x===X&&z===Z){
   const [a,b]=corners[0]
   let best=Infinity,anchor:[number,number]|undefined
   for(let i=left-1;i<=right+1;i++)for(let j=back-1;j<=front+1;j++){
    const [u,v]=geo.toLocal(i,j),dist=(i-a)**2+(j-b)**2
    if(dist>=best)continue
    if(x>=root.width?u!==x||v<0||v>root.depth:v!==z||u<0||u>=root.width)continue
    if(doors.some(p=>root.x+i===p.x+p.dx&&root.z+j===p.z+p.dz))continue
    best=dist;anchor=[i,j]
   }
   if(anchor)write(...anchor)
  }
 }
 return output
}
export function derivedPrefabs(root:Root,budget:Budget):Child[]{
 const a=root.assembly
 if(!a)return []
 checkRecipe(a)
 const keys=a.recipe==='shop-house'?shopSlots:slots
 if(!exact(a.slots,keys))throw Error('联动建筑或槽位无效 '+root.id+' / '+keys.join(', '))
 const ids=keys.map(slot=>a.slots[slot])
 if(ids.some(id=>typeof id!=='string'||!id.trim())||new Set([root.id,...ids]).size!==1+keys.length)
  throw Error('联动槽位为空、重复或自引用 '+root.id+' / '+keys.join(', '))
 const parts=recipeParts(root,a.recipe),turn=quarter(root.rotation)
 return keys.map(slot=>{
  const id=a.slots[slot],piece=parts[slot]
  if(!id||!piece?.boxes.length)throw Error('联动构件缺失 '+root.id+' / '+slot)
  const {name,boxes}=piece
  const canonical=boxes.map(([x,y,z,X,Y,Z,state]):DetailBox=>[x,y,z,X,Y,Z,canonicalState(state)])
  if(root.rotation%90){
   const part=compileBoxes(id,root,name,rotatedAttachment(root,canonical),budget)
   return {...part,binding:{parentId:root.id,slot},locked:root.locked,hidden:root.hidden}
  }
  const part=compileBoxes(id,{x:0,y:0,z:0},name,canonical,budget)
  // Rotate the anchor in the parent's frame. Keep the local palette and
  // content unrotated for generatePrefab, even outside the parent outline.
  const corners=[]
  for(const u of [part.x,part.x+part.template.width-1])
   for(const v of [part.z,part.z+part.template.depth-1])
    corners.push(transformXZ(u,v,root.width,root.depth,turn,false))
  return {...part,x:root.x+Math.min(...corners.map(q=>q[0])),z:root.z+Math.min(...corners.map(q=>q[1])),
   y:root.y+part.y,rotation:root.rotation,binding:{parentId:root.id,slot},locked:root.locked,hidden:root.hidden}
 })
}

function sameTemplate(a:Template,b:Template){
 return a.width===b.width&&a.height===b.height&&a.depth===b.depth&&
  a.palette.length===b.palette.length&&a.palette.every((v,i)=>v===b.palette[i])&&
  a.blocks.length===b.blocks.length&&a.blocks.every((v,i)=>v===b.blocks[i])
}
export function projectFormat(objects:Item[],patches:Project['patches']=[]):Project['format']{
 if(objects.some(o=>o.kind==='road'&&o.network))return 'mc-map-studio-4'
 if(objects.some(o=>o.kind==='terrain'&&o.nature)||patches.some(h=>h.biomes))return 'mc-map-studio-3'
 return objects.some(o=>'assembly' in o||'binding' in o)?'mc-map-studio-2':'mc-map-studio-1'
}
// Strict recipe and saved city-plan readers can change without a format bump.
// Compare against the actual file, even if the draft has been undone or redone.
export function fileFeatures(p?:Project){
 return {
  advancedGreen:!![...p?.streets??[],...p?.landscapes??[]].some(({spec,parameterPack})=>!!parameterPack||
   ['crownRadius','heightRange','avoidWindows','allowCanopyOverWalk','coveragePercent','streetscape','railing','windowSight','promenade'].some(k=>Object.hasOwn(spec,k))),
  pendingClosure:!!p?.estates?.some(r=>r.pendingClosure),
  infill:!!p?.fills?.length,
  specialEntrance:!!p?.objects.some(o=>o.kind==='building'&&o.entranceDesign&&
   (o.entranceDesign.base.kind!=='solid'||o.entranceDesign.porch.approach||o.entranceDesign.porch.rails||o.entranceDesign.porch.canopy)),
  gateUse:!!p?.estates?.some(r=>r.spec.estate.gates.some(g=>g.use)),
  gatePlaques:!!p?.estates?.some(r=>r.spec.estate.wall.plaques),
  advancedEstate:!!p?.estates?.some(({gateBindings,spec:{estate:e}})=>gateBindings||e.plinths||e.wall.style==='openHedge'||
   e.gates.some(g=>g.side!==e.gates[0].side||g.targetRoadIds[0]!==e.gates[0].targetRoadIds[0])),
  customDoors:!!p?.objects.some(o=>o.kind==='building'&&o.entranceDesign?.entries?.some(e=>Object.hasOwn(e,'porch')||Object.hasOwn(e,'required'))),
  sidewalkProfile:!!p?.objects.some(o=>o.kind==='road'&&o.sidewalkProfile),
  sidewalkDetail:!!p?.objects.some(o=>o.kind==='road'&&o.sidewalkDetail),
  street:!!p?.streets?.length,
  landscape:!!p?.landscapes?.length,
  entrance:!!p?.objects.some(o=>o.kind==='building'&&o.entranceDesign)||!!p?.cityPlans?.some(r=>r.spec.entranceDesign),
  estate:!!p?.estates?.length,
  estateStyle:!!p?.estates?.some(({spec:{estate:e}})=>e.era||e.generator||e.wall.style||e.walk||e.facades),
  shop:!!p?.objects.some(o=>o.kind==='building'&&o.assembly?.recipe==='shop-house'),
  frontage:!!p?.cityPlans?.some(record=>record.spec.appearance==='frontage-v1')
 }
}
export function requiresNewFile(before:Project['format']|undefined,after:Project['format'],prior=fileFeatures(),next=fileFeatures()){
 return !!before&&(after>before&&after>='mc-map-studio-3'||!prior.shop&&next.shop||!prior.frontage&&next.frontage||
  !prior.entrance&&next.entrance||!prior.estate&&next.estate||!prior.sidewalkProfile&&next.sidewalkProfile||!prior.sidewalkDetail&&next.sidewalkDetail||
  !prior.infill&&next.infill||!prior.street&&next.street||!prior.landscape&&next.landscape||!prior.estateStyle&&next.estateStyle||
  !prior.specialEntrance&&next.specialEntrance||!prior.pendingClosure&&next.pendingClosure||!prior.gateUse&&next.gateUse||
  !prior.gatePlaques&&next.gatePlaques||!prior.advancedGreen&&next.advancedGreen||!prior.advancedEstate&&next.advancedEstate||!prior.customDoors&&next.customDoors)
}
// Check both directions *after* unpacking and validating the assets. Never
// repair a stale snapshot on load: it could have been deliberately edited.
export function validateAssemblies(objects:Item[],format:Project['format']){
 const needed=projectFormat(objects)
 if(format<'mc-map-studio-4'&&needed==='mc-map-studio-4')throw Error('分级道路须使用 mc-map-studio-4')
 if(format<'mc-map-studio-3'&&needed==='mc-map-studio-3')throw Error('自然图层须使用 mc-map-studio-3')
 if(format==='mc-map-studio-1'){
  if(projectFormat(objects)!==format)throw Error('联动对象必须使用 mc-map-studio-2 工程格式')
  return
 }
 const byId=new Map(objects.map(o=>[o.id,o]))
 if(byId.size!==objects.length)throw Error('对象编号重复')
 if(needed==='mc-map-studio-4'){
  const seen=new Set<string>()
  for(const o of objects)if(o.kind==='road'&&o.network){
   for(const p of [...o.network.ports,...o.network.crossings]){
    if(seen.has(p.id))throw Error('道路接点或过街点编号重复 '+p.id)
    seen.add(p.id)
   }
   for(const t of o.network.turns)if(byId.get(t.to)?.kind!=='road')throw Error('转向目标道路不存在 '+t.to)
  }
 }
 const seenParents=new Set<string>()
 for(const o of objects){
  if('assembly' in o){
   if(o.kind!=='building'||!o.assembly||!exact(o.assembly,['recipe','version','slots'])||o.manual)
    throw Error('联动建筑或槽位无效 '+o.id)
   seenParents.add(o.id)
   for(const expected of derivedPrefabs(o,{cells:0,writes:0,volume:0})){
    const child=byId.get(expected.id),slot=expected.binding!.slot
    if(child?.kind!=='prefab'||child.binding?.parentId!==o.id||child.binding.slot!==slot)
     throw Error('联动构件缺失或归属不符 '+o.id+' / '+slot)
    if(child.manual||child.x!==expected.x||child.y!==expected.y||child.z!==expected.z||
       child.rotation!==expected.rotation||child.mirror!==expected.mirror||child.includeAir!==expected.includeAir||
       !!child.hidden!==!!o.hidden||!!child.locked!==!!o.locked||!sameTemplate(child.template,expected.template))
     throw Error('联动构件快照不符 '+o.id+' / '+slot)
   }
  }
  if('binding' in o){
   if(o.kind!=='prefab'||!o.binding||!exact(o.binding,['parentId','slot'])||!slots.includes(o.binding.slot))
    throw Error('联动构件槽位无效 '+o.id)
   const parent=byId.get(o.binding.parentId)
   if(parent?.kind!=='building'||parent.assembly?.slots?.[o.binding.slot]!==o.id)
    throw Error('联动构件缺少对应主体 '+o.id)
   if(parent.assembly.recipe==='shop-house'&&!seenParents.has(parent.id))
    throw Error('商住楼主体须先于门面绘制 '+parent.id+' / '+o.binding.slot)
  }
 }
}
