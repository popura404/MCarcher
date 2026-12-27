import {parseSkill,type SkillDoc} from './skills'
import {skillSources} from './skill-sources'

export const presets=Array.from(skillSources.values(),parseSkill)
export const presetNames=new Set(presets.map(d=>d.name))
export const isPreset=(d:SkillDoc)=>presets.includes(d)
// Authored practice scenes are unrelated to user labels or installed mods.
const scenes=new Set(['yuushya-roads','bus-stop','yuushya-facades','doomsday-interiors'])
export const sampleScene=(d:SkillDoc)=>isPreset(d)&&scenes.has(d.name)
export const architectureLesson=(d:SkillDoc)=>isPreset(d)&&['building-design','facade-design','facade-depth','china-millennium','china-districts','floor-design','interior-design','corner-shop','yuushya-facades','doomsday-interiors'].includes(d.name)
