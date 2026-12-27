import assert from 'node:assert/strict'
import {bundle} from '../bundle.mjs'
import {planningContext} from './planning.mjs'

// Reference route for all releases. Use the same preview + accept path as
// the editor, so IPC, palette tables, quart cells and paint layers are real.
export const landscapeArea={minX:-320,maxX:319,minZ:-256,maxZ:255,minY:48,maxY:111}
export const landscapeCamera={mode:'3d',zoom:8,angle:.44,pitch:.82,x:0,y:67,z:0,cut:null,models:false}
const {fresh,serialize,parseProject,previewNature,natureProject,defaultRecipe,estimatedNature}=bundle(
 "export {fresh,serialize,parseProject} from './src/model';"+
 "export {previewNature,natureProject} from './src/terrain/plan';"+
 "export {defaultRecipe} from './src/terrain/recipes';export {estimatedNature} from './src/terrain/store'"
)
const river=x=>Math.round(28*Math.sin(x/45)+11*Math.sin(x/21))
export async function landscape(){
 const area=landscapeArea,seed=1997,width=640,depth=512
 const heights=new Uint16Array(width*depth),wet=new Uint16Array(heights.length)
 for(let z=area.minZ,i=0;z<=area.maxZ;z++)for(let x=area.minX;x<=area.maxX;x++,i++){
  const d=Math.abs(z-river(x)),radius=14+4*Math.cos(x/29)
  const lift=15+6*Math.cos(x/41)+4*Math.sin((x+z)/18)+2*Math.cos(z/9)
  const y=d<radius?Math.min(62,57+Math.floor(6*d/radius)):
   Math.round(63+Math.min(1,(d-radius)/72)*lift+Math.min(10,Math.max(0,(d-110)/10)))
  heights[i]=y*257
  if(y<63)wet[i]=65535
 }
 const path=Array.from({length:80},(_,i)=>({x:area.minX+i*8,z:river(area.minX+i*8)}))
 let project=fresh('方域 · 分层河谷 640 × 512')
 const details=[]
 async function layer(id,name,spec){
  const result=await previewNature(planningContext({project}),{area,name,spec})
  assert.ok(result.ready,JSON.stringify(result.stats.problems.slice(0,3)))
  const next=natureProject(project,result)
  const item=next.objects.at(-1)
  item.id=id
  details.push({id,chunks:item.nature.chunks.length,columns:result.stats.columns,
   voxels:estimatedNature(item.nature)-result.stats.biomes,quarts:result.stats.biomes,
   ...(result.report.planted?{trees:result.report.planted}:{})})
  project=next
 }
 await layer('height','风化岩坡 · 河床和岸带',{kind:'heightmap',baseY:48,waterY:63,wet:{width,depth,heights:wet},
  field:{x:area.minX,z:area.minZ,width,depth,min:0,max:255,heights,invert:false},recipe:defaultRecipe()})
 await layer('meadow','山地草甸',{kind:'biome',id:'minecraft:meadow',mode:'surface'})
 await layer('river','河谷群系',{kind:'biome',id:'minecraft:river',mode:'surface',stroke:{path,radius:16}})
 await layer('trees','疏林',{kind:'plants',mode:'tree',height:[4,6],crown:2,spacing:11,density:.012,seed})
 return {project,details,seed,area}
}
export function projectText(p,camera){
 const text=serialize({...p,marks:[{x:camera.x,y:camera.y,z:camera.z,name:'性能测试起点'}]},camera)
 const loaded=parseProject(text)
 assert.equal(loaded.objects.length,p.objects.length)
 return {text,format:loaded.format}
}
export {parseProject}
