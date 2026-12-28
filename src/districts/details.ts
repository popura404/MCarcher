import {Layer,white,tile,grey,iron,light,railX,slab} from './site'

// Low-resolution rooftop lettering, drawn with solid blocks. No fonts, sign
// entities or client language settings are needed when a save is exported.
const glyphs:Record<string,string[]>={
 邮:['001000000','001000111','111110101','101010110','111110101','101010101','101010110','111110100','000000100'],
 电:['000010000','011111110','010010010','011111110','010010010','011111110','010010000','000010001','000011111'],
 子:['011111110','000000100','000001000','000010000','111111111','000010000','000010000','000010000','001110000'],
 百:['111111111','000010000','000100000','011111110','010000010','011111110','010000010','010000010','011111110'],
 货:['001000100','010010011','110011100','010010001','010011111','001111100','001010100','000101000','011000110'],
 厂:['011111111','010000000','010000000','010000000','010000000','010000000','010000000','010000000','100000000'],
 棉:['010000100','010011111','111010001','010011111','011010001','110011111','110000100','010011111','010010101'],
 一:['000000000','000000000','000000000','000000000','111111111','000000000','000000000','000000000','000000000'],
 中:['000010000','000010000','011111110','010010010','010010010','011111110','000010000','000010000','000010000']
}
export function lettering(l:Layer,y:number,words:string,panel:string,ink=white){
 const r=words.length*5
 l.box(-r,y,0,r,y+10,0,panel)
 for(const k of [-1,1])l.box(-r-1,y+5+5*k,0,r+1,y+5+5*k,0,iron)
 for(const [i,c] of [...words].entries()){
  const x=i*10-r+1
  for(const [j,row] of glyphs[c].entries())for(const run of row.matchAll(/1+/g))
   l.box(x+run.index,y+9-j,1,x+run.index+run[0].length-1,y+9-j,1,ink)
 }
}

// A small motor pool. Short bay markings and two-tone saloons share the
// three-block vehicle width used in the side streets.
export function parking(l:Layer,count:number,colors:string[]){
 const w=count*5
 l.ground(0,0,w,8,'andesite')
 for(let x=0;x<=w;x+=5)l.ground(x,0,x,6,white)
 for(const [i,color] of colors.entries()){
  if(!color)continue
  const a=l.at(5*i+2,1)
  for(const z of [1,4])a.box(-1,1,z,1,1,z,'black_concrete')
  a.box(-1,2,0,1,2,5,color)
  a.box(-1,3,1,1,3,3,'gray_stained_glass')
  a.box(-1,4,1,1,4,3,'smooth_stone_slab')
  for(const k of [-1,1]){
   a.dot(k,2,0,'red_concrete');a.dot(k,2,5,light)
  }
 }
}

export function kiosk(l:Layer,color:string){
 l.ground(-3,-2,3,2,grey)
 l.box(-3,1,-2,3,3,-2,tile)
 for(const k of [-1,1])l.box(k*3,1,-1,k*3,3,2,'light_blue_stained_glass')
 l.box(-2,1,2,2,1,2,color)
 l.box(-3,2,2,-2,3,2,railX)
 l.box(-3,4,-2,3,4,3,color)
 l.box(-3,5,-2,3,5,2,slab)
}
