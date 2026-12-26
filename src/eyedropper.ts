import {design,span,hit,type Point,type Item,type Zone} from './model'
import {canonicalState} from '../engine/index.ts'

/** Read only the addressed cell. The viewport supplies spatially filtered objects,
 * and the original region is touched only if a design has no value here. */
export async function sampleBlock(q:Point,items:Item[],zones:Zone[],base:()=>Promise<string>){
 let sample:string|undefined
 if(!zones.some(b=>hit(b,q.x,q.z)&&q.y>=b.minY&&q.y<=b.maxY)){
  design(items,(x,y,z,s)=>{if(x===q.x&&y===q.y&&z===q.z)sample=s},span(q,q))
 }
 const state=canonicalState(sample??await base())
 if(/^minecraft:(air|cave_air|void_air)$/.test(state))throw Error('这里是空气，请点击方块表面')
 return state
}
export function groundBlock(ground:number,y:number){
 if(y>ground||y< -64)return 'minecraft:air'
 return y===ground?'minecraft:grass_block[snowy=false]':y===-64?'minecraft:bedrock':y>=ground-3?'minecraft:dirt':'minecraft:stone'
}
