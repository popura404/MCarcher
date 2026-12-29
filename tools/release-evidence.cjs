'use strict'
// Validate the complete run before replacing archived evidence. Keep logs,
// private profile paths and unfiltered desktop output inside the QA folder.
const assert=require('node:assert/strict')
const {createHash}=require('node:crypto')
const fs=require('node:fs'),path=require('node:path')
const root=path.resolve(__dirname,'..')
const verification=path.join(root,'docs/verification')
const forge=path.join(root,'forge/build/verification')
const read=file=>fs.readFileSync(file,'utf8').replace(/^\uFEFF/,'')
const json=file=>JSON.parse(read(file))
const digest=data=>createHash('sha256').update(data).digest('hex')
const fileHash=file=>digest(fs.readFileSync(file))
const exampleHash=name=>fileHash(path.join(root,'docs/examples',name))
const encode=value=>JSON.stringify(value,null,2)+'\n'

// Old summaries retain their original command sets and field names.
function requiredCommands(version,{legacy=false}={}){
 const commands=['check','build','test','smoke','desktop-check','desktop-build','desktop-test',
  'forge-build','forge-town','forge-mcp','qa-quick-start','qa-flat','qa-selection','qa-districts',
  'qa-city-world','qa-mcp','qa-patch-review','qa-planning','qa-styles','qa-ai-planning']
 const [major,minor]=version.split('.').map(Number)
 if(major||minor>=7)commands.push('forge-terrain','forge-linked-bundle','qa-terrain','qa-biomes','qa-bundle')
 if(major||minor>=8)commands.push('qa-road-network')
 if(major||minor>=9)commands.push('qa-city-planning','forge-city')
 if(major||minor>=10||(minor===9&&!legacy))commands.push('qa-packs','qa-skills')
 if(major||minor>=10)commands.push('qa-rivers')
 return commands
}

function checkCommands(version,commands,options){
 const names=new Set()
 for(const c of commands){
  assert.match(c.name,/^[a-z]+(?:-[a-z]+)*$/)
  assert(!names.has(c.name),'Repeated command '+c.name)
  names.add(c.name)
  assert.equal(c.exit,0,c.name)
  assert(Number.isFinite(c.milliseconds)&&c.milliseconds>0,c.name)
  if(['qa-city-planning','qa-packs','qa-skills','qa-rivers'].includes(c.name))assert.equal(c.command,'node tools/qa.cjs --'+c.name.slice(3))
  if(c.name==='forge-city')assert.match(c.command,/^\.\\gradlew\.bat --no-daemon (?:--offline )?verifyCity$/)
 }
 for(const name of requiredCommands(version,options))assert(names.has(name),'Missing '+name)
}

function checkPackScene(name,log){
 if(name==='rivers')assert.match(log,/River editor verified: segments, freehand, .*ZIP installation, .*reopen, revision/)
 if(name==='packs'){
  assert.match(log,/Pack ZIP drop, folder, opt-in, .*preview and removal OK/)
  const expected=require('../packs/builtins.cjs').reduce((n,p)=>n+p.documents.length,0)
  assert.ok(log.includes('All 5 built-in switches, persisted all-off state and '+expected+' restored documents OK'))
 }
 if(name==='skills')assert.match(log,/Pack library, templates, .*AI references and removal OK/)
}

// Local test runs can omit optional client assets. Only a complete, unskipped
// run with the large world test enabled may replace the published evidence.
function testCounts(log,name,{strict=false}={}){
 const counts={}
 for(const category of ['tests','pass','fail','cancelled','skipped','todo']){
  const lines=[...log.matchAll(new RegExp('^(?:ℹ|#) '+category+' (\\d+)\\r?$','gm'))]
  assert.equal(lines.length,1,'Expected one '+category+' summary in '+name)
  counts[category]=Number(lines[0][1])
 }
 for(const n of ['fail','cancelled','todo'])assert.equal(counts[n],0,name+' '+n)
 assert(counts.pass>0&&counts.pass+counts.skipped===counts.tests)
 if(strict){
  assert.equal(counts.skipped,0,name+' skipped')
  if(name==='test'){
   const limit=/^(?:✔ |ok \d+ - )500,000 edits across exactly 8,192 chunks, verified block-by-block(?: \([\d.]+ms\))?\r?$/gm
   assert.equal(log.match(limit)?.length,1,'Expected one passed 500,000-edit, 8,192-chunk test')
  }
 }
 return counts
}

