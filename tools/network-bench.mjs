// Run with node tools/network-bench.mjs. stdout is a complete JSON report.
// Each combination has a fresh child process. The only input file besides
// source and build dependencies is the published crossing and its evidence.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {existsSync,readFileSync,writeFileSync} from 'node:fs'
import os from 'node:os'
import {spawnSync} from 'node:child_process'
import {Worker as Thread,isMainThread,parentPort,workerData} from 'node:worker_threads'
import {runInThisContext} from 'node:vm'
import {fileURLToPath} from 'node:url'
import {gunzipSync} from 'node:zlib'

const root=fileURLToPath(new URL('../',import.meta.url))
const version=JSON.parse(readFileSync(new URL('../package.json',import.meta.url),'utf8')).version
const series=version.split('.').slice(0,2).join('.')
const runs=20,round=x=>Math.round(x*100)/100
const sum=data=>createHash('sha256').update(data).digest('hex')
const digest=data=>sum(JSON.stringify(data))
const q=(x,z,y=64)=>({x,y,z})
const cases=['sevenGrades','crossing']
const modes=['algorithm','planningWorker']

function sevenGrades({fresh,makeBuilding,listStyles}){
 // Match the auto-network fixture in tests/transport-plan.test.mjs (R7).
 const project=fresh()
 project.objects.push(makeBuilding('factory',18,64,120,{style:'warehouse',rotation:180,width:25,depth:17,floors:2}),
  {...makeBuilding('home',-59,64,100,{style:'residential',rotation:180,width:21,depth:13,floors:3}),locked:true})
 const [one]=listStyles(project)
 const grades=Object.fromEntries(Array.from({length:7},(_,i)=>['L'+(i+1),{}]))
 grades.L3={style:{id:one.id,revision:one.revision}}
 const targets=[{...q(30,118),kind:'freight',building:'factory'},{...q(-48,90),kind:'home',building:'home'},
  {...q(94,122),kind:'park'},{...q(0,102),kind:'village'}]
 const area={minX:-160,maxX:159,minZ:-80,maxZ:159,minY:32,maxY:150}
 const auto={connections:[q(-130,0),q(130,0)],grades,targets,seed:1997,rampDirection:'forward'}
 return {project,spec:{area,auto}}
}

function crossing({parseProject}){
 const bytes=readFileSync(new URL('../docs/examples/v0.8-crossing.mcs',import.meta.url))
 const evidence=JSON.parse(readFileSync(new URL('../docs/verification/v0.8-crossing.json',import.meta.url),'utf8'))
 assert.equal(sum(bytes),evidence.project.sha256)
 const project=parseProject(gunzipSync(bytes).toString('utf8'))
 assert(!project.world)
 const from=q(-36,-18,67),to=q(-8,70,77)
 const route=(id,from,to,fromRoad,toRoad=fromRoad)=>({id,mode:'vehicle',from,to,fromRoad,toRoad})
 const routes=[
  route('west-east',q(-132,-18,67),q(132,-18,67),'lanjiang'),
  route('north-south',q(-8,-70,77),to,'eastbank'),
  route('entry',from,to,'lanjiang','eastbank'),
  {...route('backwards',to,from,'eastbank','lanjiang'),required:false}
 ]
 return {project,spec:{area:evidence.area,routes},evidence}
}

