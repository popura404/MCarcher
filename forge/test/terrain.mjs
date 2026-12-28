// Three protocol combinations against a disposable copy of an actual export.
// Repeat in fresh JVMs so an unsaved in-memory change cannot pass as a reload.
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import {createHash} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import writer from '../../world/new-world.cjs'
import storage from '../../world/index.cjs'
import {root,java,cp,launchGameTest} from './forge-runtime.mjs'
import {writeExpectations,compareWorld,extractExample} from './export-audit.mjs'
import {compileLinked,verifyLinked} from './linked-packets.mjs'

const started=performance.now()
const verification=path.join(root,'build/verification')
const temp=await fs.mkdtemp(path.join(verification,'terrain-'))
const classes=path.join(temp,'classes'),host=path.join(temp,'game'),world=path.join(host,'world')
const config=path.join(host,'config/mapstudio')
const original=path.join(temp,'original')
const cityBundle=process.argv[2]==='--city-bundle'
const bundleMode=process.argv[2]==='--bundle'||cityBundle
const cityCatalog=process.argv[2]==='--strata-catalog'
const example=bundleMode||cityCatalog?undefined:process.argv[2]
const strata=cityCatalog||cityBundle||example==='v0.9-scale.zip'||example==='v0.9-strata-source.zip'
const cityEdition=strata||example==='v0.9-city.zip'
const write=(name,obj)=>fs.writeFile(name,typeof obj==='string'?obj:JSON.stringify(obj))
const read=async file=>JSON.parse(await fs.readFile(file,'utf8'))
const wetland='mapstudio:fixture_wetland'
const beam=axis=>'mapstudio:fixture_beam[axis='+axis+']'
const plains='minecraft:plains'
const air='minecraft:air'
const fresh=(palette,changes)=>({format:'mc-map-patch-1',dataVersion:3465,dimension:'minecraft:overworld',palette,changes})
const mixed=(palette,changes,biomePalette,biomeChanges)=>({...fresh(palette,changes),format:'mc-map-patch-2',biomePalette,biomeChanges})
const legacy=fresh([air,beam('x'),beam('y'),beam('z')],[[0,65,-12,1,0],[1,65,-12,2,0],[2,65,-12,3,0]])
const quarts=mixed([],[],[plains,'minecraft:lush_caves'],[
  [-1,-1,0,1,0],[-1,0,0,1,0],[0,0,-1,1,0],[0,-1,-1,1,0]
])
const both=mixed([air,beam('z'),'minecraft:stone','minecraft:granite'],
  [[20,65,20,1,0],[800,0,-800,3,2],[-20,65,16,1,0]],
  [plains,wetland,'minecraft:river','minecraft:forest'],[[5,16,5,1,0],[200,-1,-200,3,2],[-5,16,4,2,0]])
const interrupt=mixed(['minecraft:stone','minecraft:granite'],
  Array.from({length:2050},(_,i)=>[16+(i&15),10+(i>>8),16+((i>>4)&15),1,0]),
  [plains,'minecraft:meadow'],Array.from({length:600},(_,i)=>[4+(i&3),-16+(i>>4),4+((i>>2)&3),1,0]))
const packets={legacy,quarts,mixed:both}
let linked

async function setup(){
  console.log('Forge export test in '+temp)
  await fs.cp(path.join(verification,'exploded'),classes,{recursive:true,errorOnExist:true,force:false,
    filter:src=>!cityEdition||!/^StudioGameTests.*\.class$/.test(path.basename(src))})
  // This fixture is provided only by the matching test instance. The release
  // jar contains neither the beam nor this datapack biome.
  const biomes=path.join(classes,'data/mapstudio/worldgen/biome')
  await fs.mkdir(biomes,{recursive:true})
  if(!cityEdition)await write(path.join(biomes,'fixture_wetland.json'),{
    has_precipitation:true,temperature:0.8,downfall:0.9,
    effects:{fog_color:12638463,water_color:4159204,water_fog_color:329011,sky_color:7907327},
    spawners:{},spawn_costs:{},carvers:{},features:[]
  })
  await fs.mkdir(config,{recursive:true})
  await fs.mkdir(path.join(host,'gameteststructures'))
  await fs.copyFile(path.join(root,'src/gametest/empty.snbt'),path.join(host,'gameteststructures/empty.snbt'))
  await write(path.join(host,'config/fml.toml'),'versionCheck = false\nmaxThreads = 2\n')
  await write(path.join(host,'server.properties'),'level-name=world\nlevel-type=minecraft:flat\ngenerate-structures=false\n')
}

