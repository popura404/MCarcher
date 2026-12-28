import type {Project} from '../model'

/** Deleting an object does not transfer its identity to another district.
 * Even if a naming collision disappeared since the last save, preserve the
 * chosen suffix when reopening that district. */
export function cityIdentifiers(p:Project,revisit?:string){
 const taken=new Set(p.objects.map(o=>o.id)),prior=new Set<string>()
 for(const plan of p.cityPlans??[]){
  const into=revisit&&plan.links[0].id===revisit?prior:taken
  for(const l of plan.links)into.add(l.id)
 }
 function available(base:string,start=1,assembly=false){
  const free=(s:string)=>!taken.has(s)&&(!assembly||!taken.has(s+'-front')&&!taken.has(s+'-east'))
  if(prior.size){
   if(prior.has(base)&&free(base))return base
   const prefix=base+'-'
   for(const id of prior)if(id.startsWith(prefix)&&/^\d+$/.test(id.slice(prefix.length))&&free(id))return id
  }
  let id=base
  for(let i=start;!free(id);i++)id=base+'-'+i
  return id
 }
 return {taken,available}
}
