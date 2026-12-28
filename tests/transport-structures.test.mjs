import test from 'node:test'
import assert from 'node:assert/strict'
import {bundle} from './bundle.mjs'

const {
 buildStructures,gradedCells,gradedRoad,chainage,design,makeRoad,fresh,createGrid,
 serialize,parseProject,initialView,valid,validateNetworkRoad,baseBlocks
}=bundle(`
 export * from './engine/graded.ts'
 export {makeRoad} from './engine/model.ts'
 export {buildStructures} from './src/transport/structures'
 export {fresh,design,serialize,parseProject,initialView,valid} from './src/model'
 export {createGrid} from './src/terrain/grid'
 export {baseBlocks} from './src/registry'
`)

const area={minX:-120,maxX:120,minY:48,maxY:105,minZ:-85,maxZ:85}
const rock='minecraft:stone',water='minecraft:water[level=0]',air='minecraft:air'
const key=(x,y,z)=>[x,y,z].join()
const point=(x,y,z)=>({x,y,z})
const location=(p,x,y,z)=>p.x===x&&p.y===y&&p.z===z

// Independent terrain oracle; no user save, disk access or mutation.
function grid(height=67,channel=()=>null){
 const h=typeof height==='number'?()=>height:height
 return {
  area,minY:-64,maxY:319,
  entity:()=>undefined,blocked:()=>undefined,biome:()=>'minecraft:plains',
  column(x,z){
   const ground=h(x,z),water=channel(x,z)
   return {ground,water,top:water??ground,depth:water===null?0:water-ground}
  },
  block(x,y,z){return y<=h(x,z)?rock:y<=(channel(x,z)??-65)?water:air}
 }
}
function replace(g,method,at,value){
 return {...g,[method]:(x,y,z)=>location(at,x,y,z)?value:g[method](x,y,z)}
}
function render(roads,clip){
 const out=new Map()
 design(roads,(x,y,z,s)=>{
  assert(!out.has(key(x,y,z)),'duplicate emitted voxel '+key(x,y,z))
  out.set(key(x,y,z),s)
 },clip)
 return out
}
function works(r,role){
 return r.network.works.filter(w=>role===undefined||w.role===role)
}
function passes(result){
 assert.deepEqual(result.issues,[])
 assert(result.profile.length)
 for(const road of result.roads)if(road.network)validateNetworkRoad(road)
 return result.roads
}
function refuses(roads,g,code,at,active){
 const before=structuredClone(roads)
 const q=buildStructures(roads,g,{},active)
 assert(q.issues.some(i=>i.level==='error'&&i.code===code&&i.roadId&&i.suggestion&&
   (!at||location(i.point,at.x,at.y,at.z))),code+' '+JSON.stringify(q.issues))
 assert.equal(q.works,0);assert.equal(q.piers,0)
 for(const [i,r] of roads.entries())assert.equal(q.roads[i],r)
 assert.deepEqual(roads,before)
}

// A 32-cell retained river and a 64-cell mountain, both perpendicular to
// one continuous eastbound road. The palette changes halfway over the river.
const river=x=>x>=-64&&x< -32
const mountain=x=>x>=16&&x<80
const valley=()=>grid(x=>river(x)?59:mountain(x)?82:67,x=>river(x)?63:null)
function crossing(){
 return gradedRoad('R5',[point(-96,67,-7),point(96,67,-7)],'L4',{spans:[
  {kind:'bridge',from:24,to:48,pierSpacing:8,keepWater:true},
  {kind:'bridge',from:48,to:72,rail:'minecraft:polished_andesite',keepWater:true,pierSpacing:8},
  {kind:'tunnel',from:112,to:176,lampSpacing:8}
 ]})
}