async function createFixture(){
  const {terrainPatch}=await import('../../tests/fixtures/forge-terrain.mjs')
  const catalog=await read(path.join(verification,'game/config/mapstudio/catalog.json')).catch(error=>{
    if(error.code==='ENOENT')throw Error('Run verifySavedTown before verifyTerrain to export the test registry.')
    throw error
  })
  const vanilla=await read(path.join(root,'../data/biomes-1.20.1.json'))
  assert.deepEqual(catalog.biomes.filter(id=>id.startsWith('minecraft:')),vanilla)
  const sample=catalog.blocks.find(b=>b.id==='mapstudio:fixture_beam')
  for(const axis of ['x','y','z'])assert.equal(sample.physics[beam(axis)].support,true)
  const lake=structuredClone(await terrainPatch())
  assert.equal(lake.biomeChanges.length,8)
  const remote=mixed([],[],['minecraft:river'],[[200,-1,-200,0,-1]])
  for(const axis of [0,1,2]){
    lake.palette.push(beam('xyz'[axis]))
    lake.changes.push([-6+axis,65,9,lake.palette.length-1,-1])
  }
  // In the same unobserved chunk as the remote patch, encode a multi-entry
  // subterranean palette, including a modded environment.
  remote.biomePalette.push(wetland)
  remote.biomeChanges.push([201,-1,-200,1,-1])
  const info=await writer.createFlatWorld({
    parent:temp,folder:'original',name:'MCarcher Terrain QA',ground:64,spawn:{x:0,y:65,z:0},spawnRadius:3,
    patch:[JSON.stringify(remote),JSON.stringify(lake)],modBlocks:catalog.blocks,modBiomes:[...vanilla,wetland]
  })
  await write(path.join(config,'interrupt.json'),interrupt)
  return {name:info.name,ground:info.ground,designChanges:info.changes,designBiomes:info.biomeChanges}
}

async function createPackets(){
  // Use the registry exported by the first JVM, including the datapack
  // biome and the three modded block states. No JAR scanning or guesses.
  const catalog=await read(path.join(config,'catalog.json'))
  const vanilla=await read(path.join(root,'../data/biomes-1.20.1.json'))
  assert.deepEqual(catalog.biomes,[...vanilla,wetland].sort())
  const bad={
    unregistered:{...both,biomePalette:[plains,'mapstudio:not_registered','minecraft:river','minecraft:forest']},
    conflict:{...both,biomeChanges:[[5,16,5,1,2]]},
    absent:{...both,biomeChanges:[[16000,16,-16000,1,0]]},
    downgrade:{...both,format:'mc-map-patch-1'},
    badcell:{...both,biomeChanges:[[5,16,5,1,0],[5,16,5,2,0]]},
    noexpected:{...both,biomeChanges:[[5,16,5,1,-1]]}
  }
  linked=await compileLinked(original,packets,catalog)
  for(const [name,p] of Object.entries(packets)){
    const actual=linked.packets[name]
    assert.equal(actual.format,p.format)
    assert.deepEqual(values(actual),values(p))
  }
  await verifyLinked(original,linked,false)
  for(const [name,p] of Object.entries({...linked.packets,...bad}))await write(path.join(config,name+'.json'),p)
  return {blocks:catalog.blocks.length,biomes:catalog.biomes.length,
    observations:catalog.blocks.reduce((n,b)=>n+Object.keys(b.physics??{}).length,0)}
}

