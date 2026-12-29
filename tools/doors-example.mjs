// Uses production placement and read-back. Without a new output directory
// the examples and their compressed project files are built in memory only.
import assert from 'node:assert/strict'
import {mkdir,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {gzipSync,gunzipSync} from 'node:zlib'
import {bundle} from '../tests/bundle.mjs'
import {context} from '../tests/fixtures/estate.mjs'

const {fresh,serialize,parseProject,initialView,makeRoad,proposal,auditDistrict,feature,compile}=bundle(`
 export {fresh,serialize,parseProject,initialView} from './src/model'
 export {makeRoad} from './engine/index.ts'
 export {proposal} from './src/planner'
 export {auditDistrict} from './src/district-audit'
 export {feature} from './src/estate/perimeter'
 export {compile} from './src/compile-worker'
`)

function planters(offset){
 const boxes=[]
 for(const x of [-offset,offset]){
  function row(w,y,z,d,material){boxes.push([x-w,y,z-d,x+w,y,z+d,'minecraft:'+material])}
  row(2,1,3,2,'polished_andesite')
  row(1,1,3,1,'grass_block')
  for(let h=2;h<=6;h++)row(0,h,3,0,'oak_log')
  for(const [h,r] of [[5,2],[6,2],[7,1]])for(let dz=-r;dz<=r;dz++)
   row(r-Number(Math.abs(dz)===r),h,3+dz,0,'oak_leaves[persistent=true]')
  for(const sign of [-1,1])boxes.push([x+sign,2,4,x+sign,2,4,'minecraft:poppy'])
 }
 return feature('planters','街角小花台',64,boxes)
}

const residence={type:'building.add',name:'青砖院住宅',x:-8,z:-16,style:'residential',floors:4,
 facade:'masonry',trim:'stone_bricks',wall:'smooth_sandstone',crown:'garden',
 entranceDesign:{plinthHeight:2,porch:{width:7,depth:2,stairWidth:5,thresholdMaterial:'polished_andesite'}}}
const shops={type:'building.add',name:'榕荫路商住楼',x:-12,z:-12,assembly:{recipe:'shop-house',version:1},
 entranceDesign:{plinthHeight:3,entries:[
  {key:'shop-1',porch:{depth:2,stairMaterial:'brick_stairs',thresholdMaterial:'bricks'}},
  {key:'shop-2',required:false,porch:{width:3,depth:4,stairWidth:3,thresholdMaterial:'oak_planks',stairMaterial:'oak_stairs'}},
  {key:'shop-3',porch:{depth:3,stairMaterial:'polished_andesite_stairs',thresholdMaterial:'polished_andesite'}},
  {key:'main',porch:{depth:3,stairWidth:5,thresholdMaterial:'quartz_block',stairMaterial:'quartz_stairs'}}
 ]}}

async function example(operation,multi){
 const project=fresh(multi?'沿街四铺与住宅主门':'单栋住宅与入口平台')
 const z=multi?18:14
 const street=makeRoad('street',[-52,52].map(x=>({x,y:64,z})),{name:multi?'榕荫路':'青砖巷',
  width:7,sidewalk:multi?6:4,sidewalkProfile:multi?'market':'estate',lamps:false})
 project.objects=[street,planters(multi?16:7)]
 const {objects}=proposal(JSON.stringify({operations:[operation]}),project)
 // Only the host-generated group identifiers vary between runs.
 const root=objects.find(o=>o.kind==='building')
 root.id='home'
 if(multi){
  const child=objects.find(o=>o.binding)
  child.id=root.assembly.slots.front='shopfront'
  child.binding.parentId=root.id
 }
 project.objects=objects
 const view={...initialView(),x:.5,y:70,z:2,angle:multi?0.16:0.4,pitch:.43,zoom:multi?27:36,selected:root.id}
 const bytes=gzipSync(serialize(project,view))
 bytes[9]=10
 const saved=parseProject(gunzipSync(bytes).toString('utf8'))
 const report=await auditDistrict(context(saved),{ids:[root.id],includePath:true})
 assert.ok(report.complete&&report.summary.pass===1,JSON.stringify(report.issues))
 const [building]=report.buildings
 assert.equal(building.entries.length,multi?5:1)
 assert.ok(building.entries.every(e=>e.status==='pass'&&e.roadId===street.id&&e.target.y===65))
 assert.deepEqual(building.entries.filter(e=>!e.required).map(e=>e.key),multi?['shop-2']:[])
 const patch=await compile({op:'patch',items:saved.objects,old:[],zones:[],flat:64})
 assert.deepEqual(patch.problems,[])
 return {project,view,bytes,entries:building.entries.length}
}

export async function doorsExamples(){
 return {single:await example(residence,false),'shop-house':await example(shops,true)}
}

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
 const [dir,...extra]=process.argv.slice(2)
 assert.ok(!extra.length,'只需指定一个新的输出目录')
 const files=await doorsExamples()
 if(dir)await mkdir(dir)
 for(const [name,{bytes,entries}] of Object.entries(files)){
  if(dir)await writeFile(join(dir,name+'.mcs'),bytes,{flag:'wx'})
  console.log(name+'.mcs · '+entries+' 处入口通向人行道，施工和重开验证通过'+(dir?'，已写入':''))
 }
}
