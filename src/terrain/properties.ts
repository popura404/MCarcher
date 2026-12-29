import {isAir} from '../../engine/states.ts'
import {blockIndex,stateResolver,type BlockInfo,type BlockPhysics} from '../registry'
import type {LayerRole,Recipe} from './recipe-types'

/** Unknown support is different from a known obstruction. In particular, an
 * unverified mod block may be drawn but it never becomes a road foundation. */
export type MaterialProperties=Omit<BlockPhysics,'support'>&{
 state:string,id:string,registered:boolean,support:boolean|undefined,verified:boolean
 ground:boolean,vegetation:boolean,natural:boolean,water:boolean,air:boolean
}
export type MaterialResolver=(state:string)=>MaterialProperties

// A mod may use "is_waterlogged" or "not_waterlogged" for its own logic.
// Keep both the key and the value bounded by canonical property delimiters.
export const waterloggedProperty=/([\[,])waterlogged=true(?=[,\]])/

/** A brick can be a surveyed roof or a deliberately painted riverbed.
 * Role is local to the authored interval. Never infer load bearing from it. */
export function groundMaterial(m:MaterialProperties,role?:LayerRole){
 if(!role)return m.ground
 return role!=='cover'&&role!=='water'&&m.registered&&!m.air&&!m.fluid&&!m.blockEntity
}
const uses=new WeakMap<Recipe,Map<string,LayerRole>>()
export function roleFor(parameters:Record<string,unknown>,rule:string):LayerRole|undefined{
 const kind=parameters.kind
 if(kind==='snapshot'||kind==='surface')return
 if(kind==='plants')return 'cover'
 if(kind==='brush')return rule.endsWith('-fill')?'soil':'surface'
 const recipe=parameters.recipe as Recipe|undefined
 if(recipe&&Array.isArray(recipe.layers)){
  let roles=uses.get(recipe)
  if(!roles){
   roles=new Map<string,LayerRole>()
   if(recipe.fallback)roles.set('fallback','deep')
   for(const layer of recipe.layers){
    roles.set(layer.id,layer.role)
    if(Array.isArray(layer.rules))for(const r of layer.rules)roles.set(r.id,layer.role)
   }
   uses.set(recipe,roles)
  }
  const role=roles.get(rule)
  if(role)return role
 }
 if(kind==='river'||kind==='coast'||kind==='lake'||kind==='shore'){
  if(rule.startsWith('shore-'))return 'bank'
  if(rule==='water-bed')return 'bed'
  if(rule==='water-source')return 'water'
 }
}

// Conservative, named vanilla families for installations without the optional
// Forge state table. A mod with the same path never inherits these semantics.
const terrain=/^(?:grass_block|dirt|rooted_dirt|coarse_dirt|podzol|mycelium|stone|deepslate|tuff|gravel|sand|red_sand|clay|sandstone|red_sandstone|granite|diorite|andesite|mud|calcite|moss_block|snow_block|terracotta|[a-z_]+_terracotta|netherrack|end_stone|bedrock|dripstone_block|blackstone|basalt|smooth_basalt|soul_sand|soul_soil|magma_block|ice|packed_ice|blue_ice|obsidian|[a-z_]+_ore|dirt_path|farmland|[a-z_]+_nylium)$/
const trees=/(?:_leaves|_log|_wood|_sapling|_roots|_hyphae|_wart_block|^crimson_stem|^warped_stem|^shroomlight)$/
const plants=/^(?:grass|short_grass|tall_grass|fern|large_fern|dead_bush|allium|blue_orchid|dandelion|poppy|oxeye_daisy|cornflower|azure_bluet|[a-z]+_tulip|lily_of_the_valley|sunflower|rose_bush|peony|lilac|lily_pad|vine|[a-z_]+_mushroom|pink_petals|moss_carpet|azalea|flowering_azalea|hanging_roots|spore_blossom|bamboo|sugar_cane|cactus|seagrass|tall_seagrass|kelp|kelp_plant|sweet_berry_bush|[a-z_]+_vines(?:_plant)?)$/
const source=/^(?:water|kelp|kelp_plant|seagrass|tall_seagrass|bubble_column)$/
const gravity=/^(?:sand|red_sand|gravel|suspicious_sand|suspicious_gravel|(?:chipped_|damaged_)?anvil|dragon_egg|[a-z_]+_concrete_powder)$/
const attachment=/(?:^|_)(?:button|door|trapdoor|pressure_plate|fence_gate|rail|carpet|torch|candle|candle_cake|sapling|coral|coral_fan|amethyst_bud|tulip|fungus|lantern|ladder|lever|scaffolding|redstone_wire|repeater|snow|pointed_dripstone)$/
const nonCube=/^(?:honey_block|slime_block|mud|soul_sand|farmland|dirt_path|powder_snow|magma_block|cactus|sculk_sensor|pointed_dripstone)$/
const cubes=/^(?:(?:polished_)?(?:andesite|diorite|granite|basalt|deepslate|blackstone)|(?:mossy_)?cobblestone|(?:[a-z_]+_)?sandstone|[a-z_]+_(?:concrete|planks|ore|wool|log|wood|bricks|terracotta|stained_glass|block)|smooth_stone|cobbled_deepslate|bricks|glass|tinted_glass|glowstone|(?:ochre|pearlescent|verdant)_froglight|sea_lantern|prismarine|dark_prismarine|smooth_quartz|bookshelf|barrier|furnace|crafting_table|barrel|quartz_pillar)$/
const hazards=/^(?:structure_void|light|fire|soul_fire|end_portal|nether_portal|tnt|piston_head|moving_piston|frosted_ice)$/
const simplePlant=/^(?:grass|short_grass|tall_grass|fern|large_fern|dead_bush|allium|blue_orchid|dandelion|poppy|oxeye_daisy|cornflower|azure_bluet|[a-z]+_tulip|lily_of_the_valley|pink_petals)$/

