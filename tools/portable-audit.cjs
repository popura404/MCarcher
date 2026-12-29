'use strict'
// node tools/portable-audit.cjs [--trial=090] [--qa=.qa/portable-check]
// Run --preflight against distribution inputs without launching Electron.
// A normal audit compares the whole package and starts its own stdio server.
const fs=require('node:fs/promises'),path=require('node:path'),assert=require('node:assert/strict')
const {createReadStream}=require('node:fs'),{createHash}=require('node:crypto'),{gunzipSync}=require('node:zlib')
const {spawn,spawnSync}=require('node:child_process'),{createInterface}=require('node:readline'),{once}=require('node:events')
const {centralDir,readRaw}=require('../world/jar.cjs')
const {folder,trial,mods,distribution}=require('./portable.cjs')
const {checkPackScene}=require('./release-evidence.cjs')
const city=require('../docs/verification/v0.9-city.json'),scale=require('../docs/verification/v0.9-scale.json')
const root=path.join(__dirname,'..'),version=require('../package.json').version
const preflight=process.argv.includes('--preflight')
const app=preflight?root:path.join(folder,'resources','app')
const samples=preflight?path.join(root,'docs/examples'):path.join(folder,'示例')
const qa=process.argv.find(s=>s.startsWith('--qa='))
const sha=data=>createHash('sha256').update(data).digest('hex')
const json=async file=>JSON.parse(await fs.readFile(file,'utf8'))
const project=async name=>JSON.parse(gunzipSync(await fs.readFile(path.join(samples,name))))
async function hash(file){
 if(Buffer.isBuffer(file))return sha(file)
 const digest=createHash('sha256')
 for await(const block of createReadStream(file))digest.update(block)
 return digest.digest('hex')
}

async function image(file){
 const data=await fs.readFile(file)
 assert.equal(data.subarray(0,8).toString('hex'),'89504e470d0a1a0a',file)
 assert.equal(data.subarray(12,16).toString('ascii'),'IHDR',file)
 const width=data.readUInt32BE(16),height=data.readUInt32BE(20)
 assert(width>0&&height>0&&data.subarray(-8,-4).toString()==='IEND',file)
 return {name:path.basename(file),width,height,sha256:sha(data)}
}

// Check the two independent mods without executing any JAR code. The
// manifest, class files and strata assets must agree with the distribution.
async function inspectJar(file,{id,version,entry}){
 const handle=await fs.open(file,'r')
 try{
  const {selected,at}=await centralDir(handle,(await handle.stat()).size,()=>true)
  const contents=new Map()
  for(const e of selected){
   assert(e.len<4*1024*1024&&!contents.has(e.name)&&!e.name.includes('GameTests'),e.name)
   contents.set(e.name,await readRaw(handle,e,at))
  }
  const text=name=>contents.get(name).toString('utf8')
  const info=text('META-INF/mods.toml')
  assert(info.includes('modId="'+id+'"')&&info.includes('versionRange="[1.20.1]"'))
  assert.equal(text('META-INF/MANIFEST.MF').match(/^Implementation-Version: ([^\r\n]+)/m)?.[1],version)
  assert.equal(contents.get(entry).readUInt32BE(),0xcafebabe)
  if(id==='mapstudio'){
   for(const cls of ['Patch','PatchJob','States'])assert(contents.has('dev/mapstudio/'+cls+'.class'))
  }else{
   assert(info.includes('version="'+version+'"')&&contents.has('LICENSE.txt'))
   const prefix='assets/mcarcher_strata/'
   const state=JSON.parse(text(prefix+'blockstates/banded_stone.json'))
   assert.deepEqual(Object.keys(state.variants).sort(),['axis=x','axis=y','axis=z'])
   for(const suffix of ['','_cut'])assert(contents.has(prefix+'textures/block/banded_stone'+suffix+'.png'))
   assert(contents.has('data/mcarcher_strata/loot_tables/blocks/banded_stone.json'))
  }
  return {id,version,file:path.basename(file),sha256:await hash(file)}
 }finally{await handle.close()}
}

async function installedFiles(){
 const entries=await fs.readdir(folder,{recursive:true,withFileTypes:true})
 assert(!entries.some(e=>e.isSymbolicLink()))
 const actual=entries.filter(e=>e.isFile()).map(e=>path.relative(folder,path.join(e.parentPath,e.name)).split(path.sep).join('/'))
 const sums={}
 for(const key of actual.sort())sums[key]=await hash(path.join(folder,key))
 return sums
}