function cityScreens(folder){
 const {dimensions,errors,cancelMs,timings,project,manual,undo,redo,reopen,resumed}=json(path.join(folder,'city-planning.json'))
 assert.deepEqual(errors,[])
 assert.deepEqual(dimensions,[[1020,670],[1366,768],[1920,1080]])
 const captures=[...dimensions.map(([w,h])=>['city-'+w,w,h]),
  ['city-3d',1920,1080],['city-before',1920,1080],['city-hills',1920,1080],['city-depth',1920,1080],
  ['city-sparse',1366,768],['city-resume',1366,768],['city-conflict',1020,670],
  ['city-scale-map',1920,1080],['city-scale-3d',1920,1080]]
 const screenshots=captures.map(([scene,width,height])=>{
  const name=scene+'.png'
  const data=fs.readFileSync(path.join(folder,name))
  assert.equal(data.subarray(0,8).toString('hex'),'89504e470d0a1a0a',name)
  assert.equal(data.subarray(12,16).toString('ascii'),'IHDR',name)
  assert.equal(data.readUInt32BE(16),width,name)
  assert.equal(data.readUInt32BE(20),height,name)
  return {name,sha256:digest(data)}
 })
 assert.equal(undo&&redo&&reopen,true)
 assert.equal(typeof project,'string')
 assert.equal(typeof cancelMs,'number')
 assert.deepEqual(timings.map(r=>r.state),['ready','blocked','ready','ready','ready'])
 assert.equal(manual,project)
 assert.deepEqual(resumed.map(r=>r.label),['city','scale'])
 for(const [i,r] of resumed.entries()){
  assert(Number.isFinite(r.ms)&&r.ms>0)
  assert(r.metrics.includes(i?'268 项　可达 128':'68 项　可达 33'))
  assert.match(r.metrics,/变化 0 项/)
 }
 const result={dimensions,errors,screenshots,resumed,manual}
 if(cancelMs!==undefined){
  assert(Number.isFinite(cancelMs)&&cancelMs>=0&&cancelMs<1000)
  result.cancelMs=cancelMs
 }
 if(timings)result.timings=timings.map(({state,ms})=>{
  assert(['ready','blocked'].includes(state)&&Number.isFinite(ms)&&ms>=0)
  return {state,ms}
 })
 if(project!==undefined){
  assert.match(project,/^[0-9a-f]{64}$/)
  result.project=project
 }
 for(const [name,value] of Object.entries({undo,redo,reopen}))if(value!==undefined){
  assert.equal(value,true,name)
  result[name]=value
 }
 return result
}

// Match each report to its own JVM output. verifyCity emits five reports
// and seven GameTest results; a single successful JVM is not sufficient.
function gameProofs(log,count){
 const files=[...log.matchAll(/^Forge export report ([^\r\n]+)\r?$/gm)]
 assert.equal(files.length,count,'Missing or duplicate Forge reports')
 const proofs=files.map(([,source])=>{
  const file=fs.realpathSync(source.trim())
  const inside=path.relative(fs.realpathSync(forge),file)
  assert.match(inside,/^terrain-[A-Za-z0-9_-]+[\\/]verified\.json$/)
  const proof=json(file)
  assert.equal(proof.sourceUnchanged,true)
  for(const {game,postSave} of proof.phases){
   assert.equal(game.mismatches,0)
   assert.equal(postSave.unexpected,0)
  }
  return {proof,folder:path.dirname(file)}
 })
 const expected=proofs.flatMap(({proof})=>proof.phases.map(row=>row.game))
 assert.equal(log.match(/All 1 required tests passed :\)/g)?.length,expected.length,'Missing GameTest success')
 assert.deepEqual([...log.matchAll(/^MCarcher terrain (\{[^\r\n]+\})\r?$/gm)].map(m=>JSON.parse(m[1])),expected)
 return proofs
}

