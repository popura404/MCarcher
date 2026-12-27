import {parseSkill,type SkillDoc} from './skills'
import {skillSources} from './skill-sources'

export const presets=Array.from(skillSources.values(),parseSkill)
export const presetNames=new Set(presets.map(d=>d.name))
export const isPreset=(d:SkillDoc)=>presets.includes(d)
// Keep preview paths tied to bundled variants even when someone imports a
// copy of a lesson with the same title or a different set of templates.
const district=presets.find(d=>d.name==='china-districts')!
const cards=new Map(Object.entries({'':district.example!,...district.variants}).map(([variant,text])=>{
 const id=variant||'convention'
 const {operations}=JSON.parse(text)
 const count=(type:string)=>operations.filter((o:{type:string})=>o.type===type).length
 const title:string=operations[0].name.split(' · ')[0]
 const era=['convention','workers','mill','middle'].includes(id)?'90 年代':'千禧年'
 return [variant,{id,title,era,buildings:count('building.add'),roads:count('road.add')}]
}))
export const districtCard=(d:SkillDoc,variant='')=>d===district?cards.get(variant):undefined
// Authored practice scenes are unrelated to user labels or installed mods.
const scenes=new Set(['yuushya-roads','bus-stop','yuushya-facades','doomsday-interiors'])
export const sampleScene=(d:SkillDoc)=>isPreset(d)&&scenes.has(d.name)
export const architectureLesson=(d:SkillDoc)=>isPreset(d)&&['building-design','facade-design','facade-depth','china-millennium','china-districts','floor-design','interior-design','corner-shop','yuushya-facades','doomsday-interiors'].includes(d.name)