async function inspectPackage(){
 const files=await distribution(true)
 const source=key=>preflight?files.get(key):path.join(folder,key)
 const sums=preflight?{}:await installedFiles()
 if(!preflight)assert.deepEqual(Object.keys(sums),[...files.keys()].sort(),'便携目录有遗漏或多余文件')
 for(const key of [...files.keys()].sort()){
  const expected=await hash(files.get(key))
  if(preflight)sums[key]=expected
  else assert.equal(sums[key],expected,key)
 }
 const page=await fs.readFile(path.join(app,'dist/index.html'),'utf8')
 for(const [,name] of page.matchAll(/(?:href|src)="([a-z0-9_./-]+\.(?:js|css))"/g))
  assert((await fs.stat(path.join(app,'dist',name))).size>0)
 const names=Object.keys(sums).filter(n=>n.startsWith('示例/'))
 for(const file of ['v0.3-city.mcs','v0.9-shaded.mcs'])assert(names.includes('示例/'+file),file)
 assert.deepEqual(names.filter(n=>n.endsWith('.zip')).sort(),['示例/v0.10-river-presets.zip','示例/v0.7-source.zip','示例/v0.9-strata-source.zip'])
 const expected={'city-site.mcs':city.source,'city.mcs':city.finished,'city-sparse.mcs':city.changed,
  'scale-site.mcs':scale.geology.initial,'scale-site-r2.mcs':scale.source,'scale.mcs':scale.finished,
  'scale-sparse.mcs':scale.changed,'strata-source.zip':scale.geology.sample}
 for(const [name,record] of Object.entries(expected))assert.equal(sums['示例/v0.9-'+name],record.sha256,name)
 const projects=names.filter(n=>n.endsWith('.mcs'))
 for(const name of projects)assert.equal((await project(path.basename(name))).world,undefined,name)
 const guide=preflight?source('使用说明.txt').toString('utf8'):await fs.readFile(source('使用说明.txt'),'utf8')
 assert(guide.includes(version)&&guide.includes(city.prompt))
 for(const [file] of guide.matchAll(/(?:v0\.(?:[3-9]|10)-[a-z0-9-]+\.(?:mcs|zip|json|png)|[a-z0-9.-]+\.jar)/g))
  assert(sums[(file.endsWith('.jar')?'Forge/':'示例/')+file],file)
 const screenshots=[]
 for(const key of Object.keys(sums))if(key.startsWith('截图/'))screenshots.push(await image(source(key)))
 for(const suffix of ['1020','1366','1920','before','3d','sparse','resume','scale-map','scale-3d'])
  assert(sums['截图/v0.9-city-'+suffix+'.png'],'缺少截图 '+suffix)
 const forge=[]
 for(const mod of mods)forge.push(await inspectJar(source('Forge/'+mod.file),mod))
 return {files:files.size,filesSHA256:sha(JSON.stringify(sums)),examples:names.length,projects:projects.length,screenshots,forge,
  executableSHA256:sums['MCarcher.exe'],guideSHA256:sums['使用说明.txt']}
}

