import type {RiverBank,RiverSegment} from './tool-types'
import type {MaterialMix} from './recipe-types'

type Preset=RiverSegment['preset']
export const riverNames:Record<Preset,string>={
 natural:'自然河',urban:'城市内河',canal:'石砌运河',flood:'混凝土排洪渠',irrigation:'农田水渠'
}

function mix(...blocks:[string,number?][]):MaterialMix{
 return blocks.map(([name,weight=1])=>({state:'minecraft:'+name,weight}))
}
function section(preset:Preset,width:number,depth:number,bankSlope:number,bed:MaterialMix,bank:RiverBank):RiverSegment{
 return {preset,width,depth,bankSlope,bed,left:bank,right:structuredClone(bank)}
}
/** Each call returns a new editable section. Defaults are only used when
 * creating a reach. Reopening an authored reach uses the stored values. */
export function riverPreset(preset:Preset):RiverSegment{
 switch(preset){
  case 'natural':return section(preset,13,4,.7,mix(['clay',5],['gravel',3],['andesite']),{
   width:3,height:0,material:mix(['sand',6],['gravel',2],['clay'])
  })
  case 'urban':return section(preset,10,3,1,mix(['polished_andesite']),{
   width:3,height:1,material:mix(['stone_bricks',7],['cracked_stone_bricks'])
  })
  case 'canal':return section(preset,16,5,1,mix(['stone_bricks']),{
   width:2,height:2,material:mix(['stone_bricks',8],['mossy_stone_bricks'])
  })
  case 'flood':return section(preset,14,4,1,mix(['gray_concrete']),{
   width:2,height:1,material:mix(['light_gray_concrete'])
  })
  case 'irrigation':return section(preset,5,2,1,mix(['clay']),{
   width:1,height:1,material:mix(['cobblestone',5],['mossy_cobblestone'])
  })
 }
}
