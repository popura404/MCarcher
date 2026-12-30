'use strict'
// Both transports use the same bounded parameter schema. There is no way
// to supply candidate items, writes or operations through planning requests.
const obj=(properties,required=[])=>({type:'object',properties,required,additionalProperties:false})
const int=(minimum,maximum)=>({type:'integer',minimum,maximum})
const text=maxLength=>({type:'string',minLength:1,maxLength})
const array=(items,maxItems,minItems=0)=>({type:'array',items,minItems,maxItems})
const one=(...values)=>({type:'string',enum:values})
const x=int(-29999983,29999983),z=x,y=int(-2048,2047)
const box={minX:x,maxX:x,minY:y,maxY:y,minZ:z,maxZ:z}
const area=obj(box,Object.keys(box))
const id=text(128)
const ref=obj({id,revision:int(1,Number.MAX_SAFE_INTEGER)},['id','revision'])
const position=one('any','west','east','north','south','main')
const palettes={warehouse:ref,residential:ref,shop:ref}
const counts=obj({warehouse:int(0,128),residential:int(0,128),shop:int(0,128)})
const seed=int(0,2147483647),gap=int(1,32),excludedLotIds=array(id,512)
const bool={type:'boolean'}
const city={
 water:one('new','existing','none'),river:array(obj({x,z},['x','z']),64),
 minWidth:int(2,96),maxWidth:int(2,96),waterY:y,depth:int(1,32),bank:int(1,16),
 hills:int(0,64),trees:int(0,100),beach:bool,biomes:bool,waterBiome:id,bankBiome:id,hillBiome:id,
 boulevard:one('L2','L3'),street:one('L3','L4','L5'),walk:bool,required:bool,
 source:obj({id,revision:int(1,Number.MAX_SAFE_INTEGER),recipeId:id,recipeRevision:int(1,Number.MAX_SAFE_INTEGER)},['id','revision'])
}
const cityEdit=obj({params:obj(city),lockIds:array(id,4096),unlockIds:array(id,4096),
 grades:array(obj({id,grade:one('L1','L2','L3','L4','L5','L6','L7')},['id','grade']),128)})
const gate=obj({key:id,side:one('south','north','west','east','auto'),use:one('pedestrian','mixed','vehicle'),offset:int(0,1023),width:int(3,15),
 required:bool,targetRoadIds:array(id,1,1)},['targetRoadIds'])
const era=one('factory','nineties','garden','tower','renewal')
const facade=one('classic','frame','ribbon','masonry','loggia'),home=int(1,32)
const wallStyle=one('brick','rail','hedge','openHedge'),surface=one('plain','brick','stone')
const estate=obj({
 era,facades:array(obj({home,facade},['home','facade']),32),
 plinths:array(obj({home,plinthHeight:int(0,4)},['home','plinthHeight']),32,1),
 generator:{...obj({ref:text(131),version:text(64),digest:text(64)},['ref']),
  description:'Use {ref} from studio_status.generators. Preserve both version and digest when replaying a reviewed spec. Explicit parameters override package defaults.'},
 version:int(1,1),key:id,boundary:obj({minX:x,maxX:x,minZ:z,maxZ:z},['minX','maxX','minZ','maxZ']),
 anchor:{...obj({x,z},['x','z']),description:'New site only. Supply either a fixed boundary or an anchor inside area to search courtyard sizes. Review the resolved boundary before approval.'},
 layout:one('rows','staggered'),grouping:one('balanced'),crowding:int(0,100),minGap:gap,
 building:obj({width:int(11,31),depth:int(11,31),floors:int(1,48),plinthHeight:int(0,4)}),
 wall:obj({plaques:bool,height:int(2,12),postEvery:int(3,12),style:wallStyle,thickness:int(1,3)}),
 walk:obj({surface,mainWidth:{...int(3,7),enum:[3,5,7]},branchWidth:int(2,5)}),
 gates:array(gate,4,1),greenReservePercent:int(0,100)
},['gates'])
const canopy={crownRadius:int(1,5),heightRange:array(int(5,14),2,2),avoidWindows:bool,allowCanopyOverWalk:bool,coveragePercent:int(0,100)}
const greenery={...canopy,windowSight:bool,streetscape:one('none','auto','arcade','shelter','railing'),
 seed,spacing:int(7,14),setback:int(5,16),density:int(0,100),minimumTrees:int(0,512),clearWidth:int(1,64),
 palette:one('mixed','camphor','banyan','flame'),yard:bool,furniture:bool,pavingOnly:bool,
 paving:one('smooth_stone','stone_bricks','polished_andesite','bricks','sandstone','deepslate_tiles')}
const landscape={seed,spacing:int(7,14),setback:int(1,16),density:int(0,100),minimumTrees:int(0,512),clearWidth:int(2,4),
 ...canopy,windowSight:bool,promenade:bool,railing:bool,palette:greenery.palette,furniture:bool}