async function oldContract(){
  const legacyJar=path.join(root,'../release/mapstudio-forge-1.20.1-0.1.0.jar')
  const gson=cp.find(s=>/^gson-\d.*\.jar$/.test(path.basename(s)))
  assert(gson,'missing Gson on the Forge classpath')
  const prior=path.join(temp,'prior')
  await fs.mkdir(prior)
  const args=['-proc:none','-encoding','UTF-8','-d',prior]
  const classpath=[prior,gson]
  const released=await fs.readFile(legacyJar).catch(err=>{if(err.code!=='ENOENT')throw err})
  if(released&&createHash('sha256').update(released).digest('hex')===
      '1db275a5d7403e03b63fbab288e7918a69a19ad0ef01451c92b6c0440a44f537'){
    classpath.push(legacyJar)
  }else{
    // The old binary is not tracked. A full checkout still has its exact parser.
    const source=execFileSync('git',['show','d169f2ae7ae21f92afd8242a4dd1130fa48dfc44:forge/src/main/java/dev/mapstudio/Patch.java'],{cwd:root,windowsHide:true})
    await fs.writeFile(path.join(prior,'Patch.java'),source)
    args.push(path.join(prior,'Patch.java'))
  }
  const classArgs=['-classpath',classpath.join(path.delimiter)]
  const options={cwd:root,windowsHide:true,stdio:'inherit'}
  execFileSync(java('javac'),[...classArgs,...args,'test/LegacyContract.java'],options)
  execFileSync(java('java'),[...classArgs,'dev.mapstudio.LegacyContract',...Object.keys(packets).map(k=>path.join(config,k+'.json'))],options)
  return classpath.includes(legacyJar)?'Forge 0.1.0 JAR':'d169f2a Patch.java'
}

function values(p,inverse=false){
  const result=[]
  for(const bio of [false,true]){
    const palette=bio?p.biomePalette:p.palette
    for(const [x,y,z,next,old] of (bio?p.biomeChanges:p.changes)??[]){
      result.push([bio?1:0,x,y,z,palette[inverse?old:next],palette[inverse?next:old]].join('|'))
    }
  }
  return result.sort()
}

async function journal(id,expected){
  assert.match(id,/^\d{8}-\d{6}-[0-9a-f-]{12}$/)
  const file=path.join(world,'mapstudio/history',id)
  const inverse=await read(file+'.json')
  const progress=await fs.readFile(file+'.progress')
  assert.equal(progress.length%8,0)
  const log=[]
  for(let i=0;i<progress.length;i+=8){
    const n=progress.readInt32BE(i)
    assert.equal(~n,progress.readInt32BE(i+4))
    log.push(n)
  }
  assert.equal(log.at(-1),expected)
  return {inverse,log}
}

function prefix(packet,count){
  // interrupt is one chunk enumerated in canonical Y, Z, X order.
  assert(count>packet.changes.length&&count<packet.changes.length+packet.biomeChanges.length)
  return {...packet,biomeChanges:packet.biomeChanges.slice(0,count-packet.changes.length)}
}

// Compare the journal in canonical chunk/Y/Z/X order. Keep only references
// to the input rows even when the bundle approaches half a million entries.
function compareJournal(input,saved,reverse){
  for(const biome of [false,true]){
    const shift=biome?2:4
    const palette=biome?input.biomePalette:input.palette
    const names=biome?saved.biomePalette:saved.palette
    const before=(biome?input.biomeChanges:input.changes)??[]
    const after=(biome?saved.biomeChanges:saved.changes)??[]
    assert.equal(after.length,before.length)
    const rows=before.slice().sort((a,b)=>(a[0]>>shift)-(b[0]>>shift)||(a[2]>>shift)-(b[2]>>shift)||
      a[1]-b[1]||a[2]-b[2]||a[0]-b[0])
    for(let i=0;i<rows.length;i++){
      const [x,y,z,to,from]=rows[i],row=after[i]
      if(row[0]!==x||row[1]!==y||row[2]!==z||names[row[3]]!==palette[reverse?from:to]||
         names[row[4]]!==palette[reverse?to:from])assert.fail((biome?'biome':'block')+' journal mismatch '+[x,y,z])
    }
  }
}

async function verifyHistory(phase,report){
  const writes={}
  if(phase==='interrupt'){
    const aborted=await journal(report.interruptedJournal,report.interrupted)
    assert.deepEqual(values(aborted.inverse),values(interrupt,true))
    assert.deepEqual(aborted.log,[2048,2650,report.interrupted])
    // Simulate a torn, uncommitted trailer after the last complete record.
    // Only touch the isolated world's journal while the JVM is stopped.
    const file=path.join(world,'mapstudio/history',report.interruptedJournal+'.progress')
    const trailer=Buffer.alloc(4)
    trailer.writeInt32BE(2650)
    await fs.appendFile(file,trailer)
    return {interrupted:aborted.log,trailerBytes:trailer.length}
  }
  for(const [name,p] of Object.entries(bundleMode?linked.packets:packets)){
    const {inverse,log}=await journal(report.journals[name],p.changes.length+(p.biomeChanges?.length??0))
    assert.equal(inverse.format,p.format)
    compareJournal(p,inverse,phase==='apply'||phase==='bundleApply')
    writes[name]=log
  }
  if(phase==='apply'){
    const part=await journal(report.cancelledJournal,report.cancelled)
    assert.deepEqual(values(part.inverse),values(interrupt,true))
    assert.deepEqual(part.log,[2048,2650,report.cancelled])
    writes.cancelled=part.log
    const recovery=await journal(report.recoveryJournal,report.recovered)
    assert.deepEqual(values(recovery.inverse),values(prefix(interrupt,report.recovered)))
    writes.recovery=recovery.log
  }
  return writes
}