function inspect({project,evidence},api,c){
 assert.equal(c.issues.filter(i=>i.level==='error').length,0,JSON.stringify(c.issues))
 let roads=c.roads
 if(evidence){
  // A read-only inspection has no transaction to apply.
  assert(!c.ready&&c.batches.length===0&&c.roads.length===0)
  roads=project.objects.filter(o=>o.kind==='road')
  assert.deepEqual(c.graph,evidence.review.graph)
  for(const k of ['cut','fill','piers','works'])assert.equal(c[k],evidence.review[k],k)
  assert.deepEqual(c.routes.map(r=>r.reachable),[true,true,true,false])
  assert.equal(c.routes[3].issues[0].code,'ROAD_DIRECTION')
  assert(c.profile.some(p=>p.support?.startsWith('桥墩')))
  assert(c.profile.some(p=>p.support?.startsWith('桥台')))
  assert(c.profile.some(p=>p.support?.startsWith('隧道底板')))
 }else{
  assert(c.ready&&c.routes.every(r=>r.reachable&&r.path.length>1))
  assert.equal(new Set(roads.map(r=>r.network.grade)).size,7)
  const gate=c.routes.find(r=>r.id==='gate-0')
  assert.deepEqual(gate.roads.map(id=>roads.find(r=>r.id===id).network.grade),['L1','L3','L2','L3','L4','L5'])
  assert.deepEqual(c.routes.find(r=>r.id==='walk-1').path.at(-1),q(94,122))
  const after=api.networkProject(project,c)
  assert.equal(after.objects[1],project.objects[1])
  assert.equal(after.objects.length,project.objects.length+roads.length)
 }
 const works=roads.flatMap(r=>r.network.works)
 assert.equal(works.length,c.works)
 const active=works.reduce((n,w)=>n+w.hi-w.lo+1,0)
 return {algorithm:c.algorithm,roads:roads.length,grades:[...new Set(roads.map(r=>r.network.grade))].sort(),
  nodes:c.graph.nodes.length,edges:c.graph.edges.length,profile:c.profile.length,piers:c.piers,workIntervals:c.works,
  structuralVoxels:active,cut:c.cut,fill:c.fill,alternatives:c.alternatives.length,batches:c.batches.length,
  writes:c.batches.reduce((n,b)=>n+b.writes,0),
  routes:c.routes.map(r=>({id:r.id,mode:r.mode,length:r.length,reachable:r.reachable,issues:r.issues.map(i=>i.code)}))}
}

// Use the production planning client and worker. Only the two browser
// message ports are replaced. Build directly from source to avoid a stale
// dist/ bundle. As on the desktop, a network request starts a new worker.
async function installWorker(){
 const {buildSync}=await import('esbuild')
 const wasm=root+'dist/mesh.wasm'
 const bytes=existsSync(wasm)?readFileSync(wasm).toString('base64'):''
 const result=buildSync({absWorkingDir:root,entryPoints:['src/planning/worker.ts'],write:false,
  bundle:true,loader:{'.md':'text'},platform:'browser',format:'iife',target:'chrome130',
  minify:true,define:{MCARCHER_RENDERER:'true',WASM_BYTES:JSON.stringify(bytes)},legalComments:'eof'})
 const code=result.outputFiles[0].text
 let current
 globalThis.Worker=class {
  constructor(path){
   assert.equal(path,'planning/worker.js')
   this.thread=new Thread(new URL(import.meta.url),{workerData:{code}})
   this.results=0
   this.thread.on('message',data=>{
    if(data.kind==='network')this.results++
    this.onmessage({data})
   })
   this.thread.on('error',e=>this.onerror({message:e.message,preventDefault(){}}))
   current=this
  }
  postMessage(data,buffers){this.thread.postMessage(data,buffers)}
  terminate(){this.stopped=this.thread.terminate().then(()=>performance.now())}
 }
 return ()=>current
}

const phaseNames={
 '核对控制点与横断面':'prepare','比较直达、绕行、桥跨和隧道':'corridors',
 '连接厂门、住宅和步行目标':'connect','复核分层接点与接入规则':'topology',
 '核对桥台、洞口与地下风险':'structures','逐格检查车行与步行':'routes',
 '核算预估格与试写次数':'batches','路网复核完成':'transfer'
}
function stats(times,raw=false){
 const [cold,...v]=times
 assert.equal(v.length,runs)
 v.sort((a,b)=>a-b)
 return {cold:round(cold),p50:round((v[9]+v[10])/2),p95:round(v[18]),max:round(v[19]),
  ...(raw?{warm:times.slice(1).map(round)}:{})}
}

