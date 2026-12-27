import {bundle} from '../bundle.mjs'

const {fresh,makeBuilding,makeRoad,SceneIndex,indexHistory,restorePreview}=bundle(`
 export {fresh} from './src/model'
 export {makeBuilding,makeRoad} from './engine/index.ts'
 export {SceneIndex} from './src/spatial'
 export {indexHistory,restorePreview} from './src/baseline'
`)

// 坐标均含端点。接点 Y 为路面，外部道路故意延伸至选区外。
const point=(x,y,z)=>({x,y,z})
const rectangle=(minX,maxX,minZ,maxZ)=>({minX,maxX,minZ,maxZ,minY:-64,maxY:319})
function site(name,area,counts,eastY=64){
 const project=fresh(name)
 const west=point(area.minX+12,64,0),east=point(area.maxX-12,eastY,0)
 project.objects.push(
  makeRoad('west',[point(west.x-32,64,0),west],{name:'西侧接入路'}),
  makeRoad('east',[east,point(east.x+32,eastY,0)],{name:'东侧接入路'})
 )
 return {project,area,connections:[west,east],counts,seed:1997}
}

function preserveOldBuilding(s,zone,z,options){
 const {x,y}=s.connections[0],oldId='old-building'
 s.project.zones.push(zone)
 s.project.objects.push(
  makeRoad('old-street',[point(x,y,-72),s.connections[0]],{name:'旧街'}),
  {...makeBuilding(oldId,x+11,y,z,{...options,rotation:90}),locked:true}
 )
 return {...s,oldId,protectedZone:zone}
}

export function flatSite(){
 const s=site('大陆街区 · 接路验收',rectangle(-112,111,-96,95),{warehouse:6,residential:4,shop:2})
 const park={...rectangle(-32,-10,-16,15),id:'park',name:'保留公园'}
 return preserveOldBuilding(s,park,-60,{name:'旧住宅',style:'residential',width:21,depth:15,floors:3})
}

// Ceiling of the building quota, with enough space for all 128 entrances.
export function scaleSite(){
 const s=site('东港新城 · 128 栋压力验收',rectangle(-320,319,-256,255),{warehouse:48,residential:64,shop:16})
 s.project.objects=[]
 return s
}

export function riverSite(){
 const s=site('沿河工业区 · 旧厂房',rectangle(-224,223,-144,143),{warehouse:18,residential:10,shop:4})
 // 只改造北侧河床与岸坡。保护带完全留在原草地上，导出时不会截断地形。
 const {minX:x,minZ:z,maxX}=s.area,width=maxX-x+1,depth=48
 const heights=new Uint16Array(width*depth)
 for(let i=0;i<width;i++){
  const center=-121+Math.round(5*Math.sin((x+i)/31)+Math.sin((x+i)/11))
  for(let j=0;j<depth;j++){
   const distance=Math.abs(z+j-center)
   heights[j*width+i]=Math.min(5,Math.max(0,distance-7))*(65535/5)
  }
 }
 s.project.objects.unshift({
  kind:'terrain',id:'river',name:'河床与岸坡',x,y:64,z,width,depth,sourceWidth:width,sourceDepth:depth,
  heights,min:59,max:64,sea:63,water:true,invert:false,sampling:'nearest',material:'minecraft:moss_block'
 })
 const greenbelt={...rectangle(x,maxX,z+depth,-83),id:'greenbelt',name:'河岸绿带'}
 const saved=preserveOldBuilding(s,greenbelt,-69,{
  name:'旧厂房',style:'warehouse',wall:'minecraft:bricks',roof:'minecraft:gray_concrete',
  facade:'masonry',finish:'industrial',width:31,depth:21,floors:2
 })
 return {...saved,greenbelt}
}

// 真实区块读取接口的内存替身，不创建目录或访问游戏存档。概览和明细独立分配。
const groundY=x=>67+Math.sign(x)*Math.round(Math.min(40,Math.max(0,Math.abs(x)-8))*3/40)
function makeChunk(cx,cz,partial,detail){
 const palette=['minecraft:air','minecraft:stone','minecraft:grass_block[snowy=false]','minecraft:water[level=0]','minecraft:bedrock']
 const top=new Uint16Array(256),heights=new Int16Array(256),colors=new Uint32Array(256)
 const sections=detail?Array.from({length:9},(_,i)=>({y:i-4,blocks:new Uint16Array(4096)})):undefined
 for(let i=0;i<256;i++){
  const x=cx*16+(i&15),z=cz*16+(i>>4)
  const pond=x>=24&&x<=40&&z>=-36&&z<=-20
  const y=pond?64:groundY(x)+(x>=38&&z>=30?8:0)
  heights[i]=y;top[i]=pond?3:2;colors[i]=pond?0x3f76e4:0x91bd59
  if(sections)for(let h=-64;h<=y;h++){
   sections[(h>>4)+4].blocks[(h&15)*256+i]=h===-64?4:pond&&h>60?3:h===y?2:1
  }
 }
 return {cx,cz,partial,status:partial?'minecraft:noise':'minecraft:full',dataVersion:3465,timestamp:0,
  palette,top,heights,colors,blockEntities:[],...(sections?{sections}:{})}
}

export function complexSite(){
 const s=site('坡道与高架 · 缺块验收',rectangle(-96,95,-80,79),{warehouse:2,residential:2,shop:1},70)
 const link={path:'memory://mcarcher-planning',dimension:'minecraft:overworld',name:s.project.name,dataVersion:3465}
 s.project.world=link
 s.project.objects.push(
  makeRoad('ramp',[-48,-8,8,48].map(x=>point(x,groundY(x),0)),{name:'地面坡道',width:5}),
  makeRoad('bridge',[point(0,77,-90),point(0,77,90)],{name:'南北高架',width:7,foundation:0})
 )
 const missing=[1,1],partial=[-2,2]
 const world={...link,minY:-64,maxY:319,serial:1}
 async function readChunks(coords,detail){
  return coords.map(([cx,cz])=>cx===missing[0]&&cz===missing[1]?null:
   makeChunk(cx,cz,cx===partial[0]&&cz===partial[1],detail))
 }
 return {...s,world,readChunks,missing,partial,restore:restoreFor(s.project,world.minY)}
}

function restoreFor(project,minY){
 const history=indexHistory(project.patches),hidden=new Set(project.objects.filter(o=>o.hidden).map(o=>o.id))
 return chunk=>restorePreview(chunk,history.get([chunk.cx,chunk.cz].join()),hidden,project.zones,minY)
}

/** 同一个底图也可用于重开后的工程或独立草稿。 */
export function planningContext(site,project=site.project){
 return {project,index:new SceneIndex(project.objects),world:site.world,
  readChunks:site.readChunks??(async()=>{throw Error('平地工程不应访问存档')}),
  restore:restoreFor(project,site.world?.minY??-64)}
}
