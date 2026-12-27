import {createFlatWorld} from '../../world/new-world.cjs'
import {crc32} from '../../world/crc.cjs'
import {deflateSync} from 'node:zlib'
import {readFileSync} from 'node:fs'

export const valleyArea={minX:-32,maxX:31,minZ:-24,maxZ:23,minY:52,maxY:79}
export const axisState=axis=>'mapstudio:fixture_beam[axis='+axis+']'
// Exact record from the 1.20.1 Forge GameTest catalog. Offline unit tests
// work on a clean checkout; the release run supplies the actual catalog too.
export const fixtureBeam={
 id:'mapstudio:fixture_beam',defaultState:axisState('y'),blockEntity:false,properties:{axis:['x','y','z']},
 physics:Object.fromEntries(['x','y','z'].map(axis=>[axisState(axis),{
  support:true,replaceable:false,walkThrough:false,gravity:false,fluid:false,attached:false,blockEntity:false,paintable:true}]))
}
export function fixtureCatalog(baseBlocks,baseBiomes){
 if(process.env.MCARCHER_FORGE_CATALOG)
  return JSON.parse(readFileSync(process.env.MCARCHER_FORGE_CATALOG,'utf8'))
 return {format:'mc-map-catalog-1',minecraft:'1.20.1',dataVersion:3465,biomes:baseBiomes,blocks:[...baseBlocks,fixtureBeam]}
}
const distance=(x,z)=>Math.abs(z-Math.round(2*Math.sin(x/9)))
const cliff=(x,z)=>x>=20&&x<=25&&z>=-20&&z<=-16
function bedY(x,z){
 const d=distance(x,z)
 return d<5?59+Math.min(3,d):64+Math.min(6,Math.floor((d-5)/3))
}
export const surfaceY=(x,z)=>cliff(x,z)?73:bedY(x,z)
export function valleyState(x,y,z,mod=false){
 const h=bedY(x,z)
 if(cliff(x,z)&&(y===73||x===25&&y>h&&y<73))return 'minecraft:granite'
 if(x>=-24&&x<=-18&&z>=14&&z<=18&&y>=56&&y<=58)return y===57?'minecraft:cave_air':'minecraft:air'
 if(x===10&&z===15&&y>h&&y<=73)return 'minecraft:oak_log[axis=y]'
 if(Math.max(Math.abs(x-10),Math.abs(z-15))<=2&&y>=72&&y<=74)
  return 'minecraft:oak_leaves[distance=2,persistent=true,waterlogged=false]'
 if(x>=-13&&x<=-8&&z>=13&&z<=16&&y===72)return 'minecraft:bricks'
 if(x>=-25&&x<=-20&&z>=-18&&z<=-16&&y===h+1)return 'minecraft:snow[layers=1]'
 if(y>h)return y<=63?'minecraft:water[level=0]':'minecraft:air'
 if(y===h)return h<63?'minecraft:clay':'minecraft:grass_block[snowy=false]'
 if(y>=h-2)return 'minecraft:dirt'
 if(y>=h-4)return 'minecraft:andesite'
 if(y>=h-8)return mod?axisState(['x','y','z'][(x+32)%3]):'minecraft:granite'
 return 'minecraft:stone'
}
export async function makeValley(parent,folder='valley',mod=false){
 const palette=[],ids=new Map(),changes=[],biomeChanges=[]
 for(let z=-24;z<24;z++)for(let x=-32;x<32;x++)for(let y=52;y<=79;y++){
  const state=valleyState(x,y,z,mod)
  if(!ids.has(state))ids.set(state,palette.push(state)-1)
  changes.push([x,y,z,ids.get(state),-1])
  if(!(x%4||z%4||y%4)&&y===60&&bedY(x,z)<63)biomeChanges.push([x>>2,y>>2,z>>2,0,-1])
 }
 return createFlatWorld({parent,folder,name:'分层河谷',ground:64,spawn:{x:0,z:16},spawnRadius:0,
  modBlocks:mod?[fixtureBeam]:undefined,
  patch:{format:'mc-map-patch-2',dimension:'minecraft:overworld',dataVersion:3465,palette,changes,
   biomePalette:['minecraft:river'],biomeChanges}})
}

export function terrainPNG(width,depth,bits,values){
 const u32=n=>{const a=Buffer.alloc(4);a.writeUInt32BE(n);return a}
 const chunk=(type,buf=Buffer.alloc(0))=>{
  const body=Buffer.concat([Buffer.from(type),buf])
  return Buffer.concat([u32(buf.length),body,u32(crc32(body))])
 }
 const rows=Buffer.alloc(depth*(width*bits/8+1))
 for(let z=0,k=0;z<depth;z++){
  k++
  for(let x=0;x<width;x++){
   const v=values[z*width+x]
   if(bits===16){rows.writeUInt16BE(v,k);k+=2}
   else rows[k++]=v
  }
 }
 return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),
  chunk('IHDR',Buffer.concat([u32(width),u32(depth),Buffer.from([bits,0,0,0,0])])),
  chunk('IDAT',deflateSync(rows)),chunk('IEND')])
}
export function valleyField(){
 const heights=new Uint16Array(64*48)
 const wet=new Uint16Array(64*48)
 for(let z=-24,i=0;z<24;z++)for(let x=-32;x<32;x++,i++){
  heights[i]=surfaceY(x,z)*257
  if(surfaceY(x,z)<63)wet[i]=65535
 }
 return {kind:'heightmap',baseY:52,waterY:63,
  field:{x:-32,z:-24,width:64,depth:48,heights,min:0,max:255,invert:false},
  wet:{width:64,depth:48,heights:wet}}
}
