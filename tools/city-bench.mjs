// node tools/city-bench.mjs .qa/city-perf [--runs 20] [--cases C1,C3,C7]
// One fresh process per case. The project snapshots and evidence are read
// only. No world connection, simulated planner or prebuilt desktop bundle.
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {existsSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs'
import os from 'node:os'
import {join,resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {parseArgs} from 'node:util'
import {runInThisContext} from 'node:vm'
import {isMainThread,parentPort,Worker as Thread,workerData} from 'node:worker_threads'
import {gunzipSync} from 'node:zlib'

const root=fileURLToPath(new URL('../',import.meta.url))
const script=fileURLToPath(import.meta.url)
const scenarios=['C1','C3','C7']
const round=n=>Math.round(n*100)/100
const sha=data=>createHash('sha256').update(data).digest('hex')

// Include all comparison rasters, sparse layers and the progress mask in
// the signature without materialising millions of numbered JSON properties.
function digest(value){
 const hash=createHash('sha256')
 let i=0
 const metadata=JSON.stringify(value,(_,v)=>{
  if(!ArrayBuffer.isView(v))return v
  hash.update(v)
  return {bufferIndex:i++,type:v.constructor.name,bytes:v.byteLength}
 })
 return hash.update(metadata).digest('hex')
}

function fixtures(name,api){
 const big=name==='C7',base='v0.9-'+(big?'scale':'city')
 const evidence=JSON.parse(readFileSync(join(root,'docs/verification',base+'.json'),'utf8'))
 const archives={}
 function open(suffix,record){
  const file=base+suffix+'.mcs'
  const bytes=readFileSync(join(root,'docs/examples',file))
  assert.equal(sha(bytes),record.sha256,file+' 与验收记录不符')
  const text=gunzipSync(bytes)
  const data=api.parseProject(text.toString('utf8'))
  assert.equal(data.world,undefined)
  assert.equal(data.objects.length,record.objects)
  archives[file]={sha256:record.sha256,projectSHA256:sha(text)}
  return {data,expected:archives[file].projectSHA256}
 }
 const {data:project}=open(big?'-site-r2':'-site',evidence.source)
 const full=open('',evidence.finished)
 const target=name==='C3'?open('-sparse',evidence.changed):full
 const spec=full.data.cityPlans[0].spec
 assert.deepEqual(spec,evidence.automatic.spec)
 assert.equal(spec.seed,1997)
 assert.deepEqual(project.view,full.data.view)
 if(big){
  assert.equal(spec.city.source.recipeRevision,2)
  assert.equal(spec.area.maxX-spec.area.minX+1,640)
  assert.equal(spec.area.maxZ-spec.area.minZ+1,512)
 }
 const edit=name==='C3'?evidence.edit:undefined
 const review=edit?evidence.sparse:evidence.automatic
 assert.equal(Object.values(review.buildings).reduce((n,b)=>n+b),big?128:edit?29:32)
 return {project,spec,edit,review,full,target,archives}
}

// Keep the production client, abort listener and transfer boundary. Only
// adapt browser Worker message ports to Node as in network-bench.mjs.
async function installWorker(){
 const {buildSync,version}=await import('esbuild')
 const wasm=join(root,'dist/mesh.wasm')
 const bytes=existsSync(wasm)?readFileSync(wasm).toString('base64'):''
 const code=buildSync({absWorkingDir:root,entryPoints:['src/planning/worker.ts'],write:false,
  bundle:true,loader:{'.md':'text'},platform:'browser',format:'iife',target:'chrome130',
  minify:true,define:{MCARCHER_RENDERER:'true',WASM_BYTES:JSON.stringify(bytes)},legalComments:'eof'}).outputFiles[0].text
 let current
 globalThis.Worker=class {
  constructor(path){
   assert.equal(path,'planning/worker.js')
   current=this
   this.results=0
   this.thread=new Thread(new URL(import.meta.url),{workerData:{code}})
   this.thread.on('message',data=>{
    if(data.kind==='result')this.results++
    this.onmessage({data})
   })
   this.thread.on('error',e=>this.onerror({message:e.message,preventDefault(){}}))
  }
  postMessage(data,buffers){this.thread.postMessage(data,buffers)}
  terminate(){this.stopped=this.thread.terminate().then(()=>performance.now())}
 }
 return {worker:()=>current,build:{esbuild:version,workerSHA256:sha(code)}}
}

function checkProject(api,project,c,ref){
 assert.equal(c.ready,true,JSON.stringify(c.issues.filter(i=>i.level==='error').slice(0,4)))
 const p=api.districtProject(project,c)
 // city-example.mjs sets the display title before saving the reviewed draft.
 const actual=api.serialize({...p,name:ref.data.name},project.view)
 assert.equal(sha(actual),ref.expected,ref.data.name+' 与发布工程不同')
}

function inspect(c,review,previous){
 const {placed,network,city,access,construction}=c
 assert.deepEqual(placed,review.buildings)
 assert.deepEqual(construction,review.construction)
 assert.equal(access.checked,access.passed)
 assert.equal(access.passed,Object.values(placed).reduce((a,b)=>a+b)+c.spec.keepIds.length)
 assert.equal(access.passed,review.access)
 assert.equal(city.routes.length,review.routes)
 assert.ok(city.routes.length&&city.routes.every(r=>r.reachable))
 assert.equal(c.batches.length,review.batches)
 assert.equal(city.scores.length,previous?1:2)
 if(previous){
  assert.deepEqual(c.network,previous.network)
  const fixed=o=>o.kind==='building'&&o.style==='warehouse'||o.kind==='terrain'&&o.nature.operation!=='plants'
  assert.deepEqual(c.items.filter(fixed),previous.items.filter(fixed))
  assert.equal(c.spec.gap,8)
 }
 return {algorithm:city.record.algorithm,variant:city.record.variant,buildings:placed,entries:access.passed,
  roads:network.roads.length,reachableRoutes:city.routes.length,objects:c.items.length,batches:c.batches.length,
  construction,layers:city.layers.length,source:c.spec.city.source,retained:c.diff?.retained.length}
}

const progress={
 '复核原场地与保留范围':'land','比较滨河路线与街区':'layout','分批复核':'batches',
 '街区与河岸绿化':'trees','核对货运、过街与滨河步道':'traffic','核对河床、水源与桥台':'water',
 '记录原有入口':'access','核对联合方案':'transfer'
}
function stats(samples,raw=false){
 const [cold,...warm]=samples
 const v=warm.toSorted((a,b)=>a-b),n=v.length
 return {cold:round(cold),p50:round((v[(n-1)>>1]+v[n>>1])/2),p95:round(v[Math.ceil(n*.95)-1]),
  max:round(v[n-1]),...(raw?{warm:warm.map(round)}:{})}
}

async function measure(name,runs){
 const {bundle}=await import('../tests/bundle.mjs')
 const api=bundle([
  "export {parseProject,serialize} from './src/model'",
  "export {districtProject} from './src/urban/stage'",
  "export {planInWorker,replanInWorker} from './src/planning/client'"
 ].join('\n'))
 const {worker,build}=await installWorker()
 const {project,spec,edit,review,full,target,archives}=fixtures(name,api)
 const viewport={project}
 const source=digest({project,spec,edit})
 let previous,setupMs
 if(edit){
  const start=performance.now()
  previous=await api.planInWorker(viewport,spec,{})
  setupMs=round(performance.now()-start)
  await worker().stopped
  assert.equal(worker().results,1)
  checkProject(api,project,previous,full)
  assert.equal(digest({project,spec,edit}),source)
 }
 const prior=digest(previous??null)
 const baseRss=process.memoryUsage.rss()
 let peakRss=baseRss
 const observe=()=>{peakRss=Math.max(peakRss,process.memoryUsage.rss())}
 const run=options=>edit?api.replanInWorker(viewport,previous,edit,options):api.planInWorker(viewport,spec,options)
 const elapsed=[],breakdown=[]
 let result,signature

 async function sample(interrupt=false){
  const controller=new AbortController()
  let stage='startup',sent,trigger,rejection,c,mask
  const timing={}
  function advance(next){
   if(!next||next===stage)return
   const now=performance.now()
   timing[stage]=(timing[stage]??0)+now-last
   last=now
   stage=next
  }
  function onProgress(label,done,total){
   if(stage==='startup')advance('survey')
   advance(progress[label])
   if(interrupt&&sent===undefined&&label==='比较滨河路线与街区'&&done===0){
    trigger={label,done,total}
    sent=performance.now()
    controller.abort()
   }
  }
  function onMask(data){mask=data;advance('relief')}
  const timer=setInterval(observe,25)
  const start=performance.now()
  let last=start
  try{c=await run({onProgress,onMask,signal:controller.signal})}
  catch(e){
   if(!interrupt||e.name!=='AbortError')throw e
   rejection=e.name
  }finally{clearInterval(timer)}
  const end=performance.now()
  timing[stage]=(timing[stage]??0)+end-last
  observe()
  const io=worker()
  assert.ok(io.stopped,'规划线程没有收到终止请求')
  const stopped=await io.stopped
  assert.equal(digest({project,spec,edit}),source,'输入工程或参数被改写')
  if(previous)assert.equal(digest(previous),prior,'原候选被改写')
  if(interrupt){
   assert.ok(sent!==undefined&&rejection&&!c,'取消请求没有阻止结果返回')
   assert.equal(io.results,0)
   const latency=Math.max(end,stopped)-sent
   assert.ok(latency<1000,'取消超过一秒 '+latency+' ms')
   return {trigger,requestedAfterMs:round(sent-start),rejection,rejectMs:round(end-sent),
    threadExitedMs:round(stopped-sent),latencyMs:round(latency),workerResults:io.results,acceptedResults:0}
  }
  assert.equal(io.results,1)
  elapsed.push(end-start)
  breakdown.push(timing)
  checkProject(api,project,c,target)
  const {area}=spec,n=(area.maxX-area.minX+1)*(area.maxZ-area.minZ+1)
  assert.equal(mask.length,n)
  for(const raster of [c.comparison.original,c.comparison.design])
   for(const data of [raster.height,raster.depth,raster.mask])assert.equal(data.length,n)
  const hash=digest({mask,c})
  if(!signature){result=inspect(c,review,previous);signature=hash}
  else assert.equal(hash,signature,'候选、复核或预览缓冲区发生变化')
 }

 for(let i=0;i<=runs;i++){
  await sample()
  if(i%5===0||i===runs)console.error(name,i?('热运行 '+i+'/'+runs):'冷运行',round(elapsed.at(-1))+' ms')
 }
 const cancel=await sample(true)
 await sample()
 cancel.retryMs=round(elapsed.pop())
 breakdown.pop()
 const keys=[...new Set(breakdown.flatMap(Object.keys))]
 const phasesMs=Object.fromEntries(keys.map(k=>[k,stats(breakdown.map(t=>t[k]??0))]))
 return {build,archives,area:spec.area,view:project.view,seed:spec.seed,operation:edit?'replan':'plan',setupMs,
  result,sourceSHA256:source,previousSHA256:edit?prior:undefined,reviewSHA256:signature,projectSHA256:target.expected,
  matchingPreviews:runs+2,matchingProjects:runs+2,inputUnchanged:true,
  timings:{elapsedMs:stats(elapsed,true),phasesMs,baseRssMiB:round(baseRss/2**20),
   sampledPeakRssMiB:round(peakRss/2**20),peakRssMiB:round(process.resourceUsage().maxRSS/1024),cancel}}
}

function benchmark(){
 const {values,positionals}=parseArgs({allowPositionals:true,options:{runs:{type:'string',default:'20'},
  cases:{type:'string',default:scenarios.join(',')}}})
 assert.equal(positionals.length,1,'用法 node tools/city-bench.mjs 新目录 [--runs 20] [--cases C1,C3,C7]')
 const dir=resolve(positionals[0]),runs=Number(values.runs),cases=values.cases.toUpperCase().split(',')
 assert.ok(Number.isSafeInteger(runs)&&runs>0&&runs<=1000,'热运行次数应为 1 至 1000')
 assert.ok(cases.every(k=>scenarios.includes(k))&&new Set(cases).size===cases.length,'请选择 C1、C3 或 C7，每项最多一次')
 mkdirSync(dir)
 const cpu=os.cpus()
 const report={version:JSON.parse(readFileSync(join(root,'package.json'),'utf8')).version,
  command:'node tools/city-bench.mjs <新目录> --runs '+runs+' --cases '+cases.join(','),
  utc:new Date().toISOString(),environment:{node:process.version,os:os.type()+' '+os.release(),arch:os.arch(),
   cpu:cpu[0].model.trim(),logicalProcessors:cpu.length,ramGiB:round(os.totalmem()/2**30)},
  coldRuns:1,warmRuns:runs,cancelRuns:1,retries:1,method:[
   '每个场景独占一个 Node 子进程，载入示例并编译源码后首次执行为冷运行。C3 先用 Worker 生成并核对 C1 原候选，再测首次和后续局部重算。',
   '通过桌面端 planInWorker 或 replanInWorker 每次启动实际规划 Worker。Node 线程适配消息端口，计时包括线程启动、传输、勘测和前后地貌图，不含断言、文件读写和桌面绘制。',
   '阶段按客户端收到进度消息的时点分界。startup 到首条进度，relief 从收到勘测遮罩到开始布局，transfer 从核对联合方案到收到结果。两个备选方案按阶段累加。',
   '单位毫秒。P50 为热运行中位数，P95 取排序后第 ceil(0.95 × 次数) 项。peakRssMiB 为子进程全生命周期高水位，包含校验，sampledPeakRssMiB 为调用期间每 25 ms 采样及返回时读数的峰值。',
   '第一次比较路线时取消，延迟取请求拒绝和线程退出的较晚值。要求一秒内终止、没有结果返回，随后重试成功。取消与重试均不计入冷热耗时。',
   '每轮核对输入和上一候选未变。比对完整候选、遮罩、地貌缓冲区的 SHA-256，再按示例标题在内存中确认并序列化，逐次比对发布工程解压后的 SHA-256。'
  ],scenarios:{}}
 let build
 for(const name of cases){
  const child=spawnSync(process.execPath,[script,'--measure',name,String(runs)],
   {cwd:root,encoding:'utf8',windowsHide:true,stdio:['ignore','pipe','inherit']})
  if(child.status!==0)throw child.error??Error(name+' 基准失败，退出码 '+child.status)
  const data=JSON.parse(child.stdout)
  if(build)assert.deepEqual(data.build,build,'各场景的 Worker 版本不一致')
  build=data.build
  report.scenarios[name]=data
  writeFileSync(join(dir,name+'.json'),JSON.stringify(data,null,2)+'\n',{flag:'wx'})
  const {elapsedMs:t,peakRssMiB,cancel}=data.timings
  console.log(name,'中位数',t.p50,'ms，P95',t.p95,'ms，峰值',peakRssMiB,'MiB，取消',cancel.latencyMs,'ms')
 }
 const output=join(dir,'v0.9-city-perf.json')
 writeFileSync(output,JSON.stringify(report,null,2)+'\n',{flag:'wx'})
 console.log(output)
}

if(!isMainThread){
 globalThis.self=globalThis
 globalThis.postMessage=data=>parentPort.postMessage(data)
 runInThisContext(workerData.code,{filename:'planning/worker.js'})
 parentPort.on('message',data=>self.onmessage({data}))
}else if(process.argv[2]==='--measure'){
 const name=process.argv[3],runs=Number(process.argv[4])
 assert.ok(scenarios.includes(name)&&Number.isSafeInteger(runs)&&runs>0&&runs<=1000)
 console.log(JSON.stringify(await measure(name,runs)))
}else benchmark()