test('R5 · full road width over 32 retained water columns and through 64 columns of solid mountain',()=>{
 const road=crossing(),before=structuredClone(road)
 const q=buildStructures([road],valley()),[built]=passes(q)
 assert.deepEqual(road,before)
 assert.equal(q.works,works(built).length)
 assert.equal(q.cut,64*9*4)
 assert.equal(q.fill,0)
 assert.equal(q.piers,0)
 assert.equal(works(built,'abutment').length,18)
 assert.equal(new Set(works(built,'abutment').map(w=>w.x)).size,2)
 assert(works(built,'abutment').every(w=>!river(w.x)&&valley().block(w.x,w.lo-1,w.z)===rock))
 assert.equal(q.profile.filter(p=>p.depth===4&&p.water===63&&p.ground===59).length,32*9)
 const placed=render([built]),get=(x,y,z)=>placed.get(key(x,y,z))
 for(let x=-72;x< -24;x++){
  for(let z=-11;z<=-3;z++){
   assert.equal(get(x,66,z),'minecraft:stone_bricks')
   assert(get(x,67,z)&&get(x,67,z)!==air)
   for(let y=68;y<=71;y++)assert.equal(get(x,y,z),air)
  }
  for(const z of [-12,-2]){
   assert(get(x,67,z))
   assert(get(x,68,z).startsWith(x< -48?'minecraft:stone_brick_wall':'minecraft:polished_andesite'))
  }
  if(river(x))for(let z=-12;z<=-2;z++)for(let y=59;y<66;y++)assert.equal(get(x,y,z),undefined)
 }
 const lighting=[]
 for(let x=16;x<80;x++){
  for(let z=-11;z<=-3;z++){
   assert.equal(get(x,66,z),'minecraft:stone_bricks')
   assert(get(x,67,z)&&get(x,67,z)!==air)
   for(let y=68;y<=71;y++)assert.equal(get(x,y,z),air)
   assert(get(x,72,z)&&get(x,72,z)!==air)
   if(get(x,72,z)==='minecraft:sea_lantern')lighting.push([x,z])
   assert.equal(get(x,73,z),undefined)
  }
  for(const z of [-12,-2]){
   for(let y=66;y<=72;y++)assert(get(x,y,z)&&get(x,y,z)!==air)
   assert.equal(get(x,68,z),'minecraft:polished_basalt[axis=y]')
  }
 }
 assert.deepEqual(lighting,Array.from({length:8},(_,i)=>[20+8*i,-7]))
 assert(works(built,'portal').some(w=>w.x===16))
 assert(works(built,'portal').some(w=>w.x===79))
 for(const x of [15,16,79,80])for(let y=68;y<=71;y++)assert.equal(get(x,y,-7),air)
 // The construction snapshot and all explicit air cells survive reopening.
 const project={...fresh(),objects:[built]}
 const loaded=parseProject(serialize(project,initialView()))
 assert.deepEqual(loaded.objects[0].network.works,built.network.works)
 assert.deepEqual(render(loaded.objects),placed)
 const tiled=new Map()
 for(let cx=-7;cx<=6;cx++)for(const [a,b] of [[48,67],[68,105]]){
  const sample=render([built],{...area,minX:cx*16,maxX:cx*16+15,minY:a,maxY:b})
  for(const [k,v] of sample)tiled.set(k,v)
 }
 assert.deepEqual(tiled,placed)
})