async function measure(name,mode){
 const {bundle}=await import('../tests/bundle.mjs')
 const api=bundle(`
  export {fresh,parseProject} from './src/model'
  export {makeBuilding} from './engine/model.ts'
  export {listStyles} from './src/styles/presets'
  export {previewNetwork,networkProject} from './src/transport/plan'
  export {networkInWorker} from './src/planning/client'
  export {SceneIndex} from './src/spatial'
 `)
 const fixture=name==='sevenGrades'?sevenGrades(api):crossing(api)
 const {project,spec,evidence}=fixture
 const source=digest({project,spec})
 const worker=mode==='planningWorker'?await installWorker():undefined
 const context={project,index:new api.SceneIndex(project.objects),restore(){},
  readChunks:async()=>{throw Error('Offline network fixtures cannot request chunks')}}
 const run=options=>worker?api.networkInWorker(context,spec,options):api.previewNetwork(context,spec,options)
 const baseline=process.memoryUsage.rss()
 const elapsed=[],breakdown=[]
 let result,hash,cancel

 async function sample(interrupt=false){
  const controller=new AbortController()
  let phase='start',sent,trigger,aborted
  const timing={}
  const start=performance.now()
  let last=start
  function advance(next){
   const now=performance.now()
   timing[phase]=(timing[phase]??0)+now-last
   last=now;phase=next
  }
  function onProgress(stage,done,total){
   const next=phaseNames[stage]
   if(next&&next!==phase)advance(next)
   if(interrupt&&!sent&&phase==='structures'&&stage==='检查路基、净空和挖填'&&done>=2048){
    trigger={stage,done,total}
    sent=performance.now()
    controller.abort()
   }
  }
  let c
  try{c=await run({onProgress,signal:controller.signal})}
  catch(e){if(!interrupt||e.name!=='AbortError')throw e;aborted=e.name}
  const end=performance.now()
  timing[phase]=(timing[phase]??0)+end-last
  const io=worker?.()
  if(io)assert(io.stopped,'network worker was not terminated')
  const stopped=await io?.stopped
  if(interrupt){
   assert(sent&&aborted&&!c,'the interrupted preview must not be returned')
   if(io)assert.equal(io.results,0)
   const latency=Math.max(end,stopped??end)-sent
   assert(latency<1000,'cancellation exceeded one second')
   cancel={trigger,requestedAfterMs:round(sent-start),rejectMs:round(end-sent),
    ...(io?{threadExitedMs:round(stopped-sent),workerResults:io.results}:{}),
    latencyMs:round(latency),rejection:aborted,acceptedResults:0}
  }else{
   if(io)assert.equal(io.results,1)
   elapsed.push(end-start)
   breakdown.push(timing)
   const signature=digest(c)
   if(!hash){result=inspect(fixture,api,c);hash=signature}
   else assert.equal(signature,hash,'preview changed between runs')
  }
  assert.equal(digest({project,spec}),source,'input mutated')
 }
 for(let i=0;i<=runs;i++)await sample()
 await sample(true)
 // Verify a complete successful retry after cancellation. It is not part
 // of the 20 warm samples or their arithmetic.
 await sample()
 const retryMs=round(elapsed.pop());breakdown.pop()
 const keys=[...new Set(breakdown.flatMap(Object.keys))]
 const phases=Object.fromEntries(keys.map(k=>[k,stats(breakdown.map(t=>t[k]??0))]))
 return {area:spec.area,...(evidence?{archiveSHA256:evidence.project.sha256}:{}),
  result,sourceSHA256:source,reviewSHA256:hash,
  timings:{elapsedMs:stats(elapsed,true),phasesMs:phases,baseRssMiB:round(baseline/2**20),
   peakRssMiB:round(process.resourceUsage().maxRSS/1024),cancel:{...cancel,retryMs},
   matchingPreviews:runs+2,inputUnchanged:true}}
}

// Check the actual reopened scene independently of the structure planner.
// Run outside all measurement processes so a dense reference cannot push
// up their memory figures or introduce a hidden warm-up.
async function inspectSupports(crossingSummary){
 const {bundle}=await import('../tests/bundle.mjs')
 const {crossingReference}=await import('./crossing-example.mjs')
 const api=bundle(`
  export {parseProject} from './src/model'
  export {materialResolver} from './src/terrain/properties'
  export {createGrid} from './src/terrain/grid'
  export {gradedCells} from './engine/graded'
 `)
 const {project,evidence}=crossing(api)
 assert.equal(crossingSummary.archiveSHA256,evidence.project.sha256)
 const {block}=crossingReference(project),resolve=api.materialResolver(project.catalog?.blocks)
 const terrain=api.createGrid({...project,objects:project.objects.filter(o=>o.kind==='terrain')},evidence.area)
 const roads=project.objects.filter(o=>o.kind==='road')
 const locations=new Set(),columns={}
 let samples=0,joins=0,dry=0,clearance=0
 for(const road of roads)for(const w of road.network.works){
  const {x,z,lo,hi,role}=w
  columns[role]=(columns[role]??0)+1
  for(let y=lo;y<=hi;y++){
   const k=[x,y,z].join()
   assert(!locations.has(k),'重叠结构 '+k)
   locations.add(k)
   assert.equal(block(x,y,z),resolve(w.state).state,'结构材料与最终工程不符 '+k)
  }
  if(['abutment','pier','tunnel-floor','foundation'].includes(role)){
   for(const y of [lo-1,lo-2]){
    const m=resolve(block(x,y,z))
    assert(m.support&&!m.gravity&&!m.fluid&&!m.blockEntity,'承重不连续 '+[x,y,z])
    samples++
   }
  }
  if(role==='abutment'||role==='pier'){
   assert.equal(terrain.column(x,z).water,null,'桥台或桥墩侵入保留水面')
   dry++
   assert(resolve(block(x,hi+1,z)).support,'桥墩顶部缺少梁板')
   joins++
  }
 }
 for(const c of api.gradedCells(roads))for(let y=c.y;y<=c.y+Math.max(c.clearance,c.lamp?5:0);y++){
  assert(!locations.has([c.x,y,c.z].join()),'结构侵入路面或净空 '+[c.x,y,c.z])
  clearance++
 }
 assert.equal(locations.size,crossingSummary.result.structuralVoxels)
 assert(dry&&joins&&samples&&columns.pier&&columns.abutment&&columns['tunnel-floor'])
 return {columns,structuralVoxels:locations.size,twoLayerBearingSamples:samples,
  dryBearingColumns:dry,beamContacts:joins,pavementAndHeadroomCells:clearance,
  overlaps:0,intrusions:0,materialDifferences:0,unsupported:0}
}

