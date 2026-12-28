import type {Point} from './model'
import {districtTemplate} from './districts'
import {getAdapter,roadLesson} from '../world/adapters.cjs'

export const categories={building:'整栋建筑',facade:'外墙与屋顶',floor:'楼层设计',interior:'室内陈设',road:'道路规划',street:'街道设施',terrain:'地形与选址',projection:'投影复用',other:'未分类'}
export const categoryLabel=(c:string)=>Object.hasOwn(categories,c)?categories[c as keyof typeof categories]:c
export type SkillDoc={name:string,title:string,description:string,text:string,body:string,guide:string,example?:string,variants?:Record<string,string>,ids:string[],category:string,mods:string[],scope:'unmarked'|'general'|'modded'}
export const modTitle=(id:string)=>getAdapter(id)?.title??id
export const modLabel=(d:SkillDoc)=>d.scope==='unmarked'?'未标注':d.mods.length?d.mods.map(modTitle).join(' + '):'通用'
// Legacy callers may read the default at startup. UI checks use the live registry.
export const SPOTLIGHT=roadLesson()?.name??''
export const MAX_ACTIVE=4,MAX_CONTEXT=32768
const idFormat=/^[a-z0-9]+(?:-[a-z0-9]+)*$/
const metadataStart=/^metadata:(?:[ \t]+(?:#.*)?)?$/s
const metadataChild=/^(?:[ \t#]|$)/
const labelRow=/^  mapstudio-(category|mods):[ \t]*(.*)$/s
const maxBytes=131072
function checkSize(source:string){
 if(typeof source!=='string'||source.length>maxBytes||new TextEncoder().encode(source).length>maxBytes)
  throw Error('单份 Skill 最多 128 KiB')
}
function normalized(source:string){
 checkSize(source)
 if(/[\ud800-\udfff]/u.test(source))throw Error('Skill 中有不完整的 UTF-16 字符')
 return source.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n')
}
// A '#' inside a quoted scalar is literal. An unquoted comment starts
// after whitespace. Scan once, including escaped and doubled quotes.
function commentAt(value:string){
 let quote=value[0]==='"'||value[0]==="'"?value[0]:''
 for(let i=quote?1:0;i<value.length;i++){
  if(!quote){
   if(value[i]==='#'&&(i===0||/[ \t]/.test(value[i-1])))return i
  }else if(quote==='"'&&value[i]==='\\')i++
  else if(value[i]===quote){
   if(quote==="'"&&value[i+1]==="'")i++
   else quote=''
  }
 }
 return value.length
}
function scalar(value:string){
 value=value.slice(0,commentAt(value)).trimEnd()
 if(value.startsWith('"')&&value.endsWith('"')){
  try{return String(JSON.parse(value))}catch{throw Error('Skill 的双引号文本格式有误')}
 }
 if(value.startsWith("'")&&value.endsWith("'"))return value.slice(1,-1).replaceAll("''","'")
 return value
}
// Offsets are JS string indices. A low surrogate belongs to the preceding
// high surrogate, so a cut here must move one unit to the left.
export function utf16Boundary(text:string,offset:number){
 const c=text.charCodeAt(offset)
 return c>=0xdc00&&c<=0xdfff?offset-1:offset
}
export function skillHeading(line:string,level:1|2){
 const m=/^ {0,3}(#{1,2})[ \t]+(.*)$/s.exec(line)
 if(!m||m[1].length!==level)return ''
 const title=m[2].trim()
 return title.slice(0,utf16Boundary(title,level===1?96:100))
}
// Discard blank lines but preserve indentation on the first visible one.
// Four spaces can make an apparent heading a literal code example.
function markdownText(lines:string[]){
 const first=lines.findIndex(line=>line.trim()!=='')
 return first<0?'':lines.slice(first).join('\n').trimEnd()
}
const tagName=/^[\p{L}\p{N}][\p{L}\p{N} _+.·&()（）-]*$/u
function categoryKey(value:string){
 const key=value.trim()
 if(!key)return 'other'
 if(key.length>32||!tagName.test(key))throw Error('分类限 32 字，请使用文字、数字、空格或短横线')
 return Object.keys(categories).find(k=>categoryLabel(k)===key)??key
}
function modKeys(value:string){
 if(value.length>maxBytes)throw Error('模组名输入过长')
 const label=value.trim()
 if(!label||label==='未标注')return
 if(['通用','vanilla','minecraft'].includes(label))return []
 const keys=Array.from(new Set(label.split(/[,，、]/g).map(k=>k.trim()).filter(Boolean)))
 if(!keys.length||keys.length>16||keys.some(k=>k.length>64||!tagName.test(k)||['vanilla','minecraft','通用','未标注'].includes(k)))
  throw Error('模组名请用逗号分隔，最多 16 个。通用请单独填写。')
 return keys
}
/** Only change author-supplied labels. Never infer them from block IDs or mods. */
export function tagSkill(source:string,category:string,mods:string){
 const key=categoryKey(category),list=modKeys(mods)
 const lines=normalized(source).split('\n')
 const end=lines.findIndex((l,i)=>i>0&&l.trimEnd()==='---')
 if(lines[0].trim()!=='---'||end<2)throw Error('请先补全开头的元数据')
 if(end>1000)throw Error('Skill 元数据过长')
 const header=lines.slice(0,end)
 if(header.filter(l=>/^metadata:/.test(l)).length>1)throw Error('请先合并重复的 metadata')
 let start=header.findIndex(row=>metadataStart.test(row))
 if(start<0){
  if(header.some(l=>/^metadata:/.test(l)))throw Error('请将 metadata 改成多行缩进格式再设置标签')
  start=header.length;header.push('metadata:')
 }
 const rows=['  mapstudio-category: '+JSON.stringify(key)]
 if(list)rows.push('  mapstudio-mods: '+JSON.stringify(list.join(',')||'vanilla'))
 let i=start+1
 while(i<header.length&&metadataChild.test(header[i])){
  const row=header[i++],label=labelRow.exec(row)
  if(!label)rows.push(row)
  else{
   const comment=label[2].slice(commentAt(label[2]))
   if(comment)rows.push('  '+comment)
  }
 }
 header.splice(start+1,i-start-1,...rows)
 if(header.length>1000)throw Error('Skill 元数据过长')
 const output=[...header,...lines.slice(end)].join('\n')
 checkSize(output)
 return output
}
// Only two metadata scalars have a meaning here. No YAML object construction,
// dependencies, hooks, links or Markdown execution.
export function parseSkill(source:string):SkillDoc{
 const text=normalized(source)
 if(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(text))throw Error('Skill 中有不可见控制字符')
 const lines=text.split('\n'),end=lines.findIndex((l,i)=>i>0&&l.trimEnd()==='---')
 if(lines[0].trim()!=='---'||end<2||end>1000)throw Error('开头请用两行 --- 包围 name 和 description')
 let category='other',declared:string[]|undefined
 const values:Record<string,string>={}
 for(let i=1;i<end;i++){
  if(metadataStart.test(lines[i])){
   while(i+1<end&&metadataChild.test(lines[i+1])){
    const row=labelRow.exec(lines[++i])
    if(!row)continue
    const value=scalar(row[2].trim())
    if(row[1]==='category')category=categoryKey(value)
    if(row[1]==='mods')declared=modKeys(value)
   }
   continue
  }
  const m=/^(name|description):[ \t]*(.*)$/s.exec(lines[i])
  if(!m)continue
  const key=m[1]
  if(Object.hasOwn(values,key))throw Error('Skill 中 '+key+' 重复')
  let value=m[2].trim()
  if(key==='description'){
   const folded=/^[>|][+-]?$/.test(value.slice(0,commentAt(value)).trimEnd())
   const rows=folded?[]:[value]
   while(i+1<end&&/^(?:[ \t]|$)/.test(lines[i+1]))rows.push(lines[++i].trim())
   value=rows.filter(s=>s).join(' ')
   if(folded){values[key]=value;continue}
  }
  values[key]=scalar(value).trim()
 }
 const {name,description}=values
 if(/[\ud800-\udfff]/u.test(description))throw Error('Skill 中有不完整的 UTF-16 字符')
 if(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(description))throw Error('Skill 中有不可见控制字符')
 if(!name||name.length>64||!idFormat.test(name))throw Error('name 需为 1–64 位小写字母、数字，单词间可用短横线')
 if(!description||description.length>1024)throw Error('description 应说明适用场景，长度 1–1024 字')
 const bodyLines=lines.slice(end+1),body=markdownText(bodyLines)
 if(!body)throw Error('请在描述后添加 Skill 正文')
 let title=''
 let example:string|undefined,fence='',writing=false,variant=''
 const variants:Record<string,string>={}
 const districts=new Set<string>()
 const code:string[]=[],guideRows:string[]=[]
 for(const line of bodyLines){
  const inExercise=writing
  if(!title&&!fence)title=skillHeading(line,1)
  const m=/^\s*([\x60]{3,}|~{3,})(.*)$/s.exec(line)
  if(!fence&&m){
   fence=m[1]
   const template=/^mapstudio(?:\s+(.+))?$/is.exec(m[2].trim())
   writing=!!template
   if(template){
    variant=template[1]??''
    if(!variant&&example!==undefined)throw Error('一份 Skill 只支持一个 mapstudio 默认模板块')
    if(variant&&(variant==='default'||variant.length>64||!idFormat.test(variant)))
     throw Error('模板变体 variant 需为 1–64 位小写字母、数字，单词间可用短横线，不能命名为 default')
    if(Object.hasOwn(variants,variant))throw Error('模板变体 variant 重复 '+variant)
    code.length=0
   }
  }else if(m&&m[1].startsWith(fence)&&!m[2].trim()){
   if(writing){
    let json=code.join('\n').trim()
    let data
    try{data=JSON.parse(json)}catch{throw Error('mapstudio 模板块需要有效的 JSON')}
    if(data&&Object.hasOwn(data,'district')){
     if(data.anchor!=='center'||Object.keys(data).length!==2)throw Error('街区模板仅接受 anchor 为 center 和 district')
     if(districts.has(data.district))throw Error('同一街区模板不可重复引用')
     districts.add(data.district)
     json=districtTemplate(data.district)
    }
    if(variant)variants[variant]=json
    else example=json
   }
   fence='';writing=false
  }else if(writing)code.push(line)
  if(!writing&&!inExercise)guideRows.push(line)
 }
 if(writing)throw Error('mapstudio 模板块缺少结尾')
 const ids=Array.from(new Set(body.match(/\b[a-z][a-z0-9_.-]{0,63}:[a-z_][a-z0-9_./-]{0,127}/g)||[])).slice(0,80)
 const mods=declared??[]
 const scope:SkillDoc['scope']=!declared?'unmarked':declared.length?'modded':'general'
 const guide=markdownText(guideRows)
 const doc:SkillDoc={name,description,title:title||name,text,body,example,ids,category,mods,scope,guide}
 const names=Object.keys(variants)
 if(names.length){
  if(example===undefined)throw Error('提供模板变体时还需一个不带名称的 mapstudio 默认模板块')
  doc.variants=variants
 }
 const origin={x:0,y:0,z:0}
 if(example!==undefined)exercise(doc,origin)
 for(const id of names)exercise(doc,origin,id)
 return doc
}

export function templateText(doc:SkillDoc,variant?:string):string{
 if(variant!==undefined){
  if(typeof variant!=='string'||!doc.variants||!Object.hasOwn(doc.variants,variant))
   throw Error('未找到模板变体 variant，请从 variants 中选择，或省略以使用默认模板')
  return doc.variants[variant]
 }
 if(doc.example===undefined)throw Error('这份 Skill 没有模板方案')
 return doc.example
}

function offset(n:unknown,base:number){
 if(typeof n!=='number'||!Number.isSafeInteger(n)||Math.abs(n)>29999983)throw Error('模板偏移坐标须为有效整数')
 return base+n
}
// Exercises only insert objects around an explicit local origin. The normal
// planner validates every remaining field, budget, protection and material.
export function exercise(doc:SkillDoc,at:Point,variant?:string){
 if(!at||![at.x,at.y,at.z].every(Number.isSafeInteger))throw Error('模板原点 origin 的 x、y、z 必须为整数')
 const json=templateText(doc,variant)
 let data
 try{data=JSON.parse(json)}catch{throw Error('mapstudio 模板块需要有效的 JSON')}
 if(data?.anchor!=='center'||!Array.isArray(data.operations)||!data.operations.length||data.operations.length>32||
    Object.keys(data).some(k=>k!=='anchor'&&k!=='operations'))throw Error('请设置 anchor 为 center，并提供 1–32 项 operations')
 for(const op of data.operations){
  if(op?.type==='road.add'){
   if(!Array.isArray(op.points)||op.points.length<2||op.points.length>512)throw Error('模板道路需要 2–512 个路点')
   op.points=op.points.map((q:unknown)=>{
    if(!Array.isArray(q)||q.length!==3)throw Error('模板路点格式为 [X,Y,Z]')
    return [offset(q[0],at.x),offset(q[1],at.y),offset(q[2],at.z)]
   })
  }else if(['building.add','structure.add','prefab.add'].includes(op?.type)){
   op.x=offset(op.x,at.x);op.y=offset(op.y,at.y);op.z=offset(op.z,at.z)
  }else throw Error('模板只允许新增道路、建筑、原创结构和投影')
 }
 return JSON.stringify({operations:data.operations})
}
export function referencedSkills(docs:SkillDoc[],enabled:Set<string>,input:string){
 const ids=new Set(enabled)
 for(const match of input.matchAll(/(?:^|[^\w$])\$([a-z0-9]+(?:-[a-z0-9]+)*)\b/g)){
  if(!docs.some(s=>s.name===match[1]))throw Error('技能库中找不到 $'+match[1])
  ids.add(match[1])
 }
 const selected=docs.filter(doc=>ids.has(doc.name))
 if(selected.length>MAX_ACTIVE)throw Error('一次最多引用 '+MAX_ACTIVE+' 份 Skill')
 if(selected.reduce((sum,s)=>sum+s.guide.length+s.description.length,0)>MAX_CONTEXT)throw Error('选中的 Skill 正文超过 32,768 字，请精简正文或减少引用')
 return selected
}
export function skillReferences(docs:SkillDoc[]){
 return docs.map(({name,description,guide})=>({name,description,instructions:guide}))
}
export const blankSkill='---\nname: my-road\ndescription: 适用于双向支路和临街建筑的设计。\n---\n\n# 我的支路规范\n\n## 设计要点\n\n车道宽 7 格，两侧各留 2 格人行道，路口避免摆放护栏。\n'