test('R5 · missing voxels, outside liner leaks, buried cavities, containers and protected rails veto the entire revision',()=>{
 const roads=passes(buildStructures([crossing()],valley()))
 const cases=[
  ['block',point(22,70,-3),undefined,'ROAD_UNKNOWN'],
  ['block',point(31,73,-7),water,'ROAD_SEEP'],
  ['block',point(31,70,-13),water,'ROAD_SEEP'],
  ['block',point(31,70,-1),'minecraft:cave_air','ROAD_CAVITY'],
  ['block',point(31,69,-5),air,'ROAD_CAVITY'],
  ['block',point(31,73,-7),'minecraft:gravel','ROAD_GRAVITY'],
  ['entity',point(40,70,-12),'minecraft:chest','ROAD_ENTITY'],
  ['block',point(44,70,-10),'minecraft:stone_bricks','ROAD_FACILITY'],
  ['block',point(44,70,-10),'minecraft:chest','ROAD_ENTITY'],
  ['blocked',point(-55,68,-2),'保护区「东堤」','ROAD_PROTECTED'],
  ['blocked',point(60,72,-3),'锁定对象「沿山铁路」','ROAD_PROTECTED'],
  ['block',point(-60,64,-12),'minecraft:stone','ROAD_WATER_CLEARANCE'],
  ['block',point(-60,65,-10),undefined,'ROAD_UNKNOWN'],
  ['block',point(-60,66,-10),undefined,'ROAD_UNKNOWN']
 ]
 for(const [method,p,state,code] of cases)refuses(roads,replace(valley(),method,p,state),code,p)
 refuses(roads,{...valley(),area:{...area,minZ:-11}},'ROAD_BOUNDS')
 refuses(roads,grid(x=>river(x)?59:mountain(x)?82:67,x=>river(x)?65:null),'ROAD_WATER_CLEARANCE')
 refuses(roads,grid(),'ROAD_COVER')
 refuses(roads,grid(59,()=>63),'ROAD_WATER')
})

const freeBore=spans=>gradedRoad('bore',[point(-20,67,0),point(20,67,0)],'L4',
 {spans:spans.map(([from,to,lampSpacing=8])=>({kind:'tunnel',from,to,lampSpacing}))})
const boreSite=()=>grid(x=>Math.abs(x)<20?80:67)

test('R5 · free portal exit has supported footing, known dry headroom and no blocking overhang',()=>{
 const roads=[freeBore([[0,40]])]
 passes(buildStructures(roads,boreSite()))
 for(const x of [-25,25]){
  const head=point(x,69,0),foot=point(x,67,0),support=point(x,66,0)
  refuses(roads,replace(boreSite(),'block',head,rock),'ROAD_PORTAL',head)
  refuses(roads,replace(boreSite(),'block',head,undefined),'ROAD_UNKNOWN',head)
  refuses(roads,replace(boreSite(),'block',foot,water),'ROAD_SEEP',foot)
  refuses(roads,replace(boreSite(),'block',support,air),'ROAD_SUPPORT',support)
  refuses(roads,replace(boreSite(),'blocked',head,'投影「旧站台」'),'ROAD_PROTECTED',head)
 }
 for(const h of [66,68]){
  const g=grid(x=>Math.abs(x)<20?80:Math.abs(x)<25?67:h)
  passes(buildStructures(roads,g))
  const head=point(-25,h+1,0)
  refuses(roads,replace(g,'block',head,rock),'ROAD_PORTAL',head)
 }
})

test('R5 · roof lighting keeps fractional progress through changes of palette and spacing',()=>{
 const lights=spans=>{
  const [road]=passes(buildStructures([freeBore(spans)],boreSite()))
  return works(road,'light').map(c=>c.x+20)
 }
 const stations=[4,12,20,28,36]
 assert.deepEqual(lights([[0,40]]),stations)
 assert.deepEqual(lights([[0,17],[17,40]]),stations)
 assert.deepEqual(lights([[0,3],[3,4],[4,7],[7,31],[31,40]]),stations)
 assert.deepEqual(lights([[0,18],[18,40,12]]),[4,12,21,33])
})

test('clearance changes include vertical lining above the lower ceiling and do not hide water behind it',()=>{
 const g=grid(x=>x>=-24&&x<24?84:67)
 const road=gradedRoad('bore',[point(-48,67,0),point(48,67,0)],'L4',
  {spans:[{kind:'tunnel',from:24,to:48,clearance:3},{kind:'tunnel',from:48,to:72,clearance:7}]})
 const [built]=passes(buildStructures([road],g))
 const out=render([built])
 for(let z=-4;z<=4;z++){
  for(let y=71;y<=74;y++)assert.equal(out.get(key(-1,y,z)),'minecraft:stone_bricks')
  for(let y=68;y<=74;y++)assert.equal(out.get(key(0,y,z)),air)
 }
 const leak=point(-2,74,2)
 refuses([road],replace(g,'block',leak,water),'ROAD_SEEP',leak)
 const sliver=gradedRoad('short',[point(-20,67,0),point(20,67,0)],'L4',
  {spans:[{kind:'bridge',from:3.1,to:3.2}]})
 refuses([sliver],grid(),'ROAD_STRUCTURE')
})

