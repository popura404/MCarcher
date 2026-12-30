import {bounds,shift,uid,valid,type Bounds,type Item,type Project} from './model'
import {newAssembly,derivedPrefabs} from './assembly-data'
import {checkShopShape,shopFloorPlans} from './assembly-recipes/shop-house'
import {cost,checkRange} from './design-limits'
import {MAX_CELLS,type Budget} from './structure'
import {checkEntranceSite,surveyBase} from './entrance-site'

export function changedItems(before:Item[],after:Item[]){
 const old=new Map(before.map(o=>[o.id,o]))
 return after.filter(o=>old.get(o.id)!==o)
}
export function groupRoot(objects:Item[],o:Item):Item{
 if(o.kind!=='prefab'||!o.binding)return o
 const {parentId,slot}=o.binding
 const parent=objects.find(v=>v.id===parentId)
 if(parent?.kind!=='building'||parent.assembly?.slots[slot]!==o.id)throw Error('联动构件缺少对应主体 '+o.id)
 return parent
}
// Preserve project order, including when the selection started on a child.
export function groupItems(objects:Item[],o:Item):Item[]{
 const root=groupRoot(objects,o)
 if(root.kind!=='building'||!root.assembly)return [root]
 const ids=new Set([root.id,...Object.values(root.assembly.slots)])
 const items=objects.filter(v=>ids.has(v.id))
 if(items.length!==ids.size||items.some(v=>v.id!==root.id&&
    (v.kind!=='prefab'||v.binding?.parentId!==root.id||root.assembly!.slots[v.binding.slot]!==v.id)))
  throw Error('联动构件缺失或归属不符 '+root.id)
 return items
}
export function itemsBounds(items:Item[]):Bounds{
 if(!items.length)throw Error('没有可用对象')
 const box={...bounds(items[0])}
 for(let i=1;i<items.length;i++){
  const b=bounds(items[i])
  box.minX=Math.min(box.minX,b.minX);box.maxX=Math.max(box.maxX,b.maxX)
  box.minY=Math.min(box.minY,b.minY);box.maxY=Math.max(box.maxY,b.maxY)
  box.minZ=Math.min(box.minZ,b.minZ);box.maxZ=Math.max(box.maxZ,b.maxZ)
 }
 return box
}
export const groupBounds=(objects:Item[],o:Item)=>itemsBounds(groupItems(objects,o))

export function assertRoot(o:Item){
 if(o.kind==='prefab'&&o.binding)
  throw Error('请操作联动主体 '+o.binding.parentId+'，或先解除整组关联 (detach_group)')
}
function unlocked(items:Item[]){
 if(items.some(o=>o.locked))throw Error('对象已锁定，请先解锁')
}
const emptyBudget=():Budget=>({cells:0,writes:0,volume:0})

// Used by proposals and direct edits. Return only the affected objects.
// The caller publishes a new scene only after the entire batch succeeds.
export function checkedEdit(p:Project,next:Item,old?:Item,area?:Bounds,budget=emptyBudget(),deferSupport=false){
 const before=old?groupItems(p.objects,old):[]
 if(old)assertRoot(old)
 unlocked(before)
 if(next.kind==='building'&&next.assembly?.recipe==='shop-house'){
  checkShopShape(next)
  if(old?.kind==='building'&&next.floors>old.floors)
   next={...next,floorPlans:shopFloorPlans(next.floorPlans,next.floors,old.floors)}
 }
 if(next.kind==='building')next=surveyBase(p,next)
 valid(next)
 const after=next.kind==='building'&&next.assembly?[next,...derivedPrefabs(next,budget)]:[next]
 for(const o of after){
  const prev=before.find(v=>v.id===o.id)
  if((budget.cells+=Math.max(cost(o),prev?cost(prev):0))>MAX_CELLS)throw Error('预计生成量超过 100 万格，请拆分提案')
  if(o!==next)valid(o)
  if(prev)checkRange(prev,p,area)
  checkRange(o,p,area)
 }
 if(next.kind==='building'&&next.entranceDesign)checkEntranceSite(p,next,deferSupport)
 return after
}
function replace(objects:Item[],changes:Item[]){
 const byId=new Map(changes.map(o=>[o.id,o]))
 return objects.map(o=>byId.get(o.id)??o)
}
function flagsOnly(old:Item,next:Item){
 const {hidden,locked,...original}=old
 const {hidden:h,locked:l,...fields}=next
 return (h!==hidden||l!==locked)&&Object.keys(fields).length===Object.keys(original).length&&
  Object.entries(original).every(([k,v])=>Object.hasOwn(fields,k)&&Reflect.get(fields,k)===v)
}

