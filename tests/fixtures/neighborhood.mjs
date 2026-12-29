import {bundle} from '../bundle.mjs'
import {estateSite,context,stableExample} from './estate.mjs'
import {infillSite} from './infill.mjs'

const {makeRoad,planDistrict,districtProject,compileBoxes}=bundle(`
 export {makeRoad} from './engine/index.ts'
 export {planDistrict} from './src/urban/plan'
 export {districtProject} from './src/urban/stage'
 export {compileBoxes} from './src/structure'
`)

export function fourGates(){
 const {project,spec,road}=estateSite()
 Object.assign(spec.area,{minX:-69,maxX:68,minZ:-58})
 project.name='青荫里四门'
 road.name='青荫南路'
 spec.estate.gates[0].key='south'
 function add(side,name,offset,points){
  project.objects.push(makeRoad(side,points,{name,width:7,sidewalk:3,lamps:false}))
  spec.estate.gates.push({key:side,side,offset,width:7,targetRoadIds:[side]})
 }
 add('east','青荫东路',36,[-31,31].map(z=>({x:58,y:64,z})))
 add('west','青荫西路',36,[-31,31].map(z=>({x:-58,y:64,z})))
 add('north','青荫北路',48,[-45,45].map(x=>({x,y:64,z:-46})))
 return {project,spec,ctx:context(project)}
}

export function crossing(){
 const {project,spec}=infillSite()
 project.name='梧桐路与蔷薇路'
 project.objects.push(makeRoad('rose',[-150,149].map(z=>({x:0,y:64,z})),{
  name:'蔷薇路',width:9,sidewalk:4,sidewalkProfile:'park',lamps:true,lampSpacing:18}))
 Object.assign(spec.area,{minX:-150,maxX:149,minZ:-150,maxZ:149})
 spec.fill.additionalRoadIds=['rose']
 return {project,spec,ctx:context(project)}
}

export async function blockedCourt(){
 const {project,spec,ctx}=estateSite()
 const candidate=await planDistrict(ctx,spec)
 if(!candidate.ready)throw Error('封门前的六栋样例未通过复核')
 const p=stableExample(districtProject(project,candidate))
 p.name='青荫里南门受阻'
 p.objects.push(compileBoxes('blocked-gate',{x:0,y:65,z:35},'南门封堵',
  [[-3,0,0,3,2,0,'minecraft:stone']],{cells:0,volume:0,writes:0}))
 return p
}