async function standalone(){
 const entry=path.join(app,'mcp/stdio.cjs')
 const child=spawn(process.execPath,[entry,'--workspace',samples,'--project','v0.7-mixed.mcs','--skills','none'],
  {cwd:preflight?root:folder,windowsHide:true,env:{...process.env,
   MCARCHER_PACK_HOME:path.join(root,'.qa','audit-'+require('node:crypto').randomUUID()),
   MCARCHER_PACK_DIR:'',MCARCHER_ADAPTER_DIR:''}})
 const closed=once(child,'close')
 const lines=createInterface({input:child.stdout})[Symbol.asyncIterator]()
 const send=(method,params,id)=>child.stdin.write(JSON.stringify({jsonrpc:'2.0',id,method,params})+'\n')
 let stderr='',i=0
 child.stderr.on('data',s=>stderr+=s)
 async function request(method,params={}){
  send(method,params,++i)
  const {value}=await lines.next()
  assert(value,stderr)
  const {id,result,error}=JSON.parse(value)
  assert.equal(id,i)
  assert(!error,JSON.stringify(error))
  if(result?.isError)throw Error(result.content[0].text)
  return result
 }
 const timeout=setTimeout(()=>child.kill(),120000)
 try{
  const {serverInfo}=await request('initialize',{protocolVersion:'2025-11-25',capabilities:{},clientInfo:{name:'portable-audit',version:'1'}})
  assert.equal(serverInfo.version,version)
  send('notifications/initialized',{})
  const {tools}=await request('tools/list')
  assert.deepEqual(tools.map(t=>t.name),require('../mcp/tools.cjs').tools.map(t=>t.name))
  const call=async(name,args={})=>(await request('tools/call',{name,arguments:args})).structuredContent
  const result=await call('studio_status')
  assert.deepEqual(result.packs.map(p=>p.id).sort(),require('../packs/builtins.cjs').map(m=>m.id).sort())
  assert.equal(result.adapters.warnings,0)
  assert(result.packs.filter(p=>p.namespace).every(p=>p.rulesLoaded))
  assert.equal(result.objects,11)
  const {column}=await call('inspect_terrain',{revision:result.revision,area:{minX:-1,maxX:1,minY:52,maxY:111,minZ:-1,maxZ:1},inspect:{kind:'column',at:{x:0,z:0}}})
  assert(column.runs.length>1)
  const open=(revision,path)=>call('open_project',{revision,mode:'open',path})
  const large=await open(result.revision,'v0.9-scale.mcs')
  assert.equal(large.objects,scale.finished.objects)
  assert.equal(large.format,'mc-map-studio-4')
  assert.equal(large.cityPlans?.length,1,'独立服务未返回松沙港已保存的规划，请重新构建 dist/session.cjs')
  const saved=large.cityPlans[0]
  assert(saved.revisit&&saved.objects===scale.automatic.objects)
  assert.deepEqual(saved.area,scale.automatic.spec.area)
  const sample=await call('read_blocks',{points:[61,60,59].map(y=>[-320,y,-256])})
  const layers=sample.blocks.map(b=>b.state)
  assert.deepEqual(layers,['y','z','x'].map(a=>'mcarcher_strata:banded_stone[axis='+a+']'))

  const site=await open(large.revision,'v0.9-city-site.mcs')
  const before=await call('studio_status')
  assert.deepEqual(before,{...site,packs:result.packs,adapters:result.adapters})
  const {revision}=site,{area,counts}=city.automatic.spec
  const intent=await call('interpret_district',{revision,prompt:city.prompt,base:{area,counts}})
  assert.deepEqual(intent.questions,[])
  assert.deepEqual(intent.spec,city.automatic.spec)
  const full=await call('plan_district',{revision,...intent.spec})
  const sparse=await call('replan_district',{revision,districtId:full.districtId,edit:city.edit})
  for(const [c,record] of [[full,city.automatic],[sparse,city.sparse]]){
   assert(c.ready&&c.connected)
   assert.deepEqual(c.placed,record.buildings)
   assert.deepEqual(c.construction,record.construction)
   assert.equal(c.batches.length,record.batches)
   assert.equal(c.access.passed,record.access)
   assert.equal(c.access.checked,record.access)
   assert.equal(c.city.routes.length,record.routes)
   assert(c.city.routes.every(r=>r.reachable))
   assert.equal(c.city.stages.length,7)
   assert.equal((await call('cancel_district',{revision,districtId:c.districtId})).cancelled,true)
  }
  assert.deepEqual(await call('studio_status'),before)
  return {tools:tools.length,loaded:result.project,objects:result.objects,columnRuns:column.runs.length,
   city:{access:full.access.passed,routes:full.city.routes.length,sparseAccess:sparse.access.passed,unchanged:true},
   scale:{objects:large.objects,savedObjects:saved.objects,layers}}
 }finally{
  child.stdin.end()
  const [code]=await closed
  clearTimeout(timeout)
  assert.equal(code,0,stderr)
 }
}

async function desktop(name,base){
 const output=path.join(base,name)
 await fs.mkdir(output)
 const args=['tools/qa.cjs','--portable',...[trial].filter(Boolean),'--'+name]
 const start=performance.now()
 const proc=spawnSync(process.execPath,args,{cwd:root,windowsHide:true,encoding:'utf8',maxBuffer:8*1024*1024,
  env:{...process.env,STUDIO_QA:output,STUDIO_EXAMPLES:samples}})
 const milliseconds=Math.round(performance.now()-start)
 const text=proc.stdout+'\n'+proc.stderr
 await fs.writeFile(path.join(output,'qa.log'),text,{flag:'wx'})
 if(proc.error)throw proc.error
 assert.equal(proc.status,0,name+' '+text.slice(-1000))
 assert.match(text,/Viewport 1920x1080/)
 return {command:'node '+args.join(' '),milliseconds,exit:proc.status,...await inspectScene(name,output,text)}
}

