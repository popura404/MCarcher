import {fresh,initialView,type Point} from '../model'
import {proposal} from '../planner'
import {exercise} from '../skills'
import {districtCard,presets} from '../skill-presets'
import {frontage,depth} from './site'
import {shopLine,rearLane} from './shaded'

// Camera pitch, bearing, elevation above the street and a closer landmark.
const views={
 convention:[.53,.30,41,'中心花园',-9,18,-90],
 electronics:[.50,-.26,50,'电子市场',-10,16,-52],
 workers:[.64,.25,14,'新村南巷',-34,12,-58],
 garden:[.68,.28,22,'桂花苑',39,14,-51],
 mill:[.64,-.31,11,'锯齿顶车间',-27,12,-90],
 industrial:[.63,.26,13,'装配楼',-51,15,-78],
 middle:[.73,.26,10,'教学楼外廊',-36,9,-56],
 university:[.57,.33,19,'钟楼图书馆',-10,24,-122],
 shaded:[.68,.28,15,'林荫商住街',-41,2,0]
} as const
type District=keyof typeof views
// Rows run north to south. Every origin lies on the southern avenue.
const west:District[][]=[['mill','convention'],['workers','middle']]
const east:District[][]=[['electronics','industrial'],['university','garden']]
const layouts={
 all:['大陆街区全景',west.map((row,i)=>[...row,...east[i]])],
 nineties:['九十年代街区',west],
 millennium:['千禧年街区',east]
} as const
export type City=keyof typeof layouts|'shaded'
export const keys=[...Object.keys(layouts),...Object.keys(views)]
const doc=presets.find(d=>d.name==='china-districts')!
const variant=(id:District)=>id==='convention'?undefined:id
const label=(id:District)=>districtCard(doc,variant(id))!.title

/** Only opens a new, unlinked local sample. Each site passes through the
 * same planner as the individual district template, including operation budgets. */
export function districtProject(key:City|District,width=920,height=750){
 const city=key==='all'||key==='nineties'||key==='millennium'
 const [name,grid]=city?layouts[key]:[label(key),[[key]]] as const
 const project=fresh(name),sites:{id:District,origin:Point}[]=[]
 const {ground}=project
 for(const [j,row] of grid.entries())for(const [i,id] of row.entries()){
  const x=i*frontage,z=(j+1-grid.length)*depth
  const title=label(id),origin={x,y:ground,z}
  const text=exercise(doc,origin,variant(id))
  const start=project.objects.length
  const {objects}=proposal(text,project)
  for(const [n,obj] of objects.slice(start).entries()){
   // The supplied layouts contain independent objects, without linked IDs.
   if('assembly' in obj||'binding' in obj)throw Error('街区中包含联动构件，无法独立编号')
   obj.id=id+'-'+(n+1)
   if(city&&!obj.name.startsWith(title))obj.name=title+' · '+obj.name
  }
  project.objects=objects
  sites.push({id,origin})
  const [,,,landmark,dx,dy,dz]=views[id]
  project.marks.push({name:title+' · '+landmark,x:x+dx,y:ground+dy,z:z+dz})
 }
 const [pitch,angle,h]=key==='all'?[.67,.105,50]:
  key==='nineties'?[.60,.19,34]:key==='millennium'?[.60,-.20,46]:views[key]
 // Include the rotated street ends and the crown of the tallest tower.
 const zoom=key==='all'?Math.min(width/994,height/486):
  city?Math.min(width/588,height/401):Math.min(width/314,height/240)
 const view={...initialView(),pitch,angle,x:city?(grid[0].length-1)*frontage/2:key==='shaded'?0:-3,
  y:ground+h,z:city?-depth+8:key==='shaded'?0:-89,zoom:key==='shaded'?Math.min(width/201,height/158):zoom}
 if(key==='shaded'){
  project.marks.push({name:'四铺门前',x:21,y:ground+2,z:shopLine-4},{name:'里弄横街',x:-4,y:ground+2,z:0},
   {name:'榕城百货',x:54,y:ground+2,z:0},{name:'后院车棚',x:-40,y:ground+2,z:rearLane},
   {name:'一号楼 · 书店',x:-52,y:ground+2,z:-shopLine-4},
   {name:'一号楼 · 二层客厅',x:-40,y:ground+7,z:-shopLine-5},
   {name:'一号楼 · 二层卧室',x:-49,y:ground+7,z:-shopLine-4})
 }
 return {project,view,sites}
}

/** Open the same entrance as the portable .mcs while keeping the regular
 * district gallery and batch exporter framed around all the buildings. */
export function openDistrict(key:City,width:number,height:number){
 const result=districtProject(key,width,height)
 if(key==='shaded')Object.assign(result.view,{
  mode:'walk',models:true,x:36.2,z:.5,y:result.project.ground+2.62,angle:Math.PI/2,pitch:-Math.PI/18
 })
 return result
}
