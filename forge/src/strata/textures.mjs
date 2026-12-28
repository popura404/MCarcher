// MIT. Original 16×16 indexed artwork, no extracted game textures.
// Short pale calcite seams run across a warm lens in cooler blue shale.
import {crc32,deflateSync} from 'node:zlib'
import {mkdir,writeFile} from 'node:fs/promises'
import assert from 'node:assert/strict'
const palette=['51535b','606471','707685','858996','9b9da3','b8b3a5','8e6e61','a5816d','c39c79','e2c297']
const side=[
 '2223122233221222',
 '1212221112211121',
 '0111000111100110',
 '3443333122233333',
 '3334445554444333',
 '7666667777776677',
 '8888777666677788',
 '7778898887788777',
 '6666666777766666',
 '1122211100011111',
 '2221122221112222',
 '3332221212222333',
 '4443332333333334',
 '5554444455544445',
 '2312222333443332',
 '1221122221122322'
]
const cut=[
 '3333222332223333',
 '3343332322333433',
 '2233443233344322',
 '2233344333443222',
 '1223323534432211',
 '1112333444232111',
 '2212223432322222',
 '2221233332223322',
 '3311323222112333',
 '3332332211122223',
 '2333332121233222',
 '2223321122333322',
 '1222211223333431',
 '2111122223223332',
 '2212223332122222',
 '3322333232212333'
]
const u32=v=>{const b=Buffer.alloc(4);b.writeUInt32BE(v);return b}
function chunk(id,b=Buffer.alloc(0)){
 const data=Buffer.concat([Buffer.from(id),b])
 return Buffer.concat([u32(b.length),data,u32(crc32(data))])
}
function texture(rows){
 assert.equal(rows.length,16)
 const raw=Buffer.concat(rows.map(row=>{
  assert.match(row,/^[0-9]{16}$/)
  return Buffer.from('00'+[...row].map(c=>palette[c]).join(''),'hex')
 }))
 return Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),
  chunk('IHDR',Buffer.concat([u32(16),u32(16),Buffer.from([8,2,0,0,0])])),
  chunk('IDAT',deflateSync(raw)),chunk('IEND')])
}
const folder=new URL('./resources/assets/mcarcher_strata/textures/block/',import.meta.url)
await mkdir(folder,{recursive:true})
for(const [name,pixels] of Object.entries({banded_stone:side,banded_stone_cut:cut}))
 await writeFile(new URL(name+'.png',folder),texture(pixels))
