import {railX,slab,stone,tile,iron,type Layer} from '../districts/site'
import type {Slot} from './slots'

export const roofed=(role:Slot['role'])=>role==='arcade'||role==='shelter'

// Z=1 is the first row of the existing public sidewalk. Foundations
// remain outside it. An overhanging canopy starts at ground + 5.
export function facility(a:Layer,role:Slot['role'],depth:number){
 if(role==='railing'){
  a.ground(-2,0,2,0,'stone_bricks')
  for(const x of [-2,2])a.post(x,0,1,2,'polished_andesite')
  a.box(-1,1,0,1,1,0,railX)
  a.box(-1,2,0,1,2,0,'smooth_stone_slab')
  return '步道护栏'
 }
 if(role==='arcade'){
  a.ground(-3,0,3,0,'cut_sandstone')
  for(const x of [-2,2]){
   a.dot(x,1,0,'polished_andesite')
   a.post(x,0,2,4,'quartz_pillar[axis=y]')
   a.box(x-1,5,0,x+1,5,0,'cut_sandstone')
  }
  a.box(-3,6,0,3,6,depth,'smooth_sandstone')
  a.box(-3,6,depth,3,6,depth,tile)
  a.box(-3,7,depth,3,7,depth,slab)
  a.dot(0,6,1,'sea_lantern')
  return '骑楼步行柱廊'
 }
 a.ground(-3,-2,3,0,stone)
 for(const x of [-3,3]){
  a.post(x,-2,1,5,iron)
  a.post(x,0,1,5,iron)
  a.box(x,5,-2,x,5,depth,'cyan_terracotta')
 }
 a.box(-2,1,-2,2,4,-2,'light_blue_stained_glass')
 a.box(-2,1,-1,2,1,-1,'spruce_slab')
 a.box(-2,5,-2,2,5,depth,'light_blue_stained_glass')
 a.box(-3,5,depth,3,5,depth,'cyan_terracotta')
 a.dot(0,5,0,'sea_lantern')
 return '沿街候车棚'
}
