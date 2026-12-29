import {bundle} from '../bundle.mjs'
const {fresh,makeRoad,SceneIndex,objectDigest}=bundle(`
 export {objectDigest} from './src/city/revisit'
 export {fresh} from './src/model'
 export {makeRoad} from './engine/index.ts'
 export {SceneIndex} from './src/spatial'
`)

export const context=project=>({project,index:new SceneIndex(project.objects),restore(){},
 async readChunks(){throw Error('平地示例不应读取外部区块')}})

export function estateSite(n=6){
 const [w,d]=n>12?[224,192]:n>6?[128,112]:[96,72]
 const boundary={minX:-w/2,maxX:w/2-1,minZ:-d/2,maxZ:d/2-1}
 const area={minX:boundary.minX-8,maxX:boundary.maxX+8,minZ:boundary.minZ-6,maxZ:boundary.maxZ+19,minY:-64,maxY:319}
 const road=makeRoad('public-south',[-w/2+3,w/2-3].map(x=>({x,y:64,z:d/2+10})),{width:7,sidewalk:3,lamps:false})
 const spec={area,seed:1997,counts:{residential:n},estate:{version:1,key:'qingyin-01',boundary,
  gates:[{key:'south-main',side:'south',offset:w/2,width:7,targetRoadIds:[road.id]}]}}
 const project={...fresh('青荫里'),objects:[road]}
 return {project,spec,road,ctx:context(project)}
}

// Only for the synthetic one-road, one-courtyard fixture before planting.
// Preserve names across independent builds without changing editor IDs.
export function stableExample(p){
 const [r]=p.estates
 const names=new Map(Object.entries(r.ids).map(([key,id])=>[id,key]))
 const key=id=>names.get(id)
 for(const o of p.objects)if(names.has(o.id))o.id=key(o.id)
 r.groups=r.groups.map(g=>g.map(key))
 r.wallIds=r.wallIds.map(key)
 r.pathIds=r.pathIds.map(key)
 r.ids=Object.fromEntries([...names.values()].map(k=>[k,k]))
 r.digests=p.objects.slice(1).map(objectDigest)
 return p
}