function crossingPair(upperY=77){
 const low=gradedRoad('low',[point(0,67,-60),point(0,67,60)],'L3')
 const high=gradedRoad('high',[point(-72,upperY,0),point(72,upperY,0)],'L4',{
  layer:1,spans:[{kind:'viaduct',from:0,to:144,pierSpacing:12}]})
 return [low,high]
}
test('R6 · all 15 lanes and verges pass beneath the Y77 viaduct, no piers over the lower road, no layer clipping',()=>{
 const [low,high]=crossingPair()
 const result=buildStructures([low,high],grid())
 const roads=passes(result)
 assert(result.piers>=6)
 const pier=works(roads[1],'pier')
 assert(pier.length&&pier.every(w=>Math.abs(w.x)>7&&w.lo===68&&w.hi===75))
 const output=render(roads)
 for(let x=-7;x<=7;x++)for(let z=-4;z<=4;z++){
  assert(output.has(key(x,67,z)))
  for(let y=68;y<=72;y++)if(Math.abs(x)<7)assert.equal(output.get(key(x,y,z)),air)
  assert.equal(output.get(key(x,76,z)),'minecraft:stone_bricks')
  assert(output.has(key(x,77,z)))
 }
 assert.deepEqual(render(passes(buildStructures([high,low],grid()))),output)
 const sub=buildStructures(crossingPair(73),grid())
 assert(sub.issues.some(i=>i.code==='ROAD_CLEARANCE'&&i.point.y===72))
 assert.equal(sub.works,0)
})

test('R5/R6 · two bridges share a reserved channel regardless of input order or a prior construction stage',()=>{
 const lake=(x,z)=>Math.abs(x)<16&&Math.abs(z)<16
 const scene=grid((x,z)=>lake(x,z)?59:64,(x,z)=>lake(x,z)?63:null)
 const high=gradedRoad('high',[point(-48,81,0),point(48,81,0)],'L4',
  {layer:1,spans:[{kind:'bridge',from:0,to:96,keepWater:true,pierSpacing:12}]})
 const low=gradedRoad('low',[point(0,69,-48),point(0,69,48)],'L4',
  {spans:[{kind:'bridge',from:0,to:96,keepWater:false,pierSpacing:12}]})
 const [prior]=passes(buildStructures([high],scene))
 const expected=render(passes(buildStructures([high,low],scene)))
 for(const roads of [[high,low],[low,high],[prior,low],[low,prior]]){
  const active=roads.includes(prior)?new Set(['low']):undefined
  const built=passes(buildStructures(roads,scene,{},active))
  assert.deepEqual(render(built),expected)
  const piers=works(built.find(r=>r.id==='low'),'pier')
  assert(piers.every(p=>Math.abs(p.z)>5))
  assert(piers.some(p=>Math.abs(p.z)===12&&p.lo===60))
 }
 const narrow=gradedRoad('narrow',[point(0,66,-48),point(0,66,48)],'L4',
  {spans:[{kind:'bridge',from:0,to:96,keepWater:false}]})
 refuses([prior,narrow],scene,'ROAD_CLEARANCE',undefined,new Set(['narrow']))
 // The column immediately below the outer parapet (z=5) is still in
 // the protected channel. A requested wet pier must shift to z=6.
 const edge=gradedRoad('edge',low.points,'L4',
  {spans:[{kind:'bridge',from:0,to:96,keepWater:false,pierSpacing:53}]})
 const [,adjusted]=passes(buildStructures([prior,edge],scene,{},new Set(['edge'])))
 assert.deepEqual([...new Set(works(adjusted,'pier').map(p=>p.z))],[6])
})

