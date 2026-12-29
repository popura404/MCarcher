// node tools/rivers-example.mjs <new .mcs path> [new .zip for the advanced sample]
import assert from 'node:assert/strict'
import {resolve} from 'node:path'
import {writeFile} from 'node:fs/promises'
import {gzipSync,gunzipSync} from 'node:zlib'
import {bundle} from '../tests/bundle.mjs'
import {planningContext} from '../tests/fixtures/planning.mjs'
import {at,box,waterColumns,connectedColumns} from '../tests/fixtures/nature.mjs'
import {manifestZip,readPack} from '../world/pack-files.cjs'

const {previewNature,acceptNature,serialize,initialView,parseProject,fresh,design,compileWorld}=bundle(`
 export {previewNature,acceptNature} from './src/terrain/plan'
 export {serialize,initialView,parseProject,fresh,design} from './src/model'
 export {compileWorld} from './src/compile-worker'
`)
const file=process.argv[2]
const pack=process.argv[3]
assert(file&&file.endsWith('.mcs'),'请指定一个新的 .mcs 文件')
const one=name=>[{state:'minecraft:'+name,weight:1}]
const natural={preset:'natural'}
const urban={preset:'urban',width:8,depth:4,
 left:{width:4,height:2,material:one('bricks')},
 right:{width:2,height:1,material:one('smooth_stone')}}
const canal={preset:'canal'},flood={preset:'flood'},irrigation={preset:'irrigation'}
let project=fresh('河道图册 · 五种断面与混合河段')
async function channel(id,name,bounds,route,segments){
 const area=box(...bounds,48,80)
 const points=route.map(([x,z])=>at(x,z))
 const spec={kind:'river',level:63,points,segments,seed:1997}
 const ctx=planningContext({project})
 const preview=await previewNature(ctx,{area,name,spec})
 assert(preview.ready,name+JSON.stringify(preview.stats.problems))
 project=await acceptNature(ctx,preview)
 const layer=project.objects.at(-1)
 layer.id='water-'+id
 const {water}=waterColumns(emit=>design([layer],emit))
 assert.deepEqual(connectedColumns(water,63),[preview.report.wetColumns])
 project.marks.push({name,...points[Math.floor(points.length/2)],y:63})
}

if(pack){
 assert(pack.endsWith('.zip'))
 project=fresh('清川 · 亲水台地与沙洲')
 const promenade={path:true,rail:true,lampSpacing:16,treeSpacing:10}
 const stepped={preset:'urban',width:14,profile:[1,2,2,3,4,5,6,6,5,4,4,3,2,1],
  left:{width:9,steps:[1,1,1,1,2,2,3,3,4],cap:one('smooth_stone'),wall:one('bricks'),base:one('deepslate'),
   facilities:promenade},
  right:{width:6,height:1,slope:.5,cap:one('sandstone'),wall:one('stone_bricks'),base:one('stone'),
   facilities:{treeSpacing:9}}}
 const bend={preset:'natural',width:17,depth:5,nature:{meander:.9,erosion:.92,bars:.86},
  left:{width:2,material:one('sand')},right:{width:3,material:one('gravel')}}
 const quay={preset:'canal',width:12,left:{width:5,height:2,facilities:promenade},
  right:{width:6,height:1,facilities:{path:true,rail:true,lampSpacing:12}}}
 const ramp={preset:'flood',width:12,depth:4,left:{width:5,height:1,slope:.5},right:{width:5,height:1,slope:.25}}
 const farm={preset:'irrigation',width:6,profile:[1,2,3,3,2,1],left:{width:3,height:1,facilities:{treeSpacing:8}},
  right:{width:3,height:1,facilities:{path:true}}}
 await channel('shoals','曲水沙洲 · 自然河',[-96,95,-75,-23],[[-79,-50],[0,-46],[78,-50]],[bend,bend])
 await channel('terraces','亲水台地 · 手绘河床与阶梯岸',[-96,95,-22,21],[[-78,0],[78,0]],[stepped])
 await channel('wharf','石堤灯廊 · 运河至田渠',[-96,95,22,72],[[-78,43],[-8,43],[21,54],[77,54]],[quay,ramp,farm])
}else{
await channel('mixed','混合河道 · 从溪湾到田间',[-96,95,-72,-23],
 [[-79,-50],[-61,-40],[-43,-52],[-22,-48],[6,-48],[36,-48],[61,-40],[82,-40]],
 [{...natural,width:9},natural,{...natural,width:11},urban,canal,flood,irrigation])
await channel('natural','自然河 · 沙岸与砾岸',[-96,-48,-21,71],
 [[-75,-8],[-81,8],[-64,24],[-70,39],[-80,53],[-75,61]],
 [9,12,15,13,10].map(width=>({...natural,width,right:{width:2,material:one('gravel')}})))
await channel('urban','城市内河 · 左砖堤与右步道',[-47,-17,-21,71],
 [[-36,-10],[-36,21],[-30,33],[-30,61]],[urban,urban,urban])
await channel('canal','石砌运河 · 16 格平底',[-16,19,-21,71],
 [[2,-10],[2,26],[2,61]],[canal,canal])
await channel('flood','混凝土排洪渠 · 梯形护坡',[20,54,-21,71],
 [[33,-10],[33,12],[41,26],[41,61]],[flood,flood,flood])
await channel('irrigation','农田水渠 · 窄渠直角弯',[55,95,-21,71],
 [[66,-10],[66,15],[81,15],[81,42],[70,42],[70,61]],Array(5).fill(irrigation))
}
const view={...initialView(),angle:0,pitch:1.09,zoom:4.55,x:0,z:3}
const bytes=gzipSync(serialize(project,view))
const saved=parseProject(gunzipSync(bytes).toString('utf8'))
for(const item of saved.objects){
 const {parameters:spec,area}=item.nature
 const c=await previewNature(planningContext({project:saved}),{area,spec,name:item.name,replaceId:item.id})
 assert(c.ready,JSON.stringify(c.stats.problems))
 assert.deepEqual(c.item.nature.chunks,item.nature.chunks)
}
const compiled=await compileWorld({items:saved.objects,name:saved.name,zones:saved.zones,flat:saved.ground})
assert.deepEqual(compiled.problems,[])
await writeFile(file,bytes,{flag:'wx'})
if(pack){
 const [bend,,stepped,quay,ramp,farm]=saved.objects.flatMap(o=>o.nature.parameters.segments)
 const riverPresets=[bend,stepped,quay,ramp,farm].map((segment,i)=>({
  name:['曲水沙洲','亲水台地','石堤灯廊','双坡排洪渠','林荫田渠'][i],segment
 }))
 const data={format:'mcarcher-pack-1',id:'qingchuan-rivers',version:'1.0.0',title:'清川 · 五种河道设计',riverPresets}
 await writeFile(pack,manifestZip(data),{flag:'wx'})
 assert.deepEqual((await readPack(resolve(pack))).manifest,data)
 console.log(pack,riverPresets.length,'presets')
}
console.log(file,bytes.length,'bytes,',compiled.chunks,'chunks,',compiled.count,'writes')
