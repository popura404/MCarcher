import {GRADES,type RoadGrade,type BandKind,type Shape} from '../../engine/road-types.ts'
import {preset} from '../../engine/graded.ts'
import {bounds,center,limit,touches,uid,type Bounds,type Point,type Project,type Road} from '../model'
import {itemsBounds} from '../assembly'
import {roadSettings,draftRoad} from '../transport/edit'
import type {AutoNetwork,NetworkReview,NetworkSpec,RoadDraft} from '../transport/request'
import type {RouteRequest} from '../transport/types'

export const grades=Object.fromEntries(GRADES.map(g=>[g,g+' · '+preset(g).name]))
export const gradeColors:Record<RoadGrade,string>={
 L1:'#f6ad65',L2:'#ffd882',L3:'#93c1ff',L4:'#73cbde',L5:'#7dceae',L6:'#b4c3d6',L7:'#c5a7f3'
}
export const directions={both:'双向',forward:'正向',reverse:'反向'}
export const bands:Record<BandKind,string>={lane:'车道',median:'中分带',cycle:'非机动车',shoulder:'路肩',sidewalk:'人行道',green:'绿化带',shared:'混行',path:'步道'}
export const shapes:Record<Shape,string>={line:'直线 / 折线',arc:'三点圆弧',smooth:'平滑曲线',rounded:'圆角折线',circle:'整圆',loop:'闭合环路',roundabout:'环岛'}
export const structures={ground:'地面',bridge:'桥梁',viaduct:'高架',tunnel:'隧道',ramp:'匝道'}
export const ends={open:'待接通',reserve:'预留延伸',external:'外部接入',end:'合法尽端',circle:'圆形回车场',tee:'T 形回车场'}
export const services={freight:'货运厂门',home:'住宅入口',village:'乡间支路',park:'公园步道'}
export const modes={draw:'手绘',auto:'自动',inspect:'巡检',batch:'批量',review:'提案'}
export const xyz=(p:Point)=>[p.x,p.y,p.z].join(' / ')
export type Mode=keyof typeof modes
export type Initial={
 request?:NetworkSpec,summary?:string,reviewOnly?:boolean,inspect?:boolean,copy?:boolean,
 limits?:Pick<NetworkSpec,'noBuild'|'keepIds'>,remove?:boolean,road?:Road,controls?:Point[],auto?:AutoNetwork
}
export function fromRoad(r:Road,copy=false):RoadDraft{
 const {network:n}=r,opts=n?roadSettings(r):{}
 // Only expose architectural fields in the manual form. Port coordinates
 // and rule IDs are reprojected by the shared edit when controls move.
 const {ports,style,...base}=opts
 if(copy){
  base.name=r.name+' 副本'
  base.crossings=n?.crossings.map(q=>({...q,id:uid(),x:q.x+4,z:q.z+4}))
  base.turns=[]
 }else if(n){
  delete base.crossings;delete base.turns;delete base.spans
 }
 const stop=n?.ports
 return {id:copy?uid():r.id,grade:n?.grade??'L4',replace:!copy,options:base,
  controls:(n?.controls??r.points).map(p=>copy?{x:p.x+4,y:p.y,z:p.z+4}:{...p}),
  ...(stop?.length===2?{ends:[stop[0].end??'open',stop[1].end??'open'],endLayers:[stop[0].layer,stop[1].layer]}:{})}
}
export function localRoads(p:Project,area:Bounds){
 return p.objects.filter((o):o is Road&{locked?:boolean}=>o.kind==='road'&&!o.hidden&&touches(bounds(o),area))
}
export function editorState(project:Project,selection:Bounds|undefined,origin:Point,init:Initial){
 const {road,request,controls,auto}=init
 const around=road?[road]:[]
 const site=around.length?itemsBounds(around):undefined
 const {x,z}=site?center(site):origin,y=road?.points[0].y??origin.y
 const {minX,minY,minZ,maxX,maxY,maxZ}=request?.area??selection??{
  minX:Math.min(x-108,(site?.minX??x)-16),maxX:Math.max(x+107,(site?.maxX??x)+16),
  minZ:Math.min(z-76,(site?.minZ??z)-16),maxZ:Math.max(z+75,(site?.maxZ??z)+16),
  minY:Math.max(-2048,Math.min(y-24,(site?.minY??y)-4)),maxY:Math.min(2047,Math.max(y+42,(site?.maxY??y)+4))
 }
 const area:Bounds={minX,minY,minZ,maxX,maxY,maxZ}
 const mid=center(area),length=Math.floor((area.maxX-area.minX)*.34)
 const base=limit(y,area.minY,area.maxY)
 const pair=[-length,length].map(d=>({x:mid.x+d,y:base,z:mid.z}))
 const draft:RoadDraft=road?fromRoad(road,init.copy):
  {id:uid(),grade:'L4',controls:structuredClone(controls??pair),options:{},ends:['external','external']}
 const automatic:AutoNetwork=structuredClone(auto??{
  grades:{L2:{},L3:{},L4:{},L5:{},L7:{}},connections:pair,seed:1997,targets:[],keepWater:true})
 automatic.targets??=[]
 const mode:Mode=request?'review':init.remove?'batch':init.inspect?'inspect':auto?'auto':'draw'
 return {project,area,draft,limits:init.limits,auto:automatic,mode:mode as Mode,base,request,focus:road?.id??'',node:0,pick:'',batchGrade:'L4' as RoadGrade,
  chosen:new Set(init.remove&&road?[road.id]:[]),remove:!!init.remove,review:undefined as NetworkReview|undefined,
  route:undefined as RouteRequest|undefined,highlight:-1,layer:'',grade:'',station:0,tool:'',span:0,tab:'summary',profile:false}
}
export type State=ReturnType<typeof editorState>
export function suggest(s:State){
 if(s.mode!=='draw'||!s.draft.controls?.length)return
 try{return draftRoad(s.project,s.draft)}catch{return}
}
export function specFor(s:State):NetworkSpec{
 if(s.request)return structuredClone(s.request)
 const {area,mode,auto,draft,chosen,batchGrade,remove}=s
 const spec:NetworkSpec={area,...s.limits}
 if(mode==='draw')spec.roads=[draft]
 if(mode==='auto')spec.auto=auto
 if(s.route)spec.routes=[s.route]
 if(mode==='batch'){
  if(!chosen.size)throw Error('请勾选需要复核的道路')
  if(remove)spec.remove=[...chosen]
  else spec.roads=[...chosen].map(id=>({id,grade:batchGrade,replace:true}))
 }
 return structuredClone(spec)
}
export function previewRoads(s:State){
 const candidate=s.review?.roads??(s.mode==='draw'?[suggest(s)].filter((r):r is Road=>!!r):[])
 const ids=new Set([...candidate.map(r=>r.id),...s.review?.remove??[]])
 return localRoads(s.project,s.area).filter(r=>!ids.has(r.id)).concat(candidate)
}