test('R6 · 60 horizontal cells for the 10-cell rise of a directional ramp, continuous landings and shared rails',()=>{
 const low=gradedRoad('low',[point(-40,67,-50),point(-40,67,50)],'L4')
 const elevated=gradedRoad('upper',[point(40,77,-50),point(40,77,50)],'L4',
  {layer:1,spans:[{kind:'viaduct',from:0,to:100,pierSpacing:16}]})
 const ramp=gradedRoad('entry',[point(-40,67,0),point(-30,67,0),point(30,77,0),point(40,77,0)],'L5',
  {connector:'ramp',direction:'forward',maxSlope:1/6,spans:[{kind:'ramp',from:0,to:80,pierSpacing:15}]})
 const q=buildStructures([low,elevated,ramp],grid())
 const output=render(passes(q))
 for(let x=-40;x<=40;x++){
  const y=67+Math.round(Math.max(0,Math.min(60,x+30))/6)
  assert(output.has(key(x,y,0)))
  for(let i=1;i<=4;i++)assert.equal(output.get(key(x,y+i,0)),air)
 }
 assert.deepEqual(render(passes(buildStructures([ramp,elevated,low],grid()))),output)
})

test('the active review can reserve very long legacy roads and pre-existing structures without modifying them',()=>{
 const long=makeRoad('old',[point(0,67,-20000),point(0,67,20000)],{width:7,clearance:4})
 const [,high]=crossingPair()
 const before=structuredClone(long)
 assert.equal(buildStructures([long],grid()).roads[0],long)
 const q=buildStructures([long,high],grid(),{},new Set(['high']))
 const [same,built]=passes(q)
 assert.equal(same,long);assert.deepEqual(long,before)
 assert(works(built,'pier').every(w=>Math.abs(w.x)>3))
 assert(q.profile.every(p=>p.roadId==='high'))
 const pier=works(built,'pier')[0]
 const newRoad=gradedRoad('add',[point(pier.x,67,-35),point(pier.x,67,35)],'L6')
 refuses([built,newRoad],grid(),'ROAD_CLEARANCE',undefined,new Set(['add']))
 const previous=structuredClone(built)
 const road=gradedRoad('add',[point(0,67,-35),point(0,67,35)],'L6')
 const good=buildStructures([built,road],grid(),{},new Set(['add']))
 passes(good);assert.equal(good.roads[0],built);assert.deepEqual(built,previous)
})

test('locked or differently layered pavement cannot disappear behind the winning junction surface',()=>{
 const old={...makeRoad('old',[point(0,67,-64),point(0,67,64)],{width:3}),locked:true}
 const active=new Set(['edit']),c=[point(-55,67,0),point(55,67,0)]
 const road=gradedRoad('edit',c,'L3'),other=gradedRoad('edit',c,'L3',{layer:1})
 const unlocked={...old,locked:false}
 refuses([old,road],grid(),'ROAD_PROTECTED',undefined,active)
 refuses([other,old],grid(),'ROAD_PROTECTED',undefined,active)
 refuses([unlocked,other],grid(),'ROAD_CLEARANCE',undefined,active)
 passes(buildStructures([unlocked,road],grid(),{},active))
 const [,high]=crossingPair()
 const q=buildStructures([old,high],grid(),{},new Set(['high']))
 assert.equal(passes(q)[0],old)
 const stations=new Map()
 for(const p of q.profile)if(!stations.has(p.along))stations.set(p.along,p)
 assert.equal([...stations.values()].filter(p=>p.support?.startsWith('桥墩')).length,q.piers)
})

