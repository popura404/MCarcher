// Hostless bundles use only the trusted documents included at build time.
import architecture from './architecture/pack.json'
import siteDesign from './site-design/pack.json'
import yuushya from './yuushya/pack.json'
import doomsday from './doomsday-decoration/pack.json'
import chinaCity from './china-city/pack.json'
import building from './architecture/building-design.md'
import facade from './architecture/facade-design.md'
import floor from './architecture/floor-design.md'
import interior from './architecture/interior-design.md'
import bookshop from './yuushya/yuushya-facades.md'
import workshop from './doomsday-decoration/doomsday-interiors.md'
import shop from './architecture/corner-shop.md'
import harbor from './architecture/harbor-workshop.md'
import layout from './site-design/street-layout.md'
import roads from './yuushya/yuushya-roads.md'
import stop from './yuushya/bus-stop.md'
import terrain from './site-design/terrain-site.md'
import projection from './site-design/projection-reuse.md'
import depth from './architecture/facade-depth.md'
import millennium from './china-city/china-millennium.md'
import districts from './china-city/china-districts.md'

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

// Resolve files by their document IDs so both indexes use the same sources.
export const builtInPacks=[architecture,siteDesign,yuushya,doomsday,chinaCity].map(manifest=>{
 const files:Record<string,string>={}
 for(const file of manifest.documents){
  const text=skillSources.get(file.slice(0,-3))
  if(text===undefined)throw Error('缺少内置扩展包文档 '+manifest.id+'/'+file)
  files[file]=text
 }
 return {manifest,files}
})