function phases(log,expected){
 const [{proof}]=gameProofs(log,1)
 assert.deepEqual(proof.phases.map(r=>r.game.phase),expected)
 return proof
}

function volume(observed,fixture){
 assert.equal(observed.blocks,fixture.blocks)
 assert.equal(observed.biomeCells,fixture.biomeCells)
}
function unchanged(post,fixture){
 volume(post,fixture)
 assert.equal(post.changedBlocks,0)
 assert.equal(post.changedBiomes,0)
 assert.equal(post.unexpected,0)
}
function matchCity(observed,fixture){
 volume(observed,fixture)
 assert.equal(observed.chunks,fixture.chunks)
 assert.equal(observed.mismatches,0)
}

function checkBundle(proof,reference,states){
 const {bundle,city}=proof.fixture
 const names=Object.keys(bundle)
 assert.ok(names.length>=2&&city.changes>500000&&city.biomeChanges>0)
 const chunks=names.reduce((n,k)=>n+bundle[k].chunks,0)
 assert(chunks<=proof.fixture.chunks)
 assert.equal(city.geology.columns,640*102)
 assert.deepEqual(city.geology.order,states)
 assert.equal(city.geology.modded,city.geology.columns*states.length)
 assert.equal(city.buildings,33)
 assert.equal(city.changes,city.geology.terrainBlocks+city.geology.cityBlocks+city.biomeChanges)
 assert.equal(city.changes,names.reduce((n,k)=>n+bundle[k].count,0))
 assert.equal(city.biomeChanges,names.reduce((n,k)=>n+bundle[k].biomeCount,0))
 assert.deepEqual(city.spawn,reference.spawn)
 assert.equal(city.chunks,reference.chunks)
 volume(city,reference)
 for(const name of ['v0.9-city-site.mcs','v0.9-city.mcs','v0.9-scale.mcs'])
  assert.equal(city.hashes[name],exampleHash(name))
 const applied=proof.phases[1]
 unchanged(applied.cityReadback,city)
 for(const row of proof.phases){
  const {game,postSave,history,checkpoint}=row
  const check=game.phase==='bundleCheck',undo=game.phase==='bundleUndo'
  const changed=check||undo?0:city.changes
  assert.equal(history.chunks,chunks)
  assert.equal(history.applied,changed)
  assert.equal(history.waiting,city.changes-changed)
  assert.equal(history.different,0)
  assert.equal(history.unavailable,0)
  assert.equal(postSave.changedBlocks,changed?changed-city.biomeChanges:0)
  assert.equal(postSave.changedBiomes,changed?city.biomeChanges:0)
  const order=undo?[...names].reverse():names
  assert.deepEqual(Object.keys(game.journals),check?[]:order)
  assert.deepEqual(Object.keys(checkpoint??{}).sort(),check?[]:[...names].sort())
  if(!check)matchCity(game.cityReadback,city)
  const commands=[]
  for(const name of order){
   assert.match(name,/^mcarcher-\d+$/)
   const {count,biomeCount,chunks:partChunks}=bundle[name]
   assert(Number.isInteger(count)&&count>0&&count<=500000)
   assert(Number.isInteger(biomeCount)&&biomeCount>=0&&biomeCount<=count)
   assert(Number.isInteger(partChunks)&&partChunks>0&&partChunks<=count)
   assert.equal(game[name+'Preflight'],true)
   const apply='/mapstudio apply '+name+' confirm'
   if(undo){
    const restore='/mapstudio undo '+applied.game.journals[name]
    commands.push(apply,restore,restore+' confirm')
   }else{
    commands.push('/mapstudio check '+name)
    if(!check)commands.push(apply)
   }
   if(check)continue
   assert.match(game.journals[name],/^\d{8}-\d{6}-[0-9a-f-]{12}$/)
   assert.equal(game[name+'Changes'],count)
   assert.equal(game[name+'Cells'],biomeCount)
   // PatchJob records every 2,048-row window before writing. Both clean
   // application and clean rollback must cover the entire prefix sequence.
   const windows=Array.from({length:Math.ceil(count/2048)},(_,i)=>Math.min(count,(i+1)*2048))
   assert.deepEqual(checkpoint[name],windows,name+' '+game.phase+' checkpoints')
  }
  assert.deepEqual(game.commands,commands)
 }
}