test('R5 · an existing tunnel winning a merged junction still protects its roof and buried facilities',()=>{
 const g=grid(x=>Math.abs(x)<24?82:67)
 const road=gradedRoad('a',[point(-48,67,0),point(48,67,0)],'L3',
  {spans:[{kind:'tunnel',from:24,to:72}]})
 const [prior]=passes(buildStructures([road],g))
 const add=clearance=>gradedRoad('z',[point(-12,67,0),point(12,67,0)],'L6',{clearance})
 const active=new Set(['z']),spot=point(7,70,0)
 for(const cell of gradedCells([prior,add(6)]))if(cell.roadIds?.includes('z'))assert.equal(cell.roadId,'a')
 refuses([prior,add(6)],g,'ROAD_CLEARANCE',undefined,active)
 refuses([add(6),prior],g,'ROAD_CLEARANCE',undefined,active)
 refuses([prior,add(3)],replace(g,'block',spot,undefined),'ROAD_UNKNOWN',spot,active)
 refuses([prior,add(3)],replace(g,'blocked',spot,'地下管线'),'ROAD_PROTECTED',spot,active)
 refuses([prior,add(3)],replace(g,'entity',spot,'minecraft:chest'),'ROAD_ENTITY',spot,active)
})

test('do not excavate the bearing layers of an inactive street, even when its surface is clear',()=>{
 const old=makeRoad('old',[point(0,67,-40),point(0,67,40)],{width:3,foundation:0})
 const active=new Set(['bore'])
 const bore=y=>gradedRoad('bore',[point(-48,y,0),point(48,y,0)],'L4',
  {layer:-1,spans:[{kind:'tunnel',from:20,to:76}]})
 const g=y=>grid(x=>x>=-28&&x<28?67:y)
 passes(buildStructures([bore(61)],g(61)))
 refuses([old,bore(61)],g(61),'ROAD_CLEARANCE',undefined,active)
 passes(buildStructures([old,bore(59)],g(59),{},active))
})

test('a fractional change of span can nominate only one pier per spacing interval',()=>{
 const road=gradedRoad('bridge',[point(0,77,0),point(70,77,0)],'L4',
  {spans:[{kind:'viaduct',from:0,to:8.5},{kind:'viaduct',from:8.5,to:70,pierSpacing:10}]})
 const q=buildStructures([road],grid())
 const [built]=passes(q)
 const stations=[...new Set(works(built,'pier').map(w=>w.x))].sort((a,b)=>a-b)
 assert.equal(q.piers,6)
 assert.deepEqual(stations,[18,28,38,48,58,68])
})

test('R7 · cut and fill are computed per cell, respecting local allowances and the surface water boundary',()=>{
 const controls=[point(-20,67,0),point(20,67,0)]
 const ground=gradedRoad('earth',controls,'L6')
 const count=gradedCells([ground]).length
 const fill=buildStructures([ground],grid(65))
 const [built]=passes(fill)
 assert.equal(fill.fill,count*2);assert.equal(fill.cut,0)
 assert.equal(works(built,'foundation').length,count)
 assert(works(built).every(w=>w.lo===66&&w.hi===66&&w.state===rock))
 const cut=buildStructures([ground],grid(69))
 passes(cut);assert.equal(cut.cut,count*2);assert.equal(cut.fill,0)
 refuses([ground],grid(70),'ROAD_EARTHWORK')
 refuses([ground],grid(64),'ROAD_EARTHWORK')
 const limit=gradedRoad('earth',controls,'L6',{spans:[{kind:'ground',from:17,to:23,maxCut:1,maxFill:1}]})
 refuses([limit],grid(69),'ROAD_EARTHWORK')
 refuses([limit],grid(65),'ROAD_EARTHWORK')
 const at=point(0,68,2)
 refuses([ground],replace(grid(69),'block',at,water),'ROAD_SEEP',at)
 const unsupported=point(0,65,-1)
 refuses([ground],replace(grid(),'block',unsupported,air),'ROAD_SUPPORT',unsupported)
 const floating={...grid(),role:(_x,y)=>y>=62?'soil':undefined}
 const voidAt=point(0,61,0)
 refuses([ground],replace(floating,'block',voidAt,air),'ROAD_SUPPORT',voidAt)
})

