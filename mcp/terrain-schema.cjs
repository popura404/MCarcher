'use strict'
// Shape shared by both MCP endpoints. The worker and runtime perform the
// discriminated, versioned checks, including registry and geometry limits.
const position={type:'integer',minimum:-29999983,maximum:29999983}
const y={type:'integer',minimum:-2048,maximum:2047}
const object=(properties,required=Object.keys(properties))=>({type:'object',properties,required,additionalProperties:false})
const area=object({minX:position,minY:y,minZ:position,maxX:position,maxY:y,maxZ:position})
const point=object({x:position,z:position})
const id={type:'string',minLength:1,maxLength:128}
const path={type:'string',minLength:1,maxLength:1024}
const parameters={
 area,name:id,replaceId:id,
 spec:{type:'object',required:['kind'],additionalProperties:true,properties:{
  kind:{type:'string',enum:['snapshot','surface','heightmap','strata','brush','river','lake','coast','shore','plants','biome','extension']}},
  description:'snapshot or surface: bounds, optional integer offset, depth, lossless, copyBiomes. heightmap: field with min, max, x, z, width, depth, heights (uint16), invert, sampling; baseY, recipe. strata: recipe, baseY. brush: mode, path [{x,z}], radius, amount. biome: id, mode surface/band/column. Lake or coast: level, boundary and origin. '+
   'River: level and 2–512 points [{x,z}] ordered downstream. Supply one entry in segments per consecutive point pair, each with preset natural, urban, canal, flood or irrigation. Optional segment overrides are width, depth, bankSlope, bed, left and right. Determine left and right facing downstream. Use profile for width integer depths (1–128, left to right). Natural rivers accept nature {meander,erosion,bars} in 0–1. Banks accept width, height, material, slope (rise per block), steps (width heights 0–32 from water outward), cap, wall, base and facilities {path,rail,lampSpacing,treeSpacing} (0 disables spacing). Width 0 preserves the bank. Without steps or slope, height 0 resurfaces existing ground. Positive heights count blocks above water. Use [{state,weight}] for all materials. Omit global bed, shore and recipe when using segments. Without segments, specify width and depth on each point. See docs/MCP.md for details.'}}
const files={heightPath:path,recipePath:path,maskPaths:object({zone:path,wet:path,preserve:path,weight:path},[]),independent:{type:'boolean'}}
const inspect={area,inspect:object({kind:{type:'string',enum:['map','column','extract','section','biomes']},y,
 at:point,start:point,end:point,options:{type:'object',additionalProperties:true}},['kind']),
 offset:{type:'integer',minimum:0,maximum:1000000},limit:{type:'integer',minimum:1,maximum:128}}
module.exports={parameters,files,inspect}