async function sourceHash(){
  const digest=createHash('sha256')
  const files=['level.dat',...(await fs.readdir(path.join(original,'region'))).sort().map(name=>'region/'+name)]
  for(const file of files)digest.update(file).update(await fs.readFile(path.join(original,file)))
  return digest.digest('hex')
}

await setup()
let input,legacyReader,registry,archiveSHA256
async function archiveHash(name){
  assert.match(name,/^[A-Za-z0-9._-]+\.zip$/)
  const file=path.join(root,'../docs/examples',name)
  const digest=createHash('sha256')
  const handle=await fs.open(file,'r')
  try{
    for await(const data of handle.createReadStream({autoClose:false}))digest.update(data)
  }finally{await handle.close()}
  return digest.digest('hex')
}
if(cityCatalog){
  const info=await writer.createFlatWorld({parent:temp,folder:'original',name:'MCarcher Strata QA',ground:64,
    spawn:{x:0,y:65,z:0},spawnRadius:1,patch:fresh(['minecraft:stone'],[[0,60,0,0,-1]])})
  input={name:info.name,ground:info.ground}
}else if(example){
  archiveSHA256=await archiveHash(example)
  await extractExample(example,original)
  const world=await storage.openWorld(original)
  try{
    const {readNBT}=await import('../../engine/nbt.ts')
    const data=(await readNBT(await fs.readFile(path.join(original,'level.dat')))).Data
    const layers=data.WorldGenSettings.dimensions['minecraft:overworld'].generator.settings.layers
    input={name:world.info.name,ground:layers.reduce((n,layer)=>n+layer.height,0)-65}
  }finally{await world.close()}
}else if(cityBundle){
  const {createCityBundle}=await import('./city-bundle.mjs')
  archiveSHA256=await archiveHash('v0.9-city.zip')
  const prepared=await createCityBundle(temp,original,config)
  input=prepared.input
  linked=prepared.linked
  await verifyLinked(original,linked,false)
}else if(bundleMode){
  const {createBundle}=await import('./bundle.mjs')
  const catalog=await read(path.join(verification,'game/config/mapstudio/catalog.json'))
  const prepared=await createBundle(temp,original,config,catalog)
  input=prepared.input
  linked=prepared.linked
  await verifyLinked(original,linked,false)
}else{
  input=await createFixture()
}
const fixture={...input,...await writeExpectations(original,path.join(host,'expected.bin'))}
await write(path.join(host,'fixture.json'),fixture)
const sha256=await sourceHash()
await fs.cp(original,world,{recursive:true,errorOnExist:true,force:false})
const phases=[]
const sequence=cityCatalog?['cityCatalog']:example?['example']:
  cityBundle?['bundleCheck','bundleApply','bundleUndo']:bundleMode?['bundleApply','bundleUndo']:['interrupt','apply','undo']
