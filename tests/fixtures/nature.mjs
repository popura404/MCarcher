import {readFile} from 'node:fs/promises'
import {gunzipSync} from 'node:zlib'
import {bundle} from '../bundle.mjs'

const {fresh,valid,parseProject,makeBuilding}=bundle(`
 export {fresh,valid,parseProject} from './src/model'
 export {makeBuilding} from './engine/index.ts'
`)

export const box=(minX,maxX,minZ,maxZ,minY=-64,maxY=319)=>({minX,maxX,minZ,maxZ,minY,maxY})
export const horizontal=(b,x,z)=>x>=b.minX&&x<=b.maxX&&z>=b.minZ&&z<=b.maxZ
export const at=(x,z)=>({x,z})
export const seed=1997

// Use the released v1 file directly, without a copy in a game directory or
// relying on the planning fixture to keep reproducing the same shape.
export async function oldRiver(){
 const path=new URL('../../docs/examples/v0.6-site.mcs',import.meta.url)
 const project=parseProject(gunzipSync(await readFile(path)).toString('utf8'))
 return {project,area:box(-224,223,-144,143)}
}

function legacy(id,b,min,max,yAt){
 const {minX:x,minZ:z}=b,width=b.maxX-x+1,depth=b.maxZ-z+1
 const heights=new Uint16Array(width*depth)
 if(max!==min)for(let j=0;j<depth;j++)for(let i=0;i<width;i++)
  heights[j*width+i]=Math.round((yAt(x+i,z+j)-min)*65535/(max-min))
 return valid({kind:'terrain',id,name:'基准地形',x,y:64,z,width,depth,min,max,heights,
  material:'minecraft:grass_block[snowy=false]',water:false,sea:63,invert:false,
  sourceWidth:width,sourceDepth:depth,sampling:'nearest'})
}

// The apex is on a four-chunk corner. The plateau under the warehouse and
// the protected patch both cross chunk boundaries, just off the diagonal.
export function rollingSite(){
 const area=box(-128,127,-128,127),project=fresh('地貌雕刻 · 起伏坡地')
 const spike=at(-16,-16)
 const keep={...box(-36,-28,24,33),name:'保留坡地',id:'reserve'}
 const building={...makeBuilding('depot',10,64,10,{width:13,depth:13,floors:1}),locked:true}
 const yAt=(x,z)=>x===spike.x&&z===spike.z?80:horizontal(keep,x,z)||x>=8&&x<=24&&z>=8&&z<=24?64:
  64+Math.round(3*Math.sin(x/10)+3*Math.sin(z/9)+2*Math.cos((x-z)/19))
 project.objects.push(legacy('hills',area,56,80,yAt),building)
 project.zones.push(keep)
 return {project,area,yAt,keep,building,spike,seed}
}

// Three long straight sections joined by two bends. Probe each section at
// its middle station, away from endpoint caps and variable-width transitions.
export function meanderSite(){
 const area=box(-112,111,-64,63),project=fresh('河道断面 · 独立洼地')
 const hollow=box(-7,6,-44,-34)
 project.objects.push(legacy('hollow',hollow,60,60))
 const levels=[[-24,12],[8,24],[-8,12]]
 const points=levels.flatMap(([z,width],i)=>[-24,0,24].map(k=>({
  x:(i-1)*72+k,z,width,depth:4
 })))
 return {project,area,hollow,points,stations:[points[1],points[4],points[7]],level:63,seed}
}

// Reference analysis uses only final block writes. It knows nothing about
// control points, the water generator's distance field or its traversal.
export function waterColumns(write){
 const water=new Map()
 write((x,y,z,state)=>{
  const key=x+','+z
  if(!/^minecraft:water(?:\[level=0\])?$/.test(state)){
   if(water.get(key)?.delete(y)&&!water.get(key).size)water.delete(key)
   return
  }
  if(!water.has(key))water.set(key,new Set())
  water.get(key).add(y)
 })
 let sources=0
 for(const ys of water.values())sources+=ys.size
 return {water,sources}
}

export function connectedColumns(water,level){
 const remaining=new Set()
 for(const [key,ys] of water)if(ys.has(level))remaining.add(key)
 const groups=[]
 while(remaining.size){
  const start=remaining.values().next().value
  remaining.delete(start)
  const queue=[start]
  for(let i=0;i<queue.length;i++){
   const [x,z]=queue[i].split(',').map(Number)
   for(const next of [[x-1,z],[x+1,z],[x,z-1],[x,z+1]]){
    const key=next.join(',')
    if(remaining.delete(key))queue.push(key)
   }
  }
  groups.push(queue.length)
 }
 return groups.sort((a,b)=>b-a)
}