test('R7 · exact mod state and continuous bearing in a v0.7 heightmap; locked terrain is never opened',()=>{
 const id='quarry:rock',axis=a=>id+'[axis='+a+']'
 const physics={support:true,blockEntity:false,attached:false,gravity:false,fluid:false,
  replaceable:false,walkThrough:false,paintable:true}
 const mod={id,properties:{axis:['x','y']},defaultState:axis('x'),blockEntity:false,physics:{[axis('x')]:physics}}
 const field=valid({kind:'terrain',id:'survey',name:'采石地层',x:-48,y:65,z:-16,width:96,depth:32,
  min:67,max:67,sourceWidth:1,sourceDepth:1,heights:new Uint16Array([0]),invert:false,
  material:axis('x'),water:false,sea:60})
 const p={...fresh(),ground:64,objects:[field],catalog:{blocks:[...baseBlocks,mod],names:{}}}
 const g=createGrid(p,area)
 const road=gradedRoad('entry',[point(-36,67,0),point(36,67,0)],'L4')
 const q=buildStructures([road],g)
 passes(q)
 assert(q.profile.every(p=>p.support.includes('连续支撑')))
 const pos=point(-9,67,4)
 refuses([road],replace(g,'block',pos,axis('y')),'ROAD_SUPPORT',pos)
 const gap=point(-9,65,4)
 refuses([road],replace(g,'block',gap,air),'ROAD_SUPPORT',gap)
 refuses([road],createGrid({...p,objects:[{...field,locked:true}]},area),'ROAD_PROTECTED')
 const bad=gradedRoad('material',road.points,'L4',{material:axis('y')})
 refuses([bad],g,'ROAD_MATERIAL')
 for(const grade of ['L4','L5']){
  const unverified=gradedRoad('unverified',road.points,grade,{lampMaterial:axis('y')})
  assert(gradedCells([unverified]).some(c=>grade==='L4'?c.lamp:c.insetLight))
  refuses([unverified],g,'ROAD_MATERIAL')
 }
 for(const role of ['rail','foundation']){
  const bridge=gradedRoad('unknown',road.points,'L4',
   {spans:[{kind:'bridge',from:10,to:62,[role]:axis('y')}]})
  refuses([bridge],g,'ROAD_MATERIAL')
 }
 const restricted={...mod,physics:{[axis('x')]:{...physics,paintable:false}}}
 refuses([road],{...g,catalog:{...p.catalog,blocks:[...baseBlocks,restricted]}},'ROAD_MATERIAL')
 const before=structuredClone(p)
 const cancel=new AbortController()
 assert.throws(()=>buildStructures([road],g,{signal:cancel.signal,onProgress(){cancel.abort()}}),{name:'AbortError'})
 assert.deepEqual(p,before)
})

test('diagonal tunnel and curved viaduct enclose every free face of the discrete footprint across negative chunks',()=>{
 for(const [kind,shape,c] of [
  ['tunnel','line',[point(-48,67,-48),point(48,67,48)]],
  ['bridge','smooth',[point(-64,76,-42),point(-8,76,-8),point(56,76,44)]]
 ]){
  const reference=gradedRoad(kind,c,'L4',{shape})
  const length=chainage(reference)
  const road=gradedRoad(kind,c,'L4',{shape,spans:[{kind,from:0,to:Math.ceil(length)}]})
  const g=kind==='tunnel'?grid((x,z)=>Math.abs(x+z)<=94?82:67):grid()
  const [out]=passes(buildStructures([road],g))
  const placed=render([out])
  const all=gradedCells([out]),occupied=new Set(all.map(p=>key(p.x,p.y,p.z)))
  let sides=0
  for(const d of all){
   if(d.along<3||d.along>length-3)continue
   for(const [a,b] of [[1,0],[0,1],[-1,0],[0,-1]]){
    if(occupied.has(key(d.x+a,d.y,d.z+b)))continue
    for(let y=d.y-1;y<=d.y+(kind==='tunnel'?d.clearance+1:1);y++){
     const k=key(d.x+a,y,d.z+b)
     assert(placed.has(k)&&placed.get(k)!==air,k+' missing protective shell')
    }
    sides++
   }
  }
  assert(sides>100)
 }
})