const parameters={
 tree:{...obj({id,palette:one('camphor','banyan','flame')},['id','palette']),
  description:'Change the species of one saved tree. Supply the original area and street or landscape settings. Keep all other objects, tree shape and position. Start a fresh plan to change the target.'},
 parameterPack:{...obj({ref:text(131),version:text(64),digest:text(64)},['ref']),
  description:'Use a planting generator for street or landscape, streetFurniture for street, districtStyle for new fill. Explicit fields override defaults.'},
 fill:{...obj({roadId:id,additionalRoadIds:array(id,7,1),era,maxEstates:int(0,4),homesPerEstate:int(2,12),maxFrontages:int(0,12),
  maxParks:int(0,4),maxParking:int(0,4),maxActivity:int(0,4),planting:bool,from:id,mode:one('replay','vacant')}),
  description:'Fill vacant land along up to eight ordinary roads. Use roadId and era for new plans. For saved fills, use the original area with just fill.from and fill.mode from studio_status. replay is read-only, vacant keeps existing objects and proposes additions.'},
 landscape:{...obj({kind:one('median','park','waterfront'),key:id,targetId:id,...landscape},['kind','key','targetId']),
  description:'Use a unique key. Target a graded road with central green, a public sidewalk road for a park, or a water layer. Reuse the original key and a contained area to replant. Median requires setback >=5 and no furniture. clearWidth applies to park paths and bank buffers.'},
 street:{...obj({roadId:id,...greenery},['roadId']),description:'Street planting on a flat ordinary road. Set area for whole-object replacement. Lock or edit a tree to retain it. Use pavingOnly with paving to preserve all trees.'},
 estate:{...estate,description:'Flat unlinked residential court. counts.residential defaults to 6 (1–32). Include connector in area. Target an existing visible ordinary road with a sidewalk. Offset from minimum X or Z. Omit offset to search near the center, use side=auto to search all sides on creation. A vehicle-only gate never serves a pedestrian route. Optional wall.plaques marks solid posts in gate order. Use studio_status.estates to revisit.'},
 entranceDesign:{...obj({plinthHeight:int(0,4),porch:obj({width:int(3,9),depth:int(1,4),stairWidth:int(1,7),
  stairMaterial:id,thresholdMaterial:id})},['plinthHeight']),
  description:'Flat residential frontage only. Odd porch and stair widths. Leave setback unset for automatic clearance.'},
 city:obj(city,['water']),revisit:id,
 appearance:{...one('frontage-v1'),description:'Vary exterior palettes of new homes and shops by seed and street frontage. Explicit styles take priority. Omit for the original appearance and for shaded streets.'},
 shaded:{...bool,description:'Plan a 林荫商住街 on one level east–west or north–south street. Use counts.residential for buildings with four shops each. Omit city and revisit. Use at most two connections, no standalone shops or warehouses, spacing 0, sidewalk 2–6 and setback 5–12. For adjustments, submit a full new spec with excludedLotIds.'},
 area,connections:array(obj({x,y,z,roadId:id},['x','y','z']),8),counts,
 seed,mainWidth:int(3,21),branchWidth:int(3,21),sidewalk:int(1,6),
 spacing:{...int(0,512),description:'Branch spacing in blocks, at least 24, or 0 to disable branches.'},
 maxSlope:{...int(2,32),description:'Minimum horizontal blocks per one-block rise or fall.'},
 setback:int(1,14),gap,waterBuffer:int(0,32),noBuild:array(area,64),
 keepIds:array(id,512),excludedLotIds,
 zoning:obj({warehouse:position,residential:position,shop:position}),
 styles:obj({...palettes,road:ref})
}
const intent={prompt:text(4096),base:obj(parameters),reply:text(16384)}
const edit=obj({
 estate:{...obj({gateKey:id,gateOffset:int(0,1023),era,eraMode:one('keep','keepWall','reset'),home,facade,plinthHeight:int(0,4),count:int(1,32),crowding:int(0,100),
  wall:obj({style:wallStyle,plaques:bool}),walk:obj({surface},['surface'])}),
  description:'Choose one edit: gateOffset with optional gateKey, era, count and/or crowding, wall.style, wall.plaques and/or walk.surface, or home (1-based) with facade or plinthHeight. Review removals and locked objects before approval.'},
 street:obj(greenery),
 landscape:obj(landscape),
 city:cityEdit,
 area,uses:array(one('warehouse','residential','shop'),3,1),
 lockLotIds:array(id,512),lockAreas:array(area,64),removeRoadIds:array(id,512),
 rebuildAffected:{type:'boolean'},counts,gap,seed,excludedLotIds,styles:obj(palettes)
})
module.exports={parameters,intent,edit,spec:obj(parameters,['area'])}