/** Resolve legal default attributes before looking up exact-state properties.
 * Project restrictions can take capabilities away, never grant missing ones. */
export function materialResolver(extra?:BlockInfo[],restrictions?:Readonly<Record<string,Partial<Record<'support'|'paintable'|'replaceable'|'walkThrough',false>>>>):MaterialResolver{
 const registry=blockIndex(extra),vanilla=blockIndex(),canonical=stateResolver(extra),base=stateResolver()
 const cache=new Map<string,MaterialProperties>()
 return raw=>{
  const hit=cache.get(raw)
  if(hit)return hit
  let state=canonical(raw)
  const id=state.split('[',1)[0],builtIn=vanilla.get(id)
  // The shipped vanilla registry remains the authority over a modified JSON
  // record. A forged catalog cannot turn a chest into ordinary building stone.
  if(builtIn)state=base(raw)
  const block=registry.get(id)??builtIn,registered=!!block,meta=block?.physics?.[state]
  const name=builtIn?id.slice('minecraft:'.length):''
  const air=isAir(id),water=source.test(name)||waterloggedProperty.test(state)
  const fluid=water||name==='lava'||!!meta?.fluid
  const blockEntity=!!(builtIn?.blockEntity||block?.blockEntity||meta?.blockEntity)
  const vegetation=plants.test(name)||trees.test(name)
  const natural=terrain.test(name)
  const falling=gravity.test(name)||!!meta?.gravity
  const attached=attachment.test(name)&&name!=='sea_lantern'||plants.test(name)||!!meta?.attached
  const solid=natural||cubes.test(name)||name==='deepslate_tiles'||name.endsWith('_slab')&&state.includes('type=double')
  const hazard=hazards.test(name)
  const support=air||fluid||nonCube.test(name)||hazard||name.endsWith('_leaves')?false:
   meta?.support??(solid?true:undefined)
  // Purposefully keep regular mod states with unknown load bearing eligible
  // for painting. Foundations still require explicit support below the surface.
  const ground=natural||!builtIn&&registered&&!fluid&&!attached&&!blockEntity
  const restrict=restrictions?.[state]
  const result:MaterialProperties={
   state,id,registered,verified:!!meta,blockEntity,air,water,fluid,vegetation,natural,ground,
   gravity:falling,attached,
   support:restrict?.support===false?false:support,
   paintable:registered&&!blockEntity&&!hazard&&meta?.paintable!==false&&restrict?.paintable!==false,
   replaceable:registered&&!blockEntity&&restrict?.replaceable!==false&&
    (meta?.replaceable??(air||simplePlant.test(name)||name==='snow'||name==='water')),
   walkThrough:registered&&!blockEntity&&!fluid&&!hazard&&restrict?.walkThrough!==false&&
    (meta?.walkThrough??(air||simplePlant.test(name)))
  }
  cache.set(raw,result)
  return result
 }
}
