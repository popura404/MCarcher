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
