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
  description:'snapshot or surface: bounds, optional integer offset, depth, lossless, copyBiomes. heightmap: field with min, max, x, z, width, depth, heights (uint16), invert, sampling; baseY, recipe. strata: recipe, baseY. brush: mode, path [{x,z}], radius, amount. biome: id, mode surface/band/column. Water: level and points or boundary with origin. See docs/MCP.md for details.'}}
const files={heightPath:path,recipePath:path,maskPaths:object({zone:path,wet:path,preserve:path,weight:path},[]),independent:{type:'boolean'}}
const inspect={area,inspect:object({kind:{type:'string',enum:['map','column','extract','section','biomes']},y,
 at:point,start:point,end:point,options:{type:'object',additionalProperties:true}},['kind']),
 offset:{type:'integer',minimum:0,maximum:1000000},limit:{type:'integer',minimum:1,maximum:128}}
module.exports={parameters,files,inspect}
