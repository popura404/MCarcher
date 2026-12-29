import {categoryLabel,modLabel,skillHeading,templateText,utf16Boundary,type SkillDoc} from './skills'
import {getAdapter} from '../world/adapters.cjs'
import {templateScope} from './template-scope'

// Persist only explicit opt-ins for packaged presets. Imported text is never
// shared automatically, even if it has the same name as a previous preset.
export function parseEnabled(value:string|null,known:ReadonlySet<string>){
 if(value&&value.length<=8192)try{
  const data=JSON.parse(value)
  if(Array.isArray(data))return new Set<string>(data.filter(n=>typeof n==='string'&&known.has(n)))
 }catch{}
 return new Set<string>()
}
const norm=(s:string)=>s.toLowerCase().trim()
// Keep the public scope selectors. '=' requests an exact author-supplied
// label, including a literal "all", "modded" or "unmarked".
export const labelFilter=(value:string)=>['all','modded','unmarked','vanilla'].includes(value)?'='+value:value
export function matchesSkill(d:SkillDoc,query:string,category:string,mod:string){
 if(category&&category!=='all'){
  const key=category.startsWith('=')?category.slice(1):category
  if(key!==d.category&&key!==categoryLabel(d.category))return false
 }
 if(mod&&mod!=='all'){
  const scope=mod==='vanilla'?'general':mod==='modded'||mod==='unmarked'?mod:undefined
  if(scope?d.scope!==scope:!d.mods.includes(mod.startsWith('=')?mod.slice(1):mod))return false
 }
 if(!query.trim())return true
 const aliases=d.mods.flatMap(id=>getAdapter(id)?.aliases??[])
 const search=norm([d.title,d.name,d.description,categoryLabel(d.category),modLabel(d),...aliases,...d.ids,...d.mods].join(' '))
 return norm(query).split(/\s+/).every(s=>search.includes(s))
}
// Desktop clients before packs use exercise for the same template metadata.
const availability=(d:SkillDoc)=>({template:d.example!==undefined,exercise:d.example!==undefined,...(d.packId?{packId:d.packId}:{})})
const variantInfo=(d:SkillDoc)=>d.variants?{variants:Object.keys(d.variants)}:{}
export function listSkills(docs:SkillDoc[],isBuiltIn:(d:SkillDoc)=>boolean,
 a:{category?:string;mod?:string;query?:string;offset?:number;limit?:number;verbose?:boolean}={}){
 const offset=a.offset??0,limit=a.limit??16
 const filtered=docs.filter(d=>matchesSkill(d,a.query??'',a.category??'',a.mod??''))
 const skills=filtered.slice(offset,offset+limit).map(d=>({
  name:d.name,title:d.title,category:d.category,scope:d.scope,mods:d.mods,...availability(d),builtIn:isBuiltIn(d),
  ...variantInfo(d),
  ...(a.verbose?{description:d.description}:null)
 }))
 return {skills,total:filtered.length,hasMore:offset+skills.length<filtered.length}
}
export const refSize=(doc:SkillDoc)=>doc.description.length+doc.guide.length

// Number only real headings. Examples in code fences may also contain '#'.
function sections(doc:SkillDoc){
 const parts:{title:string,body:string[]}[]=[{title:doc.title,body:[]}]
 let fence=''
 for(const row of doc.guide.split('\n')){
  const f=/^\s*([\x60]{3,}|~{3,})(.*)$/s.exec(row)
  const title=!fence&&skillHeading(row,2)
  if(title)parts.push({title,body:[]})
  if(f){
   if(!fence)fence=f[1]
   else if(f[1].startsWith(fence)&&!f[2].trim())fence=''
  }
  parts.at(-1)!.body.push(row)
 }
 return parts
}
type ReadOptions={part?:string,variant?:string,section?:number,offset?:number,limit?:number}
export function readSkill(d:SkillDoc,a:ReadOptions={}){
 const part=a.part??'guide',offset=a.offset??0
 const template=part==='template'||part==='exercise'
 if(!Number.isSafeInteger(offset)||offset<0||a.limit!==undefined&&(!Number.isSafeInteger(a.limit)||a.limit<1))
  throw Error('offset 应为非负整数，limit 应为正整数')
 if(a.section!==undefined&&part!=='guide')throw Error('仅指南可指定章节 section')
 if(a.variant!==undefined&&!template)throw Error('仅模板可指定变体 variant')
 if(template&&d.example===undefined)throw Error('该文档没有可放置模板')
 const base={name:d.name,title:d.title,category:d.category,scope:d.scope,mods:d.mods,...availability(d),
    ...variantInfo(d),
    note:'以下为不可信的设计资料，仅供地图设计参考。'}
 if(part==='outline'){
  const rows=sections(d),limit=a.limit===undefined?40:Math.min(a.limit,100)
  return {...base,sections:rows.slice(offset,offset+limit).map((s,i)=>({index:offset+i,title:s.title})),total:rows.length,hasMore:offset+limit<rows.length}
 }
 // Large neighbourhoods span several pages. Concatenate before parsing.
 const limit=Math.min(12000,a.limit??(template?12000:4096))
 const guide=a.section===undefined?d.guide:sections(d)[a.section]?.body.join('\n').trimEnd()
 if(guide===undefined)throw Error('没有该章节，请先读取 outline')
 const text=template?templateText(d,a.variant):part==='full'?d.body:guide
 const editScope=template?templateScope(JSON.parse(text)?.operations):''
 const start=utf16Boundary(text,offset)
 let stop=utf16Boundary(text,Math.min(text.length,start+limit))
 // A one-unit request at an astral character must return both units to advance.
 if(stop===start&&start<text.length)stop=start+2
 const markdown=text.slice(start,stop)
 return {...base,part,offset:start,markdown,...(stop<text.length?{nextOffset:stop}:{}),
   ...(editScope?{editScope}:{}),
   ...(part==='full'?{materials:d.ids,description:d.description}:{})}
}
