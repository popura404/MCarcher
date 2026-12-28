import assert from 'node:assert/strict'
import {readFile,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {gzipSync,gunzipSync} from 'node:zlib'
import {createHash} from 'node:crypto'
import {fileURLToPath} from 'node:url'
import {resolve} from 'node:path'
import {verifyTerrainWorld} from './nature-example.mjs'
import {bundle} from '../tests/bundle.mjs'
import {planningContext} from '../tests/fixtures/planning.mjs'
import {axisState,fixtureBeam,surfaceY} from '../tests/fixtures/terrain-sources.mjs'
import {temporary} from '../world/test/fixtures.cjs'
import {readHeight} from '../world/height.cjs'
import {createFlatWorld} from '../world/new-world.cjs'
import {openWorld,blockAt} from '../world/index.cjs'

const {compileBoxes,accessRule,stateResolver,baseBlocks,previewNetwork,networkProject,buildGraph,checkRoutes,affectedEntrances,gradedRoad,gradedCells,createGrid,previewNature,natureProject,
 parseRecipe,makeBuilding,districtEntries,fresh,parseProject,serialize,initialView,design,compileWorld,createSession}=bundle(`
 export * from './src/transport/plan'
 export {baseBlocks,stateResolver} from './src/registry'
 export * from './src/transport/graph'
 export {gradedRoad,gradedCells} from './engine/graded.ts'
 export {createGrid} from './src/terrain/grid'
 export {previewNature,natureProject} from './src/terrain/plan'
 export {parseRecipe} from './src/terrain/recipes'
 export {makeBuilding} from './engine/index.ts'
 export {districtEntries} from './src/district-audit'
 export {fresh,parseProject,serialize,initialView,design} from './src/model'
 export {compileWorld} from './src/compile-worker'
 export {createSession} from './mcp/session'
 export {compileBoxes} from './src/structure'
`)
const q=(x,z,y=66)=>({x,y,z})
const area={minX:-64,maxX:63,minZ:-72,maxZ:71,minY:52,maxY:87}
const source=suffix=>readFile(new URL('../docs/examples/v0.7-'+suffix,import.meta.url))
const hash=bytes=>createHash('sha256').update(bytes).digest('hex')
const enc=project=>serialize(project,project.view??initialView())
const preview=(project,spec)=>previewNetwork(planningContext({project}),{area,...spec})
const coord=({x,y,z})=>({x,y,z})

export async function valleySite(){
 const png=await source('heightmap.png'),wet=await source('wet.png'),json=await source('recipe.json')
 const image=readHeight(png),recipe=parseRecipe(json.toString('utf8'))
 const heightmap={kind:'heightmap',baseY:52,waterY:63,recipe,
  field:{...image,sourceWidth:image.width,sourceDepth:image.depth,width:128,depth:144,
   min:0,max:255,x:-64,z:-72,invert:false,sampling:'nearest'},wet:{...readHeight(wet),sampling:'nearest'}}
 let p={...fresh('R7 · 河谷货运与步行接驳'),catalog:{blocks:[...baseBlocks,structuredClone(fixtureBeam)],names:{}}}
 const terrain=[]
 async function layer(id,spec){
  const c=await previewNature(planningContext({project:p}),{name:id,area,spec})
  assert.ok(c.ready,JSON.stringify(c.stats.problems))
  assert.equal(c.stats.skipped,0)
  p=natureProject(p,c)
  p.objects.at(-1).id=id
  terrain.push({id,writes:c.stats.changed})
 }
 await layer('river-valley',heightmap)
 const bed=createGrid(p,area)
 let wetColumns=0
 for(let z=-72;z<=71;z++)for(let x=-64;x<=63;x++){
  const y=surfaceY(Math.floor(x/2),Math.floor(z/3))
  const c=bed.column(x,z)
  assert.equal(c.ground,y)
  assert.equal(c.depth,Math.max(0,63-y))
  if(c.water!==null)wetColumns++
 }
 await layer('landing',{kind:'brush',mode:'flatten',targetY:66,hardness:1,shape:'square',radius:12,path:[{x:-43,z:59},{x:43,z:59}]})
 await layer('beam',{kind:'brush',mode:'paint',thickness:4,offset:1,
  material:[{state:axisState('y'),weight:1}],hardness:1,shape:'square',radius:6,path:[{x:-3,z:38},{x:3,z:38}]})
 const home=makeBuilding('home',10,66,54,{style:'residential',rotation:180,width:17,depth:15,floors:2})
 const cargo=makeBuilding('warehouse',-43,66,54,{style:'warehouse',rotation:180,width:25,depth:15,floors:2})
 p.objects.push(home,cargo)
 const entrance=b=>{
  const doors=districtEntries(b),{door}=doors[Math.floor(doors.length/2)]
  return {...door,y:b.y}
 }
 const house=entrance(home),gate=entrance(cargo)
 const east=q(48,38),west=q(-48,38),park=q(-30,24,65)
 const roads=[
  {id:'avenue',grade:'L4',controls:[west,east],ends:['external','external'],
   options:{crossings:[{id:'zebra',...q(house.x,38),width:3}],lamps:false}},
  {id:'loading',grade:'L5',controls:[q(gate.x,38),q(gate.x,46,66)],ends:['end','end'],options:{lamps:false}},
  {id:'foyer',grade:'L7',controls:[q(house.x,48,66),q(house.x,38),q(house.x,24,65)],ends:['end','end']},
  {id:'riverside',grade:'L7',controls:[q(-52,24,65),q(52,24,65)],ends:['reserve','reserve']}
 ]
 const routes=[
  {id:'warehouse',mode:'freight',from:east,to:gate,fromRoad:'avenue',toRoad:'loading',building:cargo.id},
  {id:'park',mode:'walk',from:house,to:park,building:home.id,fromRoad:'foyer',toRoad:'riverside'}
 ]
 return {project:p,roads,routes,terrain:{heightmap:hash(png),wet:hash(wet),recipe:hash(json),layers:recipe.layers.length,
  columns:128*144,wetColumns,operations:terrain}}
}

async function history(root,p,removed,locked,spec){
 const initial=enc(p)
 await writeFile(join(root,'input.mcs'),gzipSync(initial),{flag:'wx'})
 const session=await createSession({root,project:'input.mcs',enabled:[]})
 const signal=new AbortController().signal
 try{
  let {revision}=await session.call('studio_status',{},signal)
  async function call(name,params){
   const result=await session.call(name,{revision,...params},signal)
   revision=result.revision
   return result
  }
  async function snapshot(name,expected){
   const path=name+'.mcs'
   await call('save_project',{path})
   const actual=parseProject(gunzipSync(await readFile(join(root,path))).toString('utf8'))
   assert.deepEqual(JSON.parse(enc(actual)),JSON.parse(enc(expected)))
   assert.deepEqual(actual.objects.find(o=>o.id===locked.id),locked)
   return actual
  }
  await assert.rejects(call('manage_design',{action:'remove',ids:[locked.id]}),/锁定|locked/i)
  await assert.rejects(call('manage_design',{action:'remove',ids:['foyer']}),/试算|road|network/i)
  const proposed=await call('preview_network',{spec:{area,...spec}})
  assert.equal(proposed.ready,true)
  assert.ok(proposed.changes[0].entrances.includes('home'))
  const applied=await call('apply_network',{networkId:proposed.networkId,confirm:true})
  assert.deepEqual(applied.removed,['foyer'])
  await snapshot('removed',removed)
  await call('manage_design',{action:'undo'})
  await snapshot('undo',p)
  await call('manage_design',{action:'redo'})
  await snapshot('redo',removed)
  await call('manage_design',{action:'undo'})
  const restored=await snapshot('restored',p)
  assert.equal(enc(restored),initial)
  return restored
 }finally{await session.close()}
}

async function compiled(root,folder,p){
 assert.equal(p.world,undefined)
 const params={items:p.objects,zones:p.zones,flat:p.ground,catalog:p.catalog.blocks,name:p.name}
 const plan=await compileWorld(params)
 assert.deepEqual(plan.problems,[])
 assert.deepEqual(plan.modIds,[fixtureBeam.id])
 const target=await createFlatWorld({parent:root,folder,name:p.name,ground:p.ground,spawn:{x:0,z:58},spawnRadius:0,
  patch:plan.patches,modBlocks:p.catalog.blocks})
 const terrain=createGrid(p,area),states=new Map(),canonical=stateResolver(p.catalog.blocks)
 design(p.objects.filter(o=>o.kind!=='terrain'),(x,y,z,s)=>states.set([x,y,z].join(),canonical(s)),area)
 const result=await verifyTerrainWorld(target.path,area,{
  block:(x,y,z)=>states.get([x,y,z].join())??terrain.block(x,y,z),biome:terrain.biome
 })
 const world=await openWorld(target.path)
 try{
  const c=await world.getChunk(0,2,true)
  assert.equal(blockAt(c,0,65,38),axisState('y'))
  assert.equal(blockAt(c,0,66,38),canonical(states.get('0,66,38')))
 }finally{await world.close()}
 return {...result,patches:plan.patches.map(data=>hash(gunzipSync(data))),writes:plan.count,designCells:states.size}
}

function graphOf(p){return buildGraph(p.objects.filter(o=>o.kind==='road'&&!o.hidden))}
function directedCheck(p,routes,graph=graphOf(p)){
 return checkRoutes(p,createGrid(p,area),routes,structuredClone(graph))
}
function pathSummary(r){
 assert.equal(r.reachable,true,JSON.stringify(r.issues))
 assert.equal(r.length,r.path.length-1)
 for(let i=1;i<r.path.length;i++){
  const a=r.path[i-1],b=r.path[i]
  assert.equal(Math.abs(a.x-b.x)+Math.abs(a.z-b.z),1)
  assert.ok(Math.abs(a.y-b.y)<=1)
 }
 return {id:r.id,mode:r.mode,roads:r.roads,length:r.length,first:r.path[0],last:r.path.at(-1),sha256:hash(JSON.stringify(r.path))}
}

export async function valleyReport(){
 const {project:p,roads,routes,terrain}=await valleySite()
 const protectedObject=p.objects.find(o=>o.id==='warehouse')
 protectedObject.locked=true
 const locked=structuredClone(protectedObject)
 const before=enc(p)
 const c=await preview(p,{roads,routes})
 assert.equal(c.ready,true,JSON.stringify(c.issues))
 assert.equal(c.access.passed,2)
 const accepted=networkProject(p,structuredClone(c))
 assert.equal(enc(p),before)
 const routeData=c.routes.map(pathSummary)
 assert.ok(c.routes[0].roads.includes('loading'))
 const crossing=c.routes[1].path.find(q=>q.z===38)
 assert.ok(crossing&&Math.abs(crossing.x-18)<=1)
 const obstacle=compileBoxes('blocked',q(0,0,0),'过街上方障碍',[[17,68,38,19,68,38,'minecraft:bricks']],
  {cells:0,writes:0,volume:0})
 const obstructed=directedCheck({...accepted,objects:[...accepted.objects,obstacle]},[routes[1]])[0]
 assert.equal(obstructed.reachable,false)
 assert.equal(obstructed.issues[0].code,'CLEARANCE')
 const blocked=obstructed.issues[0].point
 assert.ok(blocked.x>=17&&blocked.x<=19&&blocked.z===38&&blocked.y===68)
 const unknown=structuredClone(p)
 delete unknown.catalog.blocks.find(b=>b.id===fixtureBeam.id).physics
 const src=enc(unknown)
 const rejected=await preview(unknown,{roads,routes})
 assert.equal(rejected.ready,false)
 const failure=rejected.issues.find(i=>i.code==='ROAD_SUPPORT')
 assert.ok(failure&&failure.roadId==='avenue')
 assert.equal(createGrid(unknown,area).block(failure.point.x,failure.point.y,failure.point.z),axisState('y'))
 assert.equal(rejected.routes.find(r=>r.id==='warehouse').reachable,false)
 assert.equal(rejected.routes.find(r=>r.id==='park').reachable,true)
 assert.throws(()=>networkProject(unknown,rejected),/试算|复核/)
 assert.equal(enc(unknown),src)
 const denied=directedCheck({...accepted,catalog:unknown.catalog},routes)
 assert.equal(denied[0].issues[0].code,'UNKNOWN_SUPPORT')

 const regrade=await preview(accepted,{roads:[{id:'avenue',replace:true,grade:'L3'}],routes})
 assert.equal(regrade.ready,true,JSON.stringify(regrade.issues))
 const change=regrade.changes[0]
 assert.deepEqual([change.from,change.to,change.before,change.after],['L4','L3',9,15])
 assert.deepEqual(change.entrances.slice().sort(),['home','warehouse'])
 const changed=parseProject(enc(networkProject(accepted,structuredClone(regrade))))
 const graph=graphOf(changed)
 assert.deepEqual(graph,regrade.graph)
 const paths=directedCheck(changed,routes,graph)
 assert.deepEqual(paths,regrade.routes)
 const id=changed.objects.find(o=>o.id==='avenue')
 assert.deepEqual(id.network.ports,accepted.objects.find(o=>o.id==='avenue').network.ports)
 assert.deepEqual(id.network.crossings,accepted.objects.find(o=>o.id==='avenue').network.crossings)
 const barrier=await preview(changed,{roads:[{id:'avenue',replace:true,grade:'L3',options:{crossings:[]}}],routes})
 assert.equal(barrier.ready,false)
 assert.equal(barrier.routes.find(r=>r.id==='park').reachable,false)
 assert.ok(barrier.changes[0].invalidated.includes('zebra'))
 const site=createGrid(changed,area)
 assert.deepEqual(affectedEntrances(changed,site,['loading'],routes),['warehouse'])
 assert.deepEqual(affectedEntrances(changed,site,['foyer'],routes),['home'])
 assert.deepEqual(affectedEntrances(changed,site,['riverside'],routes),['home'])
 const spec={remove:['foyer'],routes:routes.map(r=>({...r,required:false}))}
 const del=await preview(changed,spec)
 assert.equal(del.ready,true,JSON.stringify(del.issues))
 assert.equal(del.routes[0].reachable,true)
 assert.equal(del.routes[1].reachable,false)
 assert.equal(del.changes[0].entrances.includes('home'),true)
 const removed=networkProject(changed,del)
 const tmp=await temporary()
 try{
  const original=await compiled(tmp.dir,'before',changed)
  const restored=await history(tmp.dir,changed,removed,locked,spec)
  for(const state of [p,accepted,changed,removed,restored]){
   assert.deepEqual(state.objects.find(o=>o.id===locked.id),locked)
   assert.equal(state.world,undefined)
  }
  assert.deepEqual(graphOf(restored),graph)
  assert.deepEqual(directedCheck(restored,routes),paths)
  const readback=await compiled(tmp.dir,'after',restored)
  assert.deepEqual(readback,original)
  return {area,terrain,network:{nodes:graph.nodes.length,directedEdges:graph.edges.length,cut:c.cut,fill:c.fill,works:c.works,
    checkedEntrances:c.access.passed,routes:routeData,crossing,afterRegrade:paths.map(pathSummary)},
   unsupported:{structure:failure,route:denied[0].issues[0]},
   blockedCrossing:obstructed.issues[0],removedCrossing:barrier.routes[1].issues[0],regrade:change,removal:del.changes[0],lostRoute:del.routes[1].issues[0],
   history:{actions:['preview_network','apply_network','undo','redo','undo'],unchanged:locked.id,
    projectSha256:hash(enc(restored)),graphSha256:hash(JSON.stringify(graph)),projectDifferences:0,graphDifferences:0,routeDifferences:0},
   world:{...readback,copiesChecked:2}}
 }finally{await tmp.cleanup()}
}

const street=(id,ps,grade='L4',opts={})=>gradedRoad(id,ps,grade,{lamps:false,...opts})
const point=(x,z)=>q(x,z,64)
function trip(from,to,mode='vehicle'){return {id:'journey',mode,from,to}}
function on(roads,routes,ground=64){
 const p={...fresh(),objects:roads,ground}
 const region={...area,minX:-128,maxX:127,minZ:-128,maxZ:127}
 return checkRoutes(p,createGrid(p,region),routes)
}
function matrix(){
 const labels=['L1','L2','L3','L4','L5','L6','L7']
 const data=[]
 for(const from of labels)for(const to of labels){
  const rule=accessRule(from,to)
  const a=point(-36,0),b=point(0,36),o=point(0,0)
  const pair=[street('a',[a,o],from),street('b',[o,b],to)]
  const [check]=on(pair,[trip(a,b)])
  assert.equal(check.reachable,rule==='junction')
  const row={from,to,rule,ordinaryVehicle:check.reachable}
  if(rule==='ramp'){
   const u=point(-20,0),v=point(0,20)
   const connection=[street('a',[a,u],from),street('b',[v,b],to),street('r',[u,v],'L3',{connector:'ramp',direction:'forward'})]
   const [forward,reverse]=on(connection,[trip(a,b),trip(b,a)])
   assert.equal(forward.reachable,true)
   assert.equal(reverse.reachable,false)
   row.rampLength=forward.length
   row.reverse=reverse.reachable
  }else if(rule==='walk'){
   const walk=gradedCells(pair).filter(c=>['sidewalk','shared','path'].includes(c.kind))
   const u=walk.find(c=>c.x===-31&&c.z>=0),v=walk.find(c=>c.z===31&&c.x<=0)
   const [actual]=on(pair,[trip(coord(u),coord(v),'walk')])
   assert.equal(actual.reachable,true)
   row.walkLength=actual.length
  }
  data.push(row)
 }
 return data
}
function junctions(){
 const o=point(0,0),w=point(-44,0),e=point(44,0),n=point(0,-44),s=point(0,44)
 const ne=point(34,-34),nw=point(-34,-34),se=point(34,34)
 const data=[]
 for(const [kind,lines,tips] of [
  ['T',[[w,e],[o,n]],[w,e,n]],['cross',[[w,e],[n,s]],[w,e,n,s]],
  ['Y',[[w,o],[ne,o],[se,o]],[w,ne,se]],['skew',[[w,e],[nw,se]],[w,e,nw,se]],
  ['multi',[[w,e],[n,s],[ne,o]],[w,e,n,s,ne]],
  ['roundabout',[e,s,w,n].map(p=>[point(p.x/2,p.z/2),p]),[e,s,w,n]]
 ]){
  const roads=lines.map((line,i)=>street('arm'+i,line,'L4',{lamps:true,lampSpacing:5}))
  if(kind==='roundabout')roads.push(street('ring',[o,point(22,0)],'L4',{shape:'roundabout',direction:'forward'}))
  const graph=buildGraph(roads),nodes=graph.nodes.filter(j=>j.kind===kind)
  const requests=tips.flatMap(u=>tips.filter(v=>v!==u).map(v=>trip(u,v)))
  const routes=on(roads,requests),cells=gradedCells(roads)
  for(const r of routes)pathSummary(r)
  const lamps=cells.filter(c=>c.lamp)
  const illegal=lamps.filter(c=>c.kind==='lane'||c.junction)
  assert.equal(illegal.length,0)
  assert.equal(nodes.length,kind==='roundabout'?4:1)
  data.push({kind,nodes,legalTurns:requests.length,reachable:routes.filter(r=>r.reachable).length,
   shortest:Math.min(...routes.map(r=>r.length)),longest:Math.max(...routes.map(r=>r.length)),
   lamps:lamps.length,insetLights:cells.filter(c=>c.insetLight).length,lampsOnLanesOrJunctions:illegal.length})
 }
 const through=street('main',[w,e],'L4',{turns:[{at:o,to:'branch',allow:false}]})
 const [banned,reverse]=on([through,street('branch',[n,s])],[trip(w,n),trip(n,w)])
 assert.equal(banned.reachable,false)
 assert.equal(reverse.reachable,true)
 return {junctions:data,forbiddenTurn:banned.issues[0],reverseAllowed:reverse.reachable}
}
async function terminals(){
 const results=[]
 for(const type of ['circle','tee','end']){
  const p=fresh()
  p.zones=[{...area,minX:0,maxX:0,minZ:6,maxZ:6,name:'回车区障碍',id:'zone'}]
  const draft={id:'tip',grade:'L5',controls:[point(-42,0),point(0,0)],ends:['external',type]}
  const spec={roads:[draft]}
  const unrestricted=await preview(fresh(),spec)
  const blocked=await preview(p,spec)
  assert.equal(unrestricted.ready,true)
  assert.equal(blocked.ready,type==='end')
  assert.equal(p.objects.length,0)
  if(!blocked.ready){
   assert.equal(blocked.issues[0].code,'ROAD_PROTECTED')
   assert.throws(()=>networkProject(p,blocked))
  }
  results.push({type,clear:unrestricted.ready,restricted:blocked.ready,
   ...(blocked.ready?{}:{reason:blocked.issues[0]})})
 }
 return results
}
function levels(){
 const w=q(-86,0,67),e=q(86,0,67),n=q(0,-64,77),s=q(0,64,77)
 const low=street('low',[w,e]),high=street('high',[n,s],'L4',{layer:1,spans:[{from:0,to:128,kind:'viaduct'}]})
 const ramp=street('ramp',[q(-68,0,67),q(-68,16,67),q(-8,16,77),q(0,16,77)],'L4',
  {connector:'ramp',maxSlope:1/6,direction:'forward',spans:[{from:0,to:84,kind:'ramp'}]})
 ramp.network.ports[1].layer=1
 const routes=[trip(w,e),trip(n,s),trip(w,n),trip(n,w)]
 const before=on([low,high],routes,67),after=on([low,high,ramp],routes,67)
 assert.deepEqual(before.map(r=>r.reachable),[true,true,false,false])
 assert.deepEqual(after.map(r=>r.reachable),[true,true,true,false])
 const short=street('short',[q(0,0,67),q(59,0,77)],'L4',{connector:'ramp',maxSlope:1/6})
 const issue=buildGraph([short]).issues.find(i=>i.code==='RAMP_SLOPE')
 assert.equal(issue.shortfall,1)
 return {levels:[67,77],maxSlope:ramp.network.maxSlope,slopedRun:60,rampWithLandings:84,off:before.map(r=>r.reachable),
  on:after.map(r=>r.reachable),ascending:pathSummary(after[2]),reverse:after[3].issues[0],short:issue}
}

export async function junctionReport(){
 const R3={matrix:matrix(),...junctions(),terminals:await terminals()},R6=levels(),R7=await valleyReport()
 const R4={path:R7.network.routes[1],crossing:R7.network.crossing,blocked:R7.blockedCrossing,removed:R7.removedCrossing}
 return {version:'0.8.0',R3,R4,R6,R7}
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const report=await junctionReport()
 const dest=new URL('../docs/verification/v0.8-junctions.json',import.meta.url)
 await writeFile(dest,JSON.stringify(report,null,2)+'\n')
 console.log('路网已核验，接入组合',report.R3.matrix.length,'两次独立世界方块数',report.R7.world.cells*2)
}
