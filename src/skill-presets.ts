import {parseSkill,type SkillDoc} from './skills'
import {skillSources} from './skill-sources'
import {lessonPack,lessonScene,roadLesson} from '../world/adapters.cjs'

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
// Local lessons require both the configured name and the author's mod
// declaration. Copies cannot impersonate a bundled preset.
function adapted(d:SkillDoc){
 const owner=lessonPack(d.name)
 return !!owner&&d.mods.includes(owner.namespace)&&(!presetNames.has(d.name)||isPreset(d))
}
export const sampleScene=(d:SkillDoc)=>adapted(d)&&!!lessonScene(d.name)
export const roadExercise=(d:SkillDoc)=>adapted(d)&&!!roadLesson(d.name)
const buildingLessons=new Set(['building-design','facade-design','facade-depth','china-millennium','china-districts','floor-design','interior-design','corner-shop'])
export const architectureLesson=(d:SkillDoc)=>(isPreset(d)&&buildingLessons.has(d.name))||
 (adapted(d)&&!!lessonScene(d.name)?.architecture)
