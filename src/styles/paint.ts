import type {Building,Item,Project} from '../model'
import {canonicalState,isAir} from '../../engine/states.ts'
import {blockIndex,stateResolver} from '../registry'
import {buildingKeys,roadKeys} from './data'
import type {StyleMaterialIssue,StylePreset} from './types'

function overlay<T,K extends keyof T>(item:T,patch:Partial<Pick<T,K>>,keys:readonly K[]):T{
 let result=item
 for(const key of keys){
  const value=patch[key]
  if(!Object.hasOwn(patch,key)||value===undefined||value===item[key])continue
  if(result===item)result={...item}
  result[key]=value
 }
 return result
}

const automatic=(finish:Building['finish'])=>!finish||finish==='auto'?'classic':'program'
function inheritsFinish(b:Building){
 for(let i=0;i<b.floors;i++){
  const local=b.floorPlans?.[i]
  if((local?.use??b.use??'auto')==='auto'&&local?.finish===undefined)return true
 }
 return false
}

/** Never spread an untrusted preset onto an item. Existing owner IDs,
 * linkage slots, level overrides and hand-authored boxes remain untouched. */
export function paintStyle(item:Item,preset:StylePreset):Item{
 if(item.kind==='road'){
  if(!preset.road||!preset.appliesTo.includes('road'))return item
  const painted=overlay(item,preset.road,roadKeys)
  const n=item.network
  if(!n||n.style?.id===preset.id&&n.style.revision===preset.revision)return painted
  // Explicit band and chainage overrides belong to the author. A new
  // style changes only the inherited palette, never its section/geometry.
  return {...painted,network:{...n,style:{id:preset.id,revision:preset.revision}}}
 }
 if(item.kind!=='building'||!preset.building||!preset.appliesTo.includes(item.style))return item
 const next=overlay(item,preset.building,[...buildingKeys,'facade','finish'])
 if(next.finish!==item.finish&&(item.autoLayout||inheritsFinish(item))){
  const old=item.autoLayout??automatic(item.finish)
  if(old===automatic(next.finish))delete next.autoLayout
  else next.autoLayout=old
 }
 return next
}

type Material=typeof buildingKeys[number]|typeof roadKeys[number]
const labels:Record<Material,string>={
 wall:'外墙',glass:'玻璃',roof:'屋顶',trim:'饰条',floor:'地板',partition:'隔墙',
 material:'路面',sidewalkMaterial:'人行道',markingMaterial:'标线',lampMaterial:'灯具',poleMaterial:'灯杆',plinthMaterial:'灯座'
}
const walking=new Set<Material>(['floor','material','sidewalkMaterial','markingMaterial'])
const falling=/^(?:sand|red_sand|gravel|(?:chipped_|damaged_)?anvil|dragon_egg|.+_concrete_powder)$/
const dangerous=new Set([
 'structure_void','barrier','light','fire','soul_fire','end_portal','nether_portal','tnt','powder_snow','cobweb',
 'cactus','magma_block','piston_head','moving_piston','pointed_dripstone','wither_rose','frosted_ice'
])
const attachment=/(?:^|_)(?:button|door|trapdoor|pressure_plate|fence_gate|rail|carpet|torch|candle|candle_cake|sapling|coral|coral_fan|amethyst_bud|tulip|fungus)$/
const needsSupport=new Set([
 'snow','redstone_wire','tripwire','tripwire_hook','lever','ladder','scaffolding','repeater','glow_lichen','grass',
 'tall_grass','seagrass','tall_seagrass','bamboo','sugar_cane','fern','large_fern','dead_bush','allium','poppy',
 'dandelion','cornflower','oxeye_daisy','blue_orchid','lily_pad','rose_bush','sunflower','vine','kelp','kelp_plant',
 'wheat','potatoes','carrots','spore_blossom','azalea','flowering_azalea','lily_of_the_valley','red_mushroom','brown_mushroom',
 'lilac','peony','pink_petals','torchflower','pitcher_plant','frogspawn','sea_pickle','nether_wart','beetroots',
 'weeping_vines','twisting_vines','cave_vines','hanging_roots','big_dripleaf','small_dripleaf','chorus_flower','chorus_plant'
])
const thin=/(?:^|_)(?:stairs|pane|fence|wall|cauldron|rod)$|^(?:iron_bars|chain|farmland|dirt_path|mud|soul_sand|honey_block|cake|flower_pot|composter|stonecutter)$/

function unsafe(field:Material,id:string,state:string){
 const name=id.slice(id.indexOf(':')+1)
 const properties=state.slice(id.length+1,-1).split(',')
 if(isAir(id)||/^(?:(?:flowing_)?(?:water|lava)|bubble_column)$/.test(name)||properties.includes('waterlogged=true'))
  return '不能使用空气、液体或含水方块'
 if(falling.test(name))return '方块可能因重力坠落'
 if(dangerous.has(name))return '方块可能伤害玩家、阻塞通道或影响施工'
 if(attachment.test(name)||name.startsWith('potted_')||needsSupport.has(name))
  return '方块需要额外支撑或配套结构'
 if((name==='lantern'||name==='soul_lantern')&&(field!=='lampMaterial'||properties.includes('hanging=true')))
  return '灯笼仅可正放在路灯顶端'
 if(walking.has(field)&&(thin.test(name)||name.endsWith('_slab')&&!properties.includes('type=double')))
  return '通行表面需要完整、稳固的支撑'
}

/** Check all requested fields, including optional lamps and unused trim.
 * JAR names and texture hints never substitute for a registered block. */
export function styleMaterialIssues(p:Project,preset:StylePreset):StyleMaterialIssue[]{
 const issues:StyleMaterialIssue[]=[]
 const extra=p.catalog?.blocks,registry=blockIndex(extra),vanilla=blockIndex(),resolve=stateResolver(extra)
 function inspect(field:Material,state:string){
  function report(code:StyleMaterialIssue['code'],why:string){
   issues.push({field,state,code,message:labels[field]+'材质 '+state+' '+why})
  }
  try{
   if(typeof state!=='string'||!state.trim()||state.length>256||/\[\s*\]$/.test(state.trim()))
    return report('invalid','方块状态格式无效')
   const id=canonicalState(state).split('[')[0],block=registry.get(id)
   if(!block)return report('missing','未在当前方块目录注册，请加载对应的模组目录或更换材质')
   const full=resolve(state)
   if(block.blockEntity||vanilla.get(id)?.blockEntity)return report('unsafe','含有方块实体，不能批量套用')
   const risk=unsafe(field,id,full)
   if(risk)report('unsafe',risk)
  }catch(e){
   report('invalid',e instanceof Error?e.message:'方块状态无效')
  }
 }
 const {building,road}=preset
 if(building)for(const k of buildingKeys)if(building[k]!==undefined)inspect(k,building[k])
 if(road)for(const k of roadKeys)if(road[k]!==undefined)inspect(k,road[k])
 return issues
}