const cityCases={
 'strata catalog':'strata','v0.9-strata-source.zip':'strata-source',
 'v0.9-city.zip':'city','v0.9-scale.zip':'scale','linked city bundle':'bundle'
}
// The published C7 profile is fixed. A formal release must also reproduce it
// from the independent PNG + recipe + Anvil check in city-source.test.mjs.
const scaleRock={y:314897,z:317082,x:319234,replaced:31827}
function strataReadback(log){
 const matches=[...log.matchAll(/^(?:ℹ|#) 纹层岩 Y、Z、X 三个轴向各 (\d+)、(\d+)、(\d+) 格，后续挖填覆盖 (\d+) 格\r?$/gm)]
 assert.equal(matches.length,1,'Expected one independent C7 rock readback')
 const [y,z,x,replaced]=matches[0].slice(1).map(Number)
 assert.deepEqual({y,z,x,replaced},scaleRock)
 return {y,z,x,replaced}
}

function checkCity(proofs){
 const selected=new Map(proofs.map(p=>[p.example,p]))
 assert.deepEqual([...selected.keys()].sort(),Object.keys(cityCases).sort())
 assert.equal(selected.size,proofs.length)
 const block=json(path.join(root,'forge/src/strata/catalog.json')).blocks[0]
 const scale=json(path.join(verification,'v0.9-scale.json'))
 const {sample,revised}=scale.geology
 const band=axis=>block.id+'[axis='+axis+']'
 assert.equal(scale.geology.staleRejected,true)
 assert.equal(scale.automatic.spec.city.source.recipeRevision,2)
 assert.equal(scale.automatic.access,128)
 assert.equal(revised.profileDifferences,0)
 assert.equal(revised.columns,640*512)
 assert.deepEqual(revised.order,['y','z','x'])
 assert.equal(revised.modded,revised.columns*revised.order.length)
 assert.equal(sample.sourceUnchanged,true)
 assert.equal(sample.columns,32*32)
 assert.deepEqual(sample.states,['y','x','z'].map(band))
 assert.equal(sample.modded,sample.columns*sample.states.length)
 const summary={}
 for(const [example,proof] of selected){
  const key=cityCases[example]
  const {phases,fixture,elapsedMs}=proof
  const order=key==='bundle'?['bundleCheck','bundleApply','bundleUndo']:[key==='strata'?'cityCatalog':'example']
  assert.deepEqual(phases.map(row=>row.game.phase),order)
  assert.equal(proof.sourceUnchanged,true)
  assert.ok(elapsedMs>0&&fixture.chunks>0&&fixture.chunks<=8192)
  assert.equal(fixture.blocks,fixture.chunks*98304)
  assert.equal(fixture.biomeCells,fixture.chunks*1536)
  for(const {game,postSave} of phases){
   matchCity(game,fixture)
   volume(postSave,fixture)
   assert.equal(postSave.unexpected,0)
   if(key!=='bundle')unchanged(postSave,fixture)
  }
  if(key!=='city'){
   assert.equal(proof.registry.mod,'mcarcher_strata')
   assert.equal(proof.registry.version,'0.1.0')
   assert.deepEqual(proof.registry.block,block)
  }
  // Only the source world ships as a ZIP. The two generated worlds must
  // match both the published archive hash and the project used to build it.
  if(key==='strata-source')assert.equal(proof.archiveSHA256,exampleHash(example))
  if(key==='bundle')assert.equal(proof.archiveSHA256,selected.get('v0.9-city.zip').archiveSHA256)
  if(key==='scale'||key==='city'){
   const {game,finished}=key==='scale'?scale:json(path.join(verification,'v0.9-city.json'))
   assert.equal(exampleHash('v0.9-'+key+'.mcs'),finished.sha256)
   assert.equal(proof.archiveSHA256,game.sha256)
   assert.deepEqual(fixture.spawn,game.verified.spawn)
   assert.equal(fixture.blocks,game.verified.cells)
   assert.equal(fixture.biomeCells,game.verified.quarts)
   assert.equal(game.verified.blockDifferences+game.verified.biomeDifferences,0)
  }
  const data=phases[0].game
  if(key==='strata'){
   assert.equal(data.item,block.id)
   assert.equal(data.rotations,2)
   assert.equal(data.miningStates,3)
  }
  if(key==='strata-source'||key==='scale'){
   assert.deepEqual(Object.keys(data.modded).sort(),Object.keys(block.physics).sort())
   const total=Object.values(data.modded).reduce((n,m)=>n+m,0)
   if(key==='strata-source'){
    assert.equal(proof.archiveSHA256,sample.sha256)
    assert.equal(fixture.chunks,sample.chunks)
    assert.deepEqual(fixture.spawn,{x:-16,y:65,z:16})
    for(const state of sample.states)assert.equal(data.modded[state],sample.columns)
    assert.equal(total,sample.modded)
   }else{
    for(const axis of revised.order)assert.equal(data.modded[band(axis)],scaleRock[axis],band(axis))
    assert.equal(total+scaleRock.replaced,revised.modded)
   }
  }
  if(key==='bundle')checkBundle(proof,selected.get('v0.9-city.zip').fixture,revised.order.map(band))
  summary[key]={file:'v0.9-'+key+'-forge.json',sha256:digest(encode(proof)),elapsedMs,
   phases:order,chunks:fixture.chunks,blocks:fixture.blocks,biomeCells:fixture.biomeCells}
 }
 return summary
}

function packetChunks(data,part,seen){
 const {changes,biomeChanges=[]}=data
 assert.equal(changes.length+biomeChanges.length,part.count)
 assert.equal(biomeChanges.length,part.biomeCount)
 const chunks=new Set()
 // Block positions and quart positions use different units, including for
 // negative coordinates. A chunk and all its underground cells stay together.
 for(const [rows,shift] of [[changes,4],[biomeChanges,2]])
  for(const row of rows)chunks.add((row[0]>>shift)+','+(row[2]>>shift))
 assert.equal(chunks.size,part.chunks)
 for(const key of chunks){
  assert(!seen.has(key),'Split chunk '+key)
  seen.add(key)
 }
}

function cityRecords(log){
 const records=gameProofs(log,Object.keys(cityCases).length)
 const proofs=records.map(r=>r.proof)
 const summary=checkCity(proofs)
 for(const {proof,folder} of records){
  // The actual generated archive stays with its GameTest run, including
  // the separate reference used by the linked construction test.
  const key=cityCases[proof.example]
  if(key==='city'||key==='scale'||key==='bundle'){
   const zip=key==='bundle'?'v0.9-city.zip':proof.example
   assert.equal(fileHash(path.join(folder,zip)),proof.archiveSHA256)
  }
  const original=path.join(folder,'original')
  const hash=createHash('sha256')
  const files=['level.dat',...fs.readdirSync(path.join(original,'region')).sort().map(f=>'region/'+f)]
  for(const file of files)hash.update(file).update(fs.readFileSync(path.join(original,file)))
  assert.equal(hash.digest('hex'),proof.sourceSHA256)
  const seen=new Set()
  for(const [name,packet] of Object.entries(proof.fixture.bundle??{})){
   const bytes=fs.readFileSync(path.join(folder,'export',name+'.json'))
   assert.equal(digest(bytes),packet.sha256)
   packetChunks(JSON.parse(bytes.toString('utf8')),packet,seen)
  }
 }
 return {summary,proofs}
}

function archive(directory){
 const version=require('../package.json').version
 const dir=fs.realpathSync(directory)
 assert.equal(path.dirname(dir),fs.realpathSync(path.join(root,'.qa')))
 assert(path.basename(dir).startsWith('v'+version+'-')&&path.basename(dir).endsWith('-all'))
 const log=name=>read(path.join(dir,name+'.log'))
 const commands=json(path.join(dir,'results.json'))
 checkCommands(version,commands)
 const report={version,core:[],desktop:[],scenes:[],forge:[],tests:{},
  environment:{node:process.version,platform:process.platform,arch:process.arch}}
 for(const c of commands){
  const key=c.name.startsWith('qa-')?'scenes':c.name.startsWith('desktop-')?'desktop':c.name.startsWith('forge-')?'forge':'core'
  report[key].push(c)
  const content=log(c.name)
  if(key==='scenes')checkPackScene(c.name.slice(3),content)
  if(['test','smoke','desktop-test'].includes(c.name))report.tests[c.name]=testCounts(content,c.name,{strict:true})
  if(key==='forge')assert(content.includes('BUILD SUCCESSFUL'),c.name)
 }
 report.distinctPassed=report.tests.test.pass+report.tests['desktop-test'].pass
 report.smokeIncludedInMain=true
 const town=log('forge-town').split(/\r?\n/).map(l=>l.match(/All \d+ required tests passed :\)|^Verified .+/)?.[0]).filter(Boolean)
 assert(town.some(s=>s.includes('required tests passed')))
 const mcp=json(path.join(forge,'mcp/report.json'))
 assert(mcp.checked>0&&mcp.rollbackRows===mcp.checked&&log('forge-mcp').includes(mcp.sha256))
 const game={minecraft:'1.20.1',forge:'47.4.0',mod:'0.2.0',town,mcp}
 const files=new Map()
 if(commands.some(c=>c.name==='forge-terrain')){
  game.terrain=phases(log('forge-terrain'),['interrupt','apply','undo'])
  game.linkedBundle=phases(log('forge-linked-bundle'),['bundleApply','bundleUndo'])
 }
 if(commands.some(c=>c.name==='forge-city')){
  report.scaleRock=strataReadback(log('test'))
  report.cityPlanning=cityScreens(path.join(dir,'city-planning'))
  const {summary,proofs}=cityRecords(log('forge-city'))
  game.city=summary
  for(const proof of proofs)files.set(summary[cityCases[proof.example]].file,proof)
 }
 files.set('v'+version.split('.').slice(0,2).join('.')+'-forge.json',game)
 files.set('v'+version+'.json',report)
 for(const [name,value] of files)fs.writeFileSync(path.join(verification,name),encode(value))
 console.log(version,commands.length,'commands,',report.distinctPassed,'tests plus desktop scenarios and Forge')
}

module.exports={requiredCommands,checkCommands,checkPackScene,testCounts,cityScreens,checkCity,cityRecords,phases,strataReadback,packetChunks}
if(require.main===module){
 if(process.argv[2]==='--city-log'){
  const log=read(process.argv[3])
  assert(log.includes('BUILD SUCCESSFUL'),'verifyCity did not complete')
  const {summary,proofs}=cityRecords(log)
  for(const proof of proofs){
   const {file}=summary[cityCases[proof.example]]
   fs.writeFileSync(path.join(verification,file),encode(proof))
  }
  console.log('Verified '+proofs.length+' Forge city reports')
 }else archive(process.argv[2])
}