async function benchmark(){
 const cpu=os.cpus()
 const report={version,command:'node tools/network-bench.mjs',utc:new Date().toISOString(),
  environment:{node:process.version,os:os.type()+' '+os.release(),arch:os.arch(),cpu:cpu[0].model.trim(),
   logicalProcessors:cpu.length,ramGiB:round(os.totalmem()/2**30)},
  seed:1997,coldRuns:1,warmRuns:runs,cancelRuns:1,retries:1,
  method:[
   '每个场景和执行方式使用独立 Node 进程。加载工程和构建代码后首次试算为冷运行，同进程再运行 20 次。',
   'algorithm 直接调用 previewNetwork。planningWorker 使用 networkInWorker 和实际规划 Worker，以 Node 线程适配浏览器消息端口，每次新建线程，包含启动和传输。均不计桌面绘制、磁盘和验证断言。',
   '阶段按调用端收到的进度消息分界，start 到首条进度，transfer 从最后进度到收到结果。routes 含入口复核。',
   '单位毫秒。热运行 P50 取排序后第 10、11 项均值，P95 取第 19 项。RSS 峰值取子进程生命周期的操作系统高水位，含初始化、线程及校验。',
   '取消发生在最终路基检查中，延迟取调用方拒绝和线程退出的较晚值。取消和后续重试不计入冷热统计。',
   '完整复核结果、输入工程和参数逐次比较 SHA-256。只读山水巡检包含一次预期不通的逆行检查，不生成施工批次。'
  ],scenarios:{}}
 for(const name of cases){
  let info
  for(const mode of modes){
   const child=spawnSync(process.execPath,[fileURLToPath(import.meta.url),'--case',name,mode],
    {cwd:root,encoding:'utf8',windowsHide:true})
   if(child.status!==0)throw child.error??Error(child.stderr)
   const {timings,...summary}=JSON.parse(child.stdout)
   if(info)assert.deepEqual(summary,info,'worker and synchronous preview disagree')
   else{info=summary;report.scenarios[name]={...summary}}
   report.scenarios[name][mode]=timings
  }
 }
 report.scenarios.crossing.supportAudit=await inspectSupports(report.scenarios.crossing)
 return report
}

if(!isMainThread){
 globalThis.self=globalThis
 globalThis.postMessage=data=>parentPort.postMessage(data)
 runInThisContext(workerData.code,{filename:'planning/worker.js'})
 parentPort.on('message',data=>self.onmessage({data}))
}else if(process.argv[2]==='--case'){
 const [, , ,name,mode]=process.argv
 assert(cases.includes(name)&&modes.includes(mode))
 console.log(JSON.stringify(await measure(name,mode)))
}else{
 assert(!process.argv[2]||process.argv[2]==='--record')
 const text=JSON.stringify(await benchmark(),null,2)+'\n'
 if(process.argv[2]==='--record')
  writeFileSync(new URL('../docs/verification/v'+series+'-network-perf.json',import.meta.url),text,{flag:'wx'})
 process.stdout.write(text)
}
