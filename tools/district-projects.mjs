import assert from 'node:assert/strict'
import {mkdirSync,writeFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import path from 'node:path'
import {gzipSync,gunzipSync} from 'node:zlib'
import {bundle} from '../tests/bundle.mjs'

const {fresh,parseProject,serialize,initialView,proposal,exercise,presets,districtCard,frontage,depth}=bundle(`
 export {fresh,parseProject,serialize,initialView} from './src/model'
 export {proposal} from './src/planner'
 export {exercise} from './src/skills'
 export {presets,districtCard} from './src/skill-presets'
 export {frontage,depth} from './src/districts/site'
`)
const doc=presets.find(d=>d.name==='china-districts')
// Rows run north to south. Every origin lies on the southern avenue.
const west=[['mill','convention'],['workers','middle']]
const east=[['electronics','industrial'],['university','garden']]
const layouts={
 all:['大陆街区全景',west.map((row,i)=>[...row,...east[i]])],
 nineties:['九十年代街区',west],
 millennium:['千禧年街区',east]
}
// Camera pitch, bearing, elevation above the street and a closer landmark.
const views={
 convention:[.53,.30,41,'中心花园',-9,18,-90],
 electronics:[.50,-.26,50,'电子市场',-10,16,-52],
 workers:[.64,.25,14,'新村南巷',-34,12,-58],
 garden:[.68,.28,22,'桂花苑',39,14,-51],
 mill:[.64,-.31,11,'锯齿顶车间',-27,12,-90],
 industrial:[.63,.26,13,'装配楼',-51,15,-78],
 middle:[.73,.26,10,'教学楼外廊',-36,9,-56],
 university:[.57,.33,19,'钟楼图书馆',-10,24,-122]
}
export const keys=[...Object.keys(layouts),...Object.keys(views)]
export function districtProject(key){
 const single=Object.hasOwn(views,key)
 const card=id=>districtCard(doc,id==='convention'?'':id)
 const [name,grid]=single?[card(key).title,[[key]]]:layouts[key]
 const project=fresh(name),sites=[]
 const {ground}=project
 for(const [j,row] of grid.entries())for(const [i,id] of row.entries()){
  const x=i*frontage,z=(j+1-grid.length)*depth
  const {title}=card(id),origin={x,y:ground,z}
  const text=exercise(doc,origin,id==='convention'?undefined:id)
  const start=project.objects.length
  const {objects}=proposal(text,project)
  for(const [n,obj] of objects.slice(start).entries()){
   // The supplied layouts contain independent objects, without linked IDs.
   assert.ok(!obj.assembly&&!obj.binding)
   obj.id=id+'-'+(n+1)
   if(!single&&!obj.name.startsWith(title))obj.name=title+' · '+obj.name
  }
  project.objects=objects
  sites.push({id,origin})
  const [,,,landmark,dx,dy,dz]=views[id]
  project.marks.push({name:title+' · '+landmark,x:x+dx,y:ground+dy,z:z+dz})
 }
 const [pitch,angle,h]=single?views[key]:[.60,.16,34]
 const view={...initialView(),pitch,angle,x:single?-3:(grid[0].length-1)*frontage/2,
  y:ground+h,z:single?-89:-depth+8,zoom:single?3.7:key==='all'?3.3:1.95}
 return {project,view,sites}
}

export function writeProjects(folder){
 const dir=path.resolve(folder)
 // Never replace a user's edited project or reuse an existing directory.
 mkdirSync(dir)
 for(const [n,key] of keys.entries()){
  const {project,view}=districtProject(key)
  const text=serialize(project,view),bytes=gzipSync(text,{level:9})
  const reopened=parseProject(gunzipSync(bytes).toString())
  assert.equal(serialize(reopened,reopened.view),text)
  const file=String(n).padStart(2,'0')+'-'+project.name+'.mcs'
  writeFileSync(path.join(dir,file),bytes,{flag:'wx'})
  console.log(file,project.objects.length,'个对象',project.marks.length,'个书签')
 }
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 if(process.argv.length!==3)throw Error('用法  npm run districts -- <新目录>')
 writeProjects(process.argv[2])
}
