/** Illustrative editor colours only. Biome identity comes from the
 * registry and the stored quart, never from a colour match. */
export function biomeColor(id:string|undefined,type:'grass'|'foliage'|'water'|'map'='map'){
 if(!id)return 0x777a7c
 if(!id.startsWith('minecraft:')){
  let n=0
  for(const ch of id)n=(Math.imul(31,n)+ch.charCodeAt(0))|0
  return (n&0x7f7f7f)|0x606060
 }
 if(type==='water'){
  if(id.includes('swamp'))return 0x617b64
  if(id.includes('warm_ocean'))return 0x38a7b8
  if(/frozen|cold/.test(id))return 0x405e9e
  return 0x367fc4
 }
 if(type==='map'){
  if(id.includes('river'))return 0x4d9ccc
  if(id.includes('ocean'))return 0x335980
  if(id.includes('beach'))return 0xf0d899
  if(id.includes('desert'))return 0xceaa60
  if(/frozen|snow/.test(id))return 0xc3e2e9
  if(id.includes('meadow'))return 0x9cbd78
 }
 const grass=type!=='foliage'
 if(id.includes('swamp'))return grass?0x72803b:0x6a7039
 if(/savanna|badlands|desert/.test(id))return grass?0xb5b461:0x9e9b4e
 if(/taiga|frozen|snow/.test(id))return grass?0x80ac89:0x60987b
 if(id.includes('jungle'))return grass?0x59c93c:0x30ad2f
 if(id.includes('forest'))return grass?0x6ca653:0x468642
 return grass?0x91bd59:0x77ab2f
}
