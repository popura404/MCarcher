// A hand-detailed companion to the unmodified, reproducible planner output.
// All decorative layers remain selectable project objects. No world is edited.
import assert from 'node:assert/strict'
import {mkdir,readFile,writeFile,copyFile} from 'node:fs/promises'
import {resolve,join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {gzipSync,gunzipSync} from 'node:zlib'
import {bundle} from '../tests/bundle.mjs'
import {planningContext} from '../tests/fixtures/planning.mjs'
import {verifyUrbanWorld,pack} from './urban-example.mjs'

const {parseProject,serialize,design,Layer,canonicalState,compileBoxes,checkRange,editStyle,previewStyle,
 styleProject,createSession,auditDistrict,chimney,van,waterTower,lettering,parking,kiosk}=bundle(`
 export {parseProject,serialize,design} from './src/model'
 export {Layer} from './src/districts/site'
 export {chimney,van,waterTower} from './src/districts/industry'
 export {lettering,parking,kiosk} from './src/districts/details'
 export {compileBoxes} from './src/structure'
 export {checkRange} from './src/design-limits'
 export {canonicalState} from './engine/states'
 export {editStyle} from './src/styles/presets'
 export {styleProject,previewStyle} from './src/styles/preview'
 export {auditDistrict} from './src/district-audit'
 export {createSession} from './mcp/session'
`)
const area={minX:-224,maxX:223,minZ:-144,maxZ:143,minY:-64,maxY:319}
const grass='moss_block',birch='birch_leaves[persistent=true]',hedge='azalea_leaves[persistent=true]'
const grey='polished_andesite',white='white_concrete',concrete='light_gray_concrete',line='yellow_concrete'
const steel='iron_block',slab='smooth_stone_slab',light='sea_lantern',path='stone_bricks'
const from=async name=>parseProject(gunzipSync(await readFile(name)).toString())

// Exercise the actual project palette, preview, entry checks and apply path.
async function colors(project){
 const palettes=[
  ['河东职工宿舍','residential',{wall:'white_terracotta',trim:'smooth_sandstone',roof:'red_terracotta',
   glass:'light_blue_stained_glass',finish:'warm',facade:'frame'}],
  ['沿街供销社','shop',{wall:'smooth_quartz',roof:'dark_prismarine',trim:'cyan_terracotta',facade:'ribbon',
   glass:'cyan_stained_glass',finish:'cool'}],
  ['机修分厂','warehouse',{wall:'light_gray_terracotta',roof:'cyan_terracotta',trim:'smooth_stone',glass:'gray_stained_glass'}]
 ]
 for(const [name,use,building] of palettes){
  project=editStyle(project,{action:'create',draft:{name,appliesTo:[use],building}})
  const {id,revision}=project.stylePresets.at(-1)
  const excludeIds=use==='warehouse'?project.objects.filter(o=>o.style===use&&!/0[258]|11|17/.test(o.name)).map(o=>o.id):[]
  const reviewed=await previewStyle(planningContext({project}),{ref:{id,revision},target:{area},excludeIds})
  assert.ok(reviewed.ready,JSON.stringify([reviewed.issues,reviewed.materials]))
  assert.equal(reviewed.affected.length,use==='residential'?10:use==='shop'?4:5)
  project=styleProject(project,reviewed)
 }
 return project
}

function factories(add){
 add('热电站 · 双烟囱、输汽廊与厂牌',a=>{
  a.ground(-171,-49,-140,-26,grey)
  a.outline(-169,-47,-142,-28,0,line)
  for(const x of [-164,-147])chimney(a.at(x,-39))
  for(const x of [-160,-151])a.post(x,-39,1,10,'stone_bricks')
  a.box(-160,9,-40,-151,9,-38,steel)
  for(const z of [-40,-38])a.box(-160,10,z,-151,10,z,'iron_bars[east=true,west=true]')
  for(const x of [-164,-148])a.post(x,-29,1,13,'polished_blackstone')
  lettering(a.at(-156,-29),13,'一厂','red_concrete')
 })
 add('冷却水塔及检修间',a=>{
  a.ground(-130,-49,-86,-26,'andesite')
  waterTower(a.at(-118,-38))
  for(const x of [-102,-92]){
   for(let y=1;y<=14;y++)a.oval(x,-39,4,4,y,y%5===0?grey:'smooth_quartz')
   a.oval(x,-39,4,4,15,slab)
   a.post(x,-39,16,17,steel)
   a.dot(x,18,-39,light)
  }
  a.box(-111,7,-39,-92,8,-39,'polished_andesite')
  a.box(-111,8,-39,-92,8,-39,'copper_block')
 })
 add('成品库 · 装卸月台',a=>{
  for(const [x,X] of [[-171,-140],[-130,-86],[-76,-32]]){
   a.ground(x,26,X,49,'andesite')
   a.outline(x+1,27,X-1,48,0,concrete)
   for(let i=x+3;i<=X-4;i+=7){
    a.ground(i,28,i,38,line)
    van(a.at(i+3,29),(i%3?'blue':'red')+'_concrete')
   }
   for(let i=x+5;i<X-4;i+=7)a.ground(i,44,i+2,44,white)
  }
 })
 add('轻工厂 · 停车库',a=>{
  a.ground(-76,-49,-32,-26,grey)
  parking(a.at(-73,-47),7,['red_concrete','','cyan_terracotta','yellow_terracotta','','white_concrete','light_blue_terracotta'])
  for(const x of [-71,-63,-55,-47,-39])a.tree(x,-29,true)
 })
 add('起重机和远洋货箱',a=>{
  a.ground(-130,59,-86,103,'andesite')
  a.outline(-128,61,-88,101,0,line)
  const paints=['blue_terracotta','red_concrete','orange_terracotta','cyan_concrete','light_gray_terracotta','green_terracotta']
  for(const [i,x] of [-121,-113,-105,-97].entries())for(const [j,z] of [63,77,90].entries()){
   if(i===2&&j===1)continue
   for(let y=1;y<=(i%2===j%2?5:1);y+=4){
    a.box(x,y,z,x+4,y+3,z+9,paints[(i+3*j+y)%paints.length])
    for(const k of [0,4])a.post(x+k,z+9,y,y+3,grey)
    a.box(x+1,y,z+9,x+3,y+3,z+9,concrete)
    a.box(x+2,y,z+9,x+2,y+3,z+9,steel)
   }
  }
  for(const x of [-125,-91]){
   a.box(x,1,62,x,1,100,'polished_blackstone')
   for(const z of [73,88]){
    a.box(x-1,1,z-2,x+1,2,z+2,grey)
    a.box(x-1,3,z-1,x+1,16,z+1,line)
    a.post(x,z+2,2,6,'black_concrete')
    a.box(-128,16,z-1,-88,18,z+1,line)
   }
   a.box(x,15,72,x,16,89,line)
  }
  for(const z of [73,88])for(let i=-126;i<=-90;i+=4)a.dot(i,19,z,light)
  a.box(-105,12,72,-101,15,74,white);a.box(-105,13,72,-101,14,75,'cyan_stained_glass')
  a.box(-104,15,74,-103,16,89,grey)
  for(const z of [76,84])a.post(-104,z,7,15,'chain[axis=y]')
  a.box(-106,6,76,-102,7,84,'yellow_terracotta')
 })
}

function gardens(add){
 add('河岸 · 护堤林与步道',a=>{
  a.ground(-222,-99,221,-98,path)
  for(let x=-218;x<=217;x+=6)a.tree(x,-101,true)
  for(let x=-214;x<=217;x+=9)a.tree(x,-141)
 })
 add('工人文化宫 · 篮球场',a=>{
  const c=a.at(-54,81)
  c.ground(-22,-22,22,22,grass)
  c.ground(-20,-14,20,14,'green_terracotta')
  c.ground(-17,-10,17,10,'orange_terracotta')
  c.outline(-17,-10,17,10,0,white)
  c.oval(0,0,5,5,0,white);c.oval(0,0,4,4,0,'blue_terracotta')
  c.ground(0,-10,0,10,white)
  for(const d of [-1,1]){
   const l=c.at(0,0,d===-1?180:0)
   l.ground(10,-4,16,4,'blue_terracotta')
   l.outline(9,-4,17,4,0,white)
   l.post(18,0,1,6,steel);l.box(16,5,-2,16,7,2,white)
   l.box(16,5,0,18,5,0,steel);l.dot(15,5,0,'red_concrete')
   for(const i of [-16,-8,0,8,16])l.tree(i,19)
   l.ground(-22,15,22,16,'smooth_stone')
   l.bench(-8,13);l.bench(8,13)
  }
 })
 add('中心花园 · 纪念广场',a=>{
  const c=a.at(0,81)
  c.ground(-22,-22,22,22,grass)
  c.ground(-22,-2,22,2,'smooth_sandstone');c.ground(-2,-22,2,22,'smooth_sandstone')
  for(const d of [0,90,180,270]){
   const l=c.at(0,0,d)
   l.ground(4,4,20,20,'grass_block')
   l.outline(4,4,20,20,1,hedge)
   l.ground(5,5,19,7,'moss_block')
   l.box(11,1,5,18,1,6,'flowering_azalea_leaves[persistent=true]')
   l.tree(10,14);l.tree(17,16,true)
   l.bench(0,12)
   l.post(4,10,1,4,steel);l.dot(4,5,10,light)
  }
  c.oval(0,0,10,10,0,'polished_diorite')
  c.oval(0,0,8,8,0,'light_blue_concrete')
  c.oval(0,0,8,8,1,'smooth_quartz')
  c.oval(0,0,7,7,1,'light_blue_stained_glass')
  c.oval(0,0,3,3,2,'stone_bricks')
  c.box(-1,3,-1,1,6,1,'smooth_quartz')
  c.post(0,0,7,11,'cut_copper');c.dot(0,12,0,light)
 })
 add('小食街 · 报亭和休息区',a=>{
  a.ground(32,6,76,49,grass)
  a.ground(32,6,76,14,'smooth_sandstone')
  a.ground(53,12,56,49,'smooth_sandstone')
  for(const [i,x] of [38,48,61,71].entries()){
   kiosk(a.at(x,10),['orange_concrete','red_concrete','cyan_concrete','lime_terracotta'][i])
   a.bench(x,19)
   a.tree(x,26)
   a.tree(x,39,true)
   a.post(x,32,1,3,'birch_fence')
   a.oval(x,32,2,2,4,i%2?'red_concrete':white)
  }
 })
 add('宿舍区 · 车场与内院',a=>{
  a.ground(86,-49,130,-6,grass)
  for(const [x,X] of [[86,130],[140,184]])a.ground(x,-49,X,-40,path)
  parking(a.at(89,-47),7,['green_terracotta','red_concrete','','white_concrete','yellow_terracotta','','cyan_terracotta'])
  parking(a.at(143,-47),7,['','yellow_concrete','white_terracotta','','blue_terracotta','iron_block',''])
  a.ground(106,-40,110,-6,'smooth_sandstone')
  for(const x of [92,100,116,124]){
   for(const z of [-35,-14])a.tree(x,z)
   a.bench(x,-25)
  }
 })
}

function decorate(p){
 const used=new Set(),key=(x,z)=>z*1024+x
 const initial=p.objects.length
 design(p.objects.filter(o=>o.kind!=='terrain'),(x,_,z)=>used.add(key(x,z)))
 function add(name,paint){
  const l=new Layer()
  paint(l)
  if(!l.boxes.length)return
  const boxes=l.boxes.map(([x,y,z,X,Y,Z,state])=>[x,y,z,X,Y,Z,canonicalState(state)])
  const o=compileBoxes('eastbank-'+(p.objects.length-initial+1),{x:0,y:p.ground,z:0},name,boxes,{volume:0,cells:0,writes:0})
  checkRange(o,p,area)
  const cells=new Set()
  design([o],(x,_,z)=>{
   assert.ok(!used.has(key(x,z)),name+' 占用既有对象 '+[x,z])
   cells.add(key(x,z))
  })
  for(const k of cells)used.add(k)
  o.manual=true
  p.objects.push(o)
 }
 factories(add)
 gardens(add)
 const free=(x,z,r)=>{
  for(let i=x-r;i<=x+r;i++)for(let j=z-r;j<=z+r;j++)if(used.has(key(i,j)))return false
  return true
 }
 const trees=[]
 for(let x=-219;x<=219;x+=8)for(let z=-79;z<=138;z+=8){
  const i=x+Math.round(Math.cos(z+x*1.4)*1.5),j=z+Math.round(Math.sin(x/4+z/25))
  if(j< -80||!free(i,j,3))continue
  if(Math.sin(x*12+z*314)>.5&&j> -77)continue
  trees.push([i,j])
 }
 for(const [east,name] of [[true,'宿舍区'],[false,'生产区']]){
  add(name+' · 林荫小径与绿篱',a=>{
   for(const [x,z] of trees){
    if(east!==(x>0))continue
    const poplar=x<0?z%3!==0:z%4===0
    a.tree(x,z,poplar)
    const leaf=x%3?hedge:birch
    a.oval(x,z,2,2,0,grass)
    if(z%4===1)a.box(x-2,1,z+2,x+2,1,z+2,leaf)
   }
  })
 }
 p.marks.push(...[
  ['一厂 · 供热车间',-155,-38],['东港转运场',-108,81],['职工球场',-54,81],
  ['中心花园',0,81],['工人宿舍',117,105],['护岸林',82,-98]
 ].map(([name,x,z])=>({name,x,y:65,z})))
 return {details:p.objects.length-initial,trees:trees.length}
}

const view={x:0,y:66,z:0,zoom:3.55,pitch:.82,angle:.085}
async function save(file,p,options={}){
 const text=serialize(p,{...p.view,...view,...options})
 await writeFile(file,gzipSync(text,{level:9}),{flag:'wx'})
 const copy=await from(file)
 assert.equal(serialize(copy,copy.view),text)
 return copy
}
export async function showcase(output){
 const root=resolve(output),tour=join(root,'tour')
 const example=file=>new URL('../docs/examples/v0.6-'+file+'.mcs',import.meta.url)
 const source=await from(example('river'))
 assert.equal(source.world,undefined)
 assert.equal(source.objects.length,49)
 const p=await colors(source)
 p.name='东港一厂 · 河畔生活区'
 const details=decorate(p)
 assert.deepEqual(p.objects.slice(0,5),source.objects.slice(0,5))
 assert.deepEqual(p.zones,source.zones)
 const ctx=planningContext({project:p})
 const ids=p.objects.filter(o=>o.kind==='building').map(o=>o.id)
 assert.equal(ids.length,33)
 for(let i=0;i<ids.length;i+=8){
  const group=ids.slice(i,i+8)
  const result=await auditDistrict(ctx,{ids:group,includePath:true})
  assert.equal(result.summary.pass,group.length,JSON.stringify(result.issues))
  assert.ok(result.buildings.every(b=>b.openWidth===b.entryWidth&&b.path?.length))
 }
 await mkdir(root)
 await mkdir(tour)
 const project=await save(join(tour,'eastbank.mcs'),p)
 await save(join(tour,'mill.mcs'),p,{x:-132,y:82,z:-32,zoom:9.1,angle:.43,pitch:.49})
 await save(join(tour,'housing.mcs'),p,{x:101,z:22,zoom:10,angle:-.45,pitch:.56})
 await save(join(tour,'freight.mcs'),p,{x:-83,z:76,zoom:12,angle:-.44,pitch:.57})
 await save(join(tour,'river.mcs'),source)
 await copyFile(example('scale'),join(tour,'scale.mcs'))
 const session=await createSession({root,project:'tour/eastbank.mcs'})
 const signal=new AbortController().signal,name='MCarcher-Eastbank'
 try{
  const {revision}=await session.call('studio_status',{},signal)
  const t=performance.now()
  const world=await session.call('export_design',{format:'world',revision,path:name,name:p.name,spawn:{x:0,z:4},dryRun:false},signal)
  assert.ok(world.valid,JSON.stringify(world.issues))
  const written=performance.now()
  const folder=join(root,name),verified=await verifyUrbanWorld(project,folder)
  const checked=performance.now(),zip=await pack(folder,name)
  await writeFile(join(root,name+'.zip'),zip,{flag:'wx'})
  const report={name,objects:p.objects.length,...details,entrances:ids.length,styles:p.stylePresets.map(o=>o.name),
   exportMs:Math.round(written-t),readbackMs:Math.round(checked-written),spawn:world.spawn,zipBytes:zip.length,verified}
  await writeFile(join(root,'results.json'),JSON.stringify(report,null,2)+'\n',{flag:'wx'})
  return report
 }finally{await session.close()}
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 if(process.argv.length!==3)throw Error('用法  npm run planning:showcase -- <新目录>')
 console.log(await showcase(process.argv[2]))
}