for(const phase of sequence){
  await write(path.join(host,'phase.txt'),phase)
  const {x,y,z}=fixture.spawn
  await launchGameTest({host,classes,modId:'mapstudio',namespace:'mapstudio_terrain',spawn:[x,y,z],strata})
  const result=await read(path.join(host,phase+'.json'))
  assert.equal(result.phase,phase)
  for(const key of ['chunks','blocks','biomeCells'])assert.equal(result[key],fixture[key])
  const checkOnly=phase==='bundleCheck'
  const checkpoint=example||cityCatalog||checkOnly?undefined:await verifyHistory(phase,result)
  if(strata&&(!cityBundle||checkOnly))registry=await checkStrata(result)
  const applied=phase==='apply'||phase==='bundleApply'
  const changed=phase==='interrupt'?[prefix(interrupt,result.interrupted)]:applied?Object.values(bundleMode?linked.packets:packets):[]
  const postSave=await compareWorld(original,world,changed)
  let cityReadback
  if(cityBundle){
    const names=Object.keys(linked.packets)
    for(const name of names)assert.equal(result[name+'Preflight'],true)
    assert.deepEqual(Object.keys(result.journals),checkOnly?[]:applied?names:names.reverse())
    const commands=names.flatMap(name=>{
      const inspect='/mapstudio check '+name,apply='/mapstudio apply '+name+' confirm'
      if(checkOnly)return [inspect]
      if(applied)return [inspect,apply]
      const undo='/mapstudio undo '+phases.at(-1).game.journals[name]
      return [apply,undo,undo+' confirm']
    })
    assert.deepEqual(result.commands,commands)
    if(!checkOnly){
      for(const field of ['chunks','blocks','biomeCells'])assert.equal(result.cityReadback[field],fixture.city[field])
      assert.equal(result.cityReadback.mismatches,0)
    }
    if(applied)cityReadback=await compareWorld(path.join(temp,'city'),world,[])
  }
  if(phase==='interrupt'){
    registry=await createPackets()
    legacyReader=await oldContract()
  }
  const history=linked?await verifyLinked(world,linked,applied):undefined
  assert.equal(await sourceHash(),sha256,'original save was modified')
  const harnessRestored=await read(path.join(host,'harness-'+phase+'.json'))
  assert(harnessRestored[1]>0&&harnessRestored[1]<=11,'unexpected success beacon size')
  phases.push({game:result,checkpoint,postSave,history,harnessRestored,cityReadback})
  console.log('Post-save '+phase,postSave)
}
if(example)assert.equal(await archiveHash(example),archiveSHA256,'example ZIP changed during verification')
if(cityBundle)assert.equal(await archiveHash('v0.9-city.zip'),archiveSHA256,'city ZIP changed during verification')
const label=example??(cityCatalog?'strata catalog':cityBundle?'linked city bundle':bundleMode?'linked bundle':'T4 T8 T10 T11')
const result={example:label,fixture,registry,legacyReader,archiveSHA256,sourceSHA256:sha256,sourceUnchanged:true,phases}
if(cityEdition)result.elapsedMs=Math.round(performance.now()-started)
await write(path.join(temp,'verified.json'),JSON.stringify(result,null,2)+'\n')
console.log('Forge export report '+path.join(temp,'verified.json'))

async function checkStrata(result){
  const id='mcarcher_strata:banded_stone'
  if(cityCatalog){
    assert.equal(result.item,id)
    assert.equal(result.rotations,2)
    assert.equal(result.miningStates,3)
  }
  const captured=path.join(root,'src/strata/catalog.json')
  let catalog
  if(cityCatalog||cityBundle){
    const full=await read(path.join(config,'catalog.json'))
    assert.deepEqual(full.blocks.filter(b=>!b.id.startsWith('minecraft:')).map(b=>b.id),[id])
    assert.deepEqual(full.biomes,await read(path.join(root,'../data/biomes-1.20.1.json')))
    // Keep the add-on record only. All shipped vanilla definitions and
    // biomes are provided by the editor. Do not export any GameTest IDs.
    catalog={format:full.format,minecraft:full.minecraft,dataVersion:full.dataVersion,
      blocks:full.blocks.filter(b=>b.id===id)}
  }else catalog=await read(captured)
  assert.equal(catalog.blocks.length,1)
  const [rock]=catalog.blocks
  assert.equal(rock.id,id)
  for(const axis of ['x','y','z']){
    const name=id+'[axis='+axis+']'
    assert.equal(rock.physics[name].support,true)
    assert.equal(rock.physics[name].paintable,true)
    if(!cityCatalog&&!cityBundle)assert.ok(result.modded[name]>0,'missing '+name+' in exported world')
    if(example==='v0.9-strata-source.zip')assert.equal(result.modded[name],1024)
  }
  if(cityCatalog||cityBundle){
    if(cityCatalog&&process.argv.includes('--save'))await write(captured,JSON.stringify(catalog,null,2)+'\n')
    assert.deepEqual(catalog,await read(captured))
  }
  return {mod:'mcarcher_strata',version:'0.1.0',block:rock}
}
