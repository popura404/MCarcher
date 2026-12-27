import type {InspectionResult} from './inspect'
export function describeTerrain(r:InspectionResult,a:{offset?:number,limit?:number}){
 if(r.map){
  const {width,depth,area,heights,tops,levels,water,states,palette,flags,biomes,biomePalette}=r.map
  const from=a.offset??0,to=Math.min(width*depth,from+(a.limit??64)),columns=[]
  for(let i=from;i<to;i++)columns.push({x:area.minX+i%width,z:area.minZ+Math.floor(i/width),
   ground:heights[i]===-8192?null:heights[i],top:tops[i]===-8192?null:tops[i],
   water:levels[i]===-8192?null:levels[i],depth:water[i],state:palette[states[i]]||null,
   biome:biomePalette[biomes[i]]||null,unknown:!!(flags[i]&1),blocked:!!(flags[i]&2),
   vegetation:!!(flags[i]&4),artificial:!!(flags[i]&8)})
  return {area,width,depth,columns,total:width*depth,...(to<width*depth?{next:to}:{})}
 }
 if(r.section){
  const flat=r.section.flatMap(({x,z,runs})=>runs.map(t=>({x,z,...t})))
  const start=a.offset??0,end=start+(a.limit??128)
  return {columns:r.section.length,runs:flat.slice(start,end),total:flat.length,...(end<flat.length?{next:end}:{})}
 }
 return r
}
