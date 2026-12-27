// Bundle the trusted presets as text. Discovery never searches the process cwd.
import building from '../skills/building-design/SKILL.md'
import facade from '../skills/facade-design/SKILL.md'
import floor from '../skills/floor-design/SKILL.md'
import interior from '../skills/interior-design/SKILL.md'
import bookshop from '../skills/yuushya-facades/SKILL.md'
import workshop from '../skills/doomsday-interiors/SKILL.md'
import shop from '../skills/corner-shop/SKILL.md'
import harbor from '../skills/harbor-workshop/SKILL.md'
import layout from '../skills/street-layout/SKILL.md'
import roads from '../skills/yuushya-roads/SKILL.md'
import stop from '../skills/bus-stop/SKILL.md'
import terrain from '../skills/terrain-site/SKILL.md'
import projection from '../skills/projection-reuse/SKILL.md'
import depth from '../skills/facade-depth/SKILL.md'
import millennium from '../skills/china-millennium/SKILL.md'
import districts from '../skills/china-districts/SKILL.md'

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
