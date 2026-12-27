import {Layer,white,red,grey,iron,railX} from './site'

// 21 × 33 including the supports. The local +Z end faces the entrance.
export function court(l:Layer,modern=false){
 const paint=modern?'cyan_terracotta':'green_terracotta'
 l.ground(-10,-16,10,16,modern?red:'andesite')
 l.ground(-9,-15,9,15,paint)
 l.outline(-9,-15,9,15,0,white)
 l.oval(0,0,3,3,0,white);l.oval(0,0,2,2,0,paint)
 l.ground(-9,0,9,0,white)
 for(const k of [-1,1]){
  l.oval(0,k*9,3,3,0,white)
  l.oval(0,k*9,2,2,0,red)
  l.ground(-3,k*9,3,k*15,white)
  l.ground(-2,k*10,2,k*14,red)
  l.post(0,k*16,1,5,grey)
  l.box(0,5,k*16,0,5,k*14,iron)
  l.box(-2,4,k*14,2,6,k*14,white)
  l.box(-1,4,k*14,1,5,k*14,'light_gray_concrete')
  l.dot(0,4,k*13,'red_concrete')
  l.dot(0,3,k*13,railX)
 }
}

// The two ends are semicircles separated by 44 blocks of straight track.
// Each white line and each lane is a continuous scanline contour.
export function track(s:Layer,field:Layer){
 for(let i=0;i<10;i+=3){
  s.oval(0,0,37-i,33-i,0,white,22)
  s.oval(0,0,36-i,32-i,0,'terracotta',22)
 }
 s.oval(0,0,25,21,0,white,22)
 s.oval(0,0,24,20,0,'moss_block',22)
 s.outline(-21,-35,21,35,0,white)
 s.oval(0,0,7,7,0,white);s.oval(0,0,6,6,0,'moss_block')
 s.ground(-21,0,21,0,white)
 for(const k of [-1,1]){
  s.outline(-12,24*k,12,35*k,0,white)
  s.outline(-6,30*k,6,35*k,0,white)
  s.dot(0,0,27*k,white)
  for(const x of [-4,4]){
   field.post(x,35*k,1,4,white)
   field.box(x,4,35*k,x,4,37*k,iron)
  }
  field.box(-4,4,k*35,4,4,k*35,white)
  field.box(-4,1,k*37,4,3,k*37,railX)
 }
 s.ground(25,17,37,17,white)
 for(let i=0;i<4;i++)s.dot(26+i*3,0,19-i,'yellow_concrete')
}

export function stands(l:Layer){
 for(let i=0;i<6;i++){
  l.box(i,1,-24,i,6-i,24,grey)
  for(const z of [-23,-11,1,13])l.box(i,7-i,z,i,7-i,z+9,i%2?white:'red_terracotta')
 }
 for(let z=-24;z<=24;z+=8){
  l.post(0,z,7,13,iron)
  l.box(0,13,z,7,13,z,iron)
 }
 l.box(-1,14,-25,8,14,25,'cyan_terracotta')
 l.box(8,13,-25,8,13,25,white)
}
