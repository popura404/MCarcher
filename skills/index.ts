// Bundle the trusted presets as text. Discovery never searches the process cwd.
import building from './building-design/SKILL.md'
import facade from './facade-design/SKILL.md'
import floor from './floor-design/SKILL.md'
import interior from './interior-design/SKILL.md'
import bookshop from './yuushya-facades/SKILL.md'
import workshop from './doomsday-interiors/SKILL.md'
import shop from './corner-shop/SKILL.md'
import harbor from './harbor-workshop/SKILL.md'
import layout from './street-layout/SKILL.md'
import roads from './yuushya-roads/SKILL.md'
import stop from './bus-stop/SKILL.md'
import terrain from './terrain-site/SKILL.md'
import projection from './projection-reuse/SKILL.md'
import depth from './facade-depth/SKILL.md'
import millennium from './china-millennium/SKILL.md'
import districts from './china-districts/SKILL.md'

// Preserve the standalone server's default selection. The desktop shelf
// also shows the opt-in presets, with sharing controlled per user.
export const defaultSkillSources:ReadonlyMap<string,string>=new Map([
 ['building-design',building],['facade-design',facade],['floor-design',floor],['interior-design',interior],
 ['yuushya-facades',bookshop],['doomsday-interiors',workshop],['corner-shop',shop],['harbor-workshop',harbor],
 ['street-layout',layout],['yuushya-roads',roads],['bus-stop',stop],['terrain-site',terrain],['projection-reuse',projection]
])
export const skillSources:ReadonlyMap<string,string>=new Map([
 ...defaultSkillSources,['facade-depth',depth],['china-millennium',millennium],['china-districts',districts]
])
