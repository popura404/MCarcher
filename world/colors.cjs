'use strict';

// Representative diffuse colors for distant tiles, not texture samples. The
// renderer may replace any entry with a color from its own resource pack.
const exact = Object.assign(Object.create(null), {
  air:0, cave_air:0, void_air:0,
  grass_block:0x79ae50, grass:0x77af48, tall_grass:0x77af48, short_grass:0x77af48,
  fern:0x669848, large_fern:0x59873c, moss_block:0x63843f, moss_carpet:0x668a40,
  podzol:0x785531, mycelium:0x735f6b, dirt_path:0xad884c, farmland:0x8f633e,
  dirt:0x896043, coarse_dirt:0x795438, rooted_dirt:0x93684a, mud:0x534e51,
  clay:0x9da5b3, sand:0xdecf9a, red_sand:0xba5f26, gravel:0x8c8586,
  water:0x3879bb, bubble_column:0x437db8, seagrass:0x377ca6, tall_seagrass:0x377ca6,
  kelp:0x3272a3, kelp_plant:0x3272a3, lily_pad:0x4e8029, lava:0xfb731b,
  snow:0xf4fbff, snow_block:0xf5fbff, powder_snow:0xe7f2fa,
  ice:0x8dc1eb, frosted_ice:0x91c4f3, packed_ice:0x87b3ec, blue_ice:0x71a3e7,
  stone:0x808080, smooth_stone:0x999999, cobblestone:0x787878, bedrock:0x545454,
  granite:0x9c6755, andesite:0x88898a, diorite:0xbababa, calcite:0xe2ded7,
  tuff:0x6c706b, dripstone_block:0x85695b, terracotta:0xa46044, bricks:0x995b4f,
  glass:0xb8dce3, glass_pane:0xb8dce3, tinted_glass:0x665968,
  iron_block:0xd9d9d9, gold_block:0xf6d33b, diamond_block:0x58dcd5,
  emerald_block:0x38d173, redstone_block:0xae1a06, lapis_block:0x1f4ba5,
  coal_block:0x151619, netherite_block:0x433f43, bone_block:0xe8e3cf, sponge:0xc9c747,
  pumpkin:0xc5781b, melon:0x89a831, wheat:0xc2b044, hay_block:0xb89821,
  sugar_cane:0x93bb58, bamboo:0x81ad36, cactus:0x3d8739, vine:0x558140,
  dandelion:0xf4d93e, poppy:0xbd3124, sunflower:0xe5b41b, rose_bush:0x9d332b,
  torch:0xffce58, lantern:0xe79f44, glowstone:0xe9c778, sea_lantern:0xb5e3db,
  obsidian:0x251d36, crying_obsidian:0x35245c, netherrack:0x76383a,
  soul_sand:0x533e35, soul_soil:0x503d32, warped_nylium:0x277575, crimson_nylium:0x92263c,
  end_stone:0xdcddaa, purpur_block:0xaa78ab, nether_portal:0x8036be,
  barrel:0x835731, chest:0xac772a, trapped_chest:0xb97127, crafting_table:0x965c30
});

const dyed = {
  white:0xe6e7e7, orange:0xe37411, magenta:0xb243ab, light_blue:0x339bd2,
  yellow:0xefd12a, lime:0x75b21a, pink:0xe580a7, gray:0x42464b, light_gray:0x92938c,
  cyan:0x128081, purple:0x7b36aa, blue:0x373ba6, brown:0x754a2b,
  green:0x536b1c, red:0xa02e23, black:0x17191c
};
const wood = {
  oak:0xa4824c, spruce:0x755431, birch:0xc9b77d, jungle:0xa17651,
  acacia:0xad6035, dark_oak:0x49321e, mangrove:0x76362e, cherry:0xe3b1a7,
  bamboo:0xc0a150, crimson:0x742947, warped:0x327770
};
const rules = [
  [/leaves|foliage|hedge/,0x488038], [/fern|bush|grass|meadow/,0x70a046],
  [/asphalt|tarmac|blacktop|road_surface/,0x41474c], [/pavement|sidewalk/,0xb0aca1],
  [/mossy/,0x687c57], [/deepslate|slate/,0x49494d], [/blackstone/,0x2a262e],
  [/nether_brick|nether_wart/,0x49242c], [/basalt/,0x515257], [/sandstone/,0xd9c58b],
  [/quartz|marble/,0xe2ded5], [/oxidized|weathered/,0x5b9b87], [/copper/,0xb76c4c],
  [/prismarine/,0x61a393], [/amethyst/,0x9671c1], [/end_stone/,0xdadbaa],
  [/bricks?/,0x925749], [/stone|granite|andesite|cobble|ore|concrete/,0x858789],
  [/plank|wood|timber|log|bookshelf/,0x9a7140], [/steel|metal|iron/,0x9da5ab],
  [/rail/,0x95836f], [/glass|window/,0x90b9c9], [/water/,0x417fb4],
  [/light|lamp|torch|glow/,0xf3c26a], [/sand/,0xdbcb9e], [/brick|tile/,0xa58179]
];

function colorForBlock(state) {
  const id = state.split('[', 1)[0];
  const name = id.slice(id.indexOf(':') + 1);
  const found = exact[name];
  if (found !== undefined && (found || id.startsWith('minecraft:') || id === name)) return found;
  if (name === 'cherry_leaves') return 0xe7a5bd;
  if (name.startsWith('red_sandstone')) return 0xb96525;
  if (name.endsWith('_leaves')) return name.startsWith('spruce') ? 0x427154 : 0x528d40;
  const dye = /^(white|orange|magenta|light_blue|yellow|lime|pink|gray|light_gray|cyan|purple|blue|brown|green|red|black)_/.exec(name);
  if (dye) return dyed[dye[1]];
  const tree = /^(?:stripped_)?(oak|spruce|birch|jungle|acacia|dark_oak|mangrove|cherry|bamboo|crimson|warped)_/.exec(name);
  if (tree) return wood[tree[1]];
  if (name.startsWith('stone_brick')) return 0x79797a;
  for (const [pattern, rgb] of rules) if (pattern.test(name)) return rgb;
  // Unknown modded state: stable, muted colors, independent of orientation.
  let seed = 17;
  for (let i = 0; i < id.length; i++) seed = (Math.imul(seed, 31) + id.charCodeAt(i)) | 0;
  return 0x676767 + (seed & 0x5f5f5f);
}

module.exports = { colorForBlock };
