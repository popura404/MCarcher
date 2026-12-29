// Describe only the bindings a template explicitly creates. Proximity or a
// matching name on an older prefab is never evidence of an assembly.
export function templateScope(operations:unknown):string{
 // Imported guides may contain valid JSON that fails placement validation.
 // They should still be readable before the author fixes the operations.
 if(!Array.isArray(operations))return ''
 let shop=false,residence=false,body=false,staticPart=false
 for(const op of operations){
  if(!op||typeof op!=='object'||!('type' in op))continue
  if(op.type==='structure.add'||op.type==='prefab.add')staticPart=true
  if(op.type!=='building.add')continue
  const a='assembly' in op?op.assembly:null
  const recipe=a&&typeof a==='object'&&'recipe' in a?a.recipe:undefined
  if(recipe==='shop-house')shop=true
  else if(recipe==='cn-residence'||recipe==='courtyard-residence')residence=true
  else body=true
 }
 const hints:string[]=[]
 if(shop)hints.push('商住楼联动，调整层数时沿街立面同步更新（2–17 层，限直角旋转）')
 if(residence)hints.push('住宅联动，附属构件随主体更新')
 if(body&&staticPart)hints.push('独立建筑仅编辑主体，静态附属构件保持原位')
 else if(staticPart)hints.push('静态投影，不随建筑更新')
 else if(body)hints.push('独立建筑，可编辑主体')
 return hints.join('。')
}
