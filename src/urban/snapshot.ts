import type {Project} from '../model'

/** Synchronous change detector for the immutable editor snapshot and its
 * worker clone. The host also enforces its revision and re-reads Anvil chunks.
 * Process large numeric buffers directly, without copying height maps or
 * millions of template coordinates into the candidate sent back to the UI. */
export function sourceStamp(project:Project,extra?:unknown){
 let a=2166136261,b=5381
 function numbers(list:Uint16Array|Int32Array|number[]){
  a=Math.imul(a^list.length,16777619)
  for(let i=0;i<list.length;i++){
   a=Math.imul(a^list[i],16777619)
   b=Math.imul(b,33)+list[i]|0
  }
 }
 function value(data:unknown){
  const s=JSON.stringify(data,(_,v)=>{
   if(v instanceof Uint16Array||v instanceof Int32Array){numbers(v);return v.length}
   return v
  })
  a=Math.imul(a^s.length,16777619)
  for(let i=0;i<s.length;i++){
   const code=s.charCodeAt(i)
   a=Math.imul(a^code,16777619)
   b=Math.imul(b,33)+code|0
  }
 }
 const {format,world,ground,zones,objects,patches,stylePresets,catalog}=project
 if(project.estates)value(project.estates)
 if(project.streets)value(project.streets)
 if(project.landscapes)value(project.landscapes)
 if(project.fills)value(project.fills)
 value([format,world,ground,zones,stylePresets,project.cityPlans,objects.length,patches.length,catalog?.blocks.length,catalog?.biomes])
 for(const o of objects){
  if(o.kind==='terrain'){
   const {heights,...rest}=o
   value(rest);numbers(heights)
  }else if(o.kind==='prefab'){
   const {template,...rest}=o,{blocks,...details}=template
   value([rest,details]);numbers(blocks)
  }else if(o.kind==='road'){
   const {points,...settings}=o
   value(settings)
   for(const p of points)numbers([p.x,p.y,p.z])
  }else value(o)
 }
 for(const {palette,ids,status,changes,biomes} of patches){
  value([palette,ids,status,changes.length,biomes?.palette])
  for(const row of changes)numbers(row)
  for(const row of biomes?.changes??[])numbers(row)
 }
 for(const block of catalog?.blocks??[])value(block)
 if(extra!==undefined)value(extra)
 return (a>>>0).toString(16)+'-'+(b>>>0).toString(16)
}
