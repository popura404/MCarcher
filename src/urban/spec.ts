import {EDGE} from '../design-limits'
import type {Bounds,Project} from '../model'
import type {Connection,DistrictSpec} from './types'

export const DEFAULT_COUNTS={warehouse:6,residential:4,shop:2}
export const DISTRICT_DEFAULTS={seed:1997,mainWidth:7,branchWidth:5,sidewalk:2,spacing:54,maxSlope:6,setback:2,gap:3,waterBuffer:2}
export const DISTRICT_LIMIT=393216

function fields(raw:unknown,keys:string[],name:string){
 if(!raw||typeof raw!=='object'||Array.isArray(raw))throw Error('请提供'+name)
 const invalid=Object.keys(raw).filter(k=>!keys.includes(k))
 if(invalid.length)throw Error(name+'含未知参数 '+invalid[0].slice(0,64))
 return raw as Record<string,unknown>
}
function integer(n:unknown,min:number,max:number,name:string,fallback?:number){
 if(n===undefined&&fallback!==undefined)return fallback
 if(typeof n!=='number'||!Number.isSafeInteger(n)||n<min||n>max)throw Error(name+'须为 '+min+' 至 '+max+' 的整数')
 return n
}
function array(raw:unknown,max:number,name:string):unknown[]{
 if(raw===undefined)return []
 if(!Array.isArray(raw)||raw.length>max)throw Error(name+'最多 '+max+' 项')
 return raw
}
export function box(raw:unknown,name:string):Bounds{
 const a=fields(raw,['minX','minY','minZ','maxX','maxY','maxZ'],name)
 const minX=integer(a.minX,-EDGE,EDGE,name+'最小 X'),minY=integer(a.minY,-2048,2047,name+'最低 Y'),minZ=integer(a.minZ,-EDGE,EDGE,name+'最小 Z')
 const maxX=integer(a.maxX,minX,EDGE,name+'最大 X'),maxY=integer(a.maxY,minY,2047,name+'最高 Y'),maxZ=integer(a.maxZ,minZ,EDGE,name+'最大 Z')
 return {minX,minY,minZ,maxX,maxY,maxZ}
}
function ids(raw:unknown,name:string){
 const unique=new Set<string>()
 for(const id of array(raw,512,name)){
  if(typeof id!=='string'||!/^[-.\w]{1,128}$/.test(id))throw Error(name+'编号无效')
  unique.add(id)
 }
 return [...unique].sort()
}

/** One wire format for the form, worker and MCP. Return a detached copy. */
export function districtSpec(project:Project,raw:unknown):DistrictSpec{
 const a=fields(raw,['area','connections','counts','noBuild','keepIds','excludedLotIds',...Object.keys(DISTRICT_DEFAULTS)],'街区规划参数')
 const area=box(a.area,'规划选区')
 const w=area.maxX-area.minX+1,d=area.maxZ-area.minZ+1
 if(w>1024||d>1024||w*d>DISTRICT_LIMIT)throw Error('规划选区每边最多 1024 格，水平面积最多 393216 格，请缩小选区')
 const c=fields(a.counts===undefined?DEFAULT_COUNTS:a.counts,Object.keys(DEFAULT_COUNTS),'建筑目标')
 const counts={warehouse:integer(c.warehouse,0,128,'仓库数量',0),residential:integer(c.residential,0,128,'住宅数量',0),shop:integer(c.shop,0,128,'商铺数量',0)}
 if(counts.warehouse+counts.residential+counts.shop>128)throw Error('每次规划最多 128 栋建筑')
 const objects=new Map(project.objects.map(o=>[o.id,o]))
 const connections=array(a.connections,8,'道路接点').map((v,i):Connection=>{
  const name='接点 '+(i+1),p=fields(v,['x','y','z','roadId'],name)
  const point={x:integer(p.x,area.minX,area.maxX,name+' X'),y:integer(p.y,area.minY,area.maxY,name+' Y'),z:integer(p.z,area.minZ,area.maxZ,name+' Z')}
  if(p.roadId===undefined)return point
  const road=typeof p.roadId==='string'?objects.get(p.roadId):undefined
  if(!road||road.kind!=='road'||road.hidden)throw Error(name+'引用的道路不存在或已隐藏')
  return {...point,roadId:road.id}
 })
 if(new Set(connections.map(p=>[p.x,p.y,p.z].join())).size!==connections.length)throw Error('道路接点重复，请选不同位置')
 const keepIds=ids(a.keepIds,'保留对象')
 for(const id of keepIds)if(!objects.has(id))throw Error('找不到保留对象 '+id)
 const n=(key:keyof typeof DISTRICT_DEFAULTS,lo:number,hi:number,label:string)=>integer(a[key],lo,hi,label,DISTRICT_DEFAULTS[key])
 const mainWidth=n('mainWidth',3,21,'主干路宽度'),branchWidth=n('branchWidth',3,21,'支路宽度')
 if(branchWidth>mainWidth)throw Error('支路宽度不能超过主干路')
 const spacing=n('spacing',0,512,'支路间距')
 if(spacing&&spacing<24)throw Error('支路间距至少 24 格。填写 0 可仅生成主干路')
 return {
  area,connections,counts,seed:n('seed',0,2147483647,'随机种子'),mainWidth,branchWidth,spacing,
  sidewalk:n('sidewalk',1,6,'人行道宽度'),maxSlope:n('maxSlope',2,32,'每升降一格的水平距离'),
  setback:n('setback',1,14,'退距'),gap:n('gap',1,32,'楼距'),waterBuffer:n('waterBuffer',0,32,'水岸退避距离'),
  noBuild:array(a.noBuild,64,'禁建范围').map((v,i)=>box(v,'禁建范围 '+(i+1))),keepIds,
  excludedLotIds:ids(a.excludedLotIds,'排除地块')
 }
}