async function inspectScene(name,output,text){
 const report={screenshots:[]}
 const shot=async tag=>{
  const info=await image(path.join(output,tag+'.png'))
  report.screenshots.push(info)
  return info
 }
 await shot('home')
 checkPackScene(name,text)
 if(name==='packs')for(const tag of ['pack-install','pack-sources','pack-review','pack-off','pack-restored'])await shot(tag)
 if(name==='skills')for(const tag of ['skills','skills-ai'])await shot(tag)
 if(name==='rivers')for(const tag of ['river-draw-1366','river-library','river-terrace','river-shoals'])await shot(tag)
 // qa.cjs itself checks the opened project name after the renderer settles.
 // The earlier boot log can still contain the splash title.
 if(name==='smoke')await shot('first')
 if(name==='mcp'){
  const count=require('../mcp/editor-tools.cjs').tools.length
  assert(text.includes('All '+count+' MCP tools OK'))
  report.tools=count
  for(const tag of ['mcp-connect','mcp-canvas','mcp-review','mcp-blocked-entry'])await shot(tag)
 }
 if(name==='road-network'||name==='city-planning'){
  const data=await json(path.join(output,name+'.json'))
  const cityMode=name==='city-planning'
  assert.deepEqual(data.errors,[])
  assert.deepEqual(data.dimensions,[[1020,670],[1366,768],[1920,1080]])
  const times=cityMode?[data.cancelMs]:data.cancelMs
  assert.equal(times.length,cityMode?1:3)
  assert(times.every(ms=>Number.isFinite(ms)&&ms>=0&&ms<1000))
  Object.assign(report,{dimensions:data.dimensions,cancelMs:data.cancelMs,errors:data.errors})
  for(const [width,height] of data.dimensions){
   const png=await shot((cityMode?'city-':'v0.8-auto-')+width)
   // Playwright captures device pixels in packaged mode, even on HiDPI.
   assert(Math.abs(png.width/width-png.height/height)<.005,png.name)
  }
  if(cityMode){
   assert(data.timings.some(t=>t.state==='blocked')&&data.timings.some(t=>t.state==='ready'))
   report.timings=data.timings.map(({state,ms})=>{
    assert(Number.isFinite(ms)&&ms>=0)
    return {state,ms}
   })
   for(const key of ['undo','redo','reopen']){
    assert.equal(data[key],true,key)
    report[key]=true
   }
   const {view,name:label,...scene}=await project('v0.9-city.mcs')
   const canonical=JSON.stringify(scene,(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)?
    Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v)
   assert.equal(data.project,sha(canonical))
   assert.equal(data.manual,data.project)
   report.manual=data.manual
   report.project=data.project
   assert.deepEqual(data.resumed.map(r=>r.label),['city','scale'])
   report.resumed=data.resumed.map(({label,ms,metrics})=>{
    const access=label==='city'?city.automatic.access:scale.automatic.access
    assert(Number.isFinite(ms)&&ms>0&&metrics.includes('可达 '+access)&&metrics.includes('变化 0 项'))
    return {label,ms,access,changes:0}
   })
   for(const tag of ['city-3d','city-before','city-sparse','city-resume','city-scale-map','city-scale-3d'])await shot(tag)
  }
 }
 return report
}

async function check(){
 assert(process.argv.slice(2).every(s=>s===trial||s===qa||s==='--preflight'),'未知审计参数')
 assert(!qa||!preflight&&qa.length>5,'使用 --qa=新目录 审计已组装的便携包')
 const report={version,utc:new Date().toISOString(),node:process.version,platform:process.platform,arch:process.arch,
  electron:require('../desktop/package.json').devDependencies.electron,
  target:preflight?'source':path.basename(folder),...await inspectPackage(),...await standalone()}
 if(qa){
  const base=path.resolve(qa.slice(5))
  const relative=path.relative(folder,base)
  assert(path.isAbsolute(relative)||relative.split(path.sep)[0]==='..','验收目录须位于便携包以外')
  await fs.mkdir(base)
  report.desktop={}
  for(const name of ['smoke','road-network','mcp','city-planning','packs','skills','rivers']){
   console.error('便携包验收 '+name)
   report.desktop[name]=await desktop(name,base)
  }
  assert.equal(sha(JSON.stringify(await installedFiles())),report.filesSHA256,'验收前后便携目录不一致')
  report.filesUnchanged=true
  await fs.writeFile(path.join(base,'portable-audit.json'),JSON.stringify(report,null,2)+'\n',{flag:'wx'})
 }
 console.log(JSON.stringify(report))
}
if(require.main===module)check().catch(e=>{console.error(e);process.exitCode=1})
module.exports={inspectScene}