export function updateGroup(p:Project,next:Item,area?:Bounds):Item[]{
 const old=p.objects.find(o=>o.id===next.id)
 if(!old||old.kind!==next.kind)throw Error('未找到要修改的对象')
 assertRoot(old)
 if(flagsOnly(old,next)){
  const items=groupItems(p.objects,old)
  return replace(p.objects,items.map(o=>({...o,locked:next.locked,hidden:next.hidden})))
 }
 if(old.kind==='building'&&old.assembly&&next.kind==='building')
  return replace(p.objects,checkedEdit(p,{...next,assembly:old.assembly},old,area))
 if(old.kind==='building'&&next.kind==='building'&&(old.entranceDesign||next.entranceDesign))
  return replace(p.objects,checkedEdit(p,next,old,area))
 unlocked([old])
 valid(next)
 return replace(p.objects,[next])
}

// Only the copies are returned. Their parent is first, so desktop selection
// can target the newly created group without relying on array indices.
export function copyGroup(p:Project,o:Item,dx?:number,dy=0,dz?:number,area?:Bounds):Item[]{
 const root=groupRoot(p.objects,o)
 // The old four-block nudge would put a raised copy through the source's
 // plinth. The default follows the facade so the doors stay on one line.
 if(dx===undefined&&dz===undefined&&root.kind==='building'&&root.entranceDesign){
  const box=groupBounds(p.objects,root),alongX=root.rotation%180===0
  dx=alongX?box.maxX-box.minX+5:0
  dz=alongX?0:box.maxZ-box.minZ+5
 }
 const next={...shift(root,dx??4,dy,dz??4),id:uid(),locked:false,hidden:false,name:root.name+' 副本'}
 if(next.kind==='building'&&next.assembly){
  const {recipe,version}=next.assembly
  return checkedEdit(p,{...next,assembly:newAssembly({recipe,version},uid)},undefined,area)
 }
 if(next.kind==='building'&&next.entranceDesign)return checkedEdit(p,next,undefined,area)
 return [valid(next)]
}
export function removeGroup(p:Project,o:Item,area?:Bounds):Item[]{
 assertRoot(o)
 if(o.kind==='road'&&(o.network||p.objects.some(v=>v.kind==='road'&&v.network?.turns.some(t=>t.to===o.id))))
  throw Error('请用多级道路面板或路网试算预览删路，先检查受影响入口及转向')
 const members=groupItems(p.objects,o)
 unlocked(members)
 if(area||members.length>1||o.kind==='building'&&o.entranceDesign)for(const v of members)checkRange(v,p,area)
 const ids=new Set(members.map(v=>v.id))
 return p.objects.filter(v=>!ids.has(v.id))
}
export function detachGroup(p:Project,o:Item):Item[]{
 const members=groupItems(p.objects,o)
 if(members.length===1)throw Error('对象没有联动构件')
 unlocked(members)
 if(members.some(v=>v.kind==='building'&&v.assembly?.recipe==='shop-house'&&v.entranceDesign))
  throw Error('请先关闭商住楼台基和门廊，再解除关联，以免四铺失去入口')
 return replace(p.objects,members.map(v=>{
  if(v.kind==='building'){const {assembly,...item}=v;return item}
  if(v.kind==='prefab'){const {binding,...item}=v;return item}
  throw Error('无效的联动成员')
 }))
}
