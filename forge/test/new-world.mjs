// Run with Node 22.6+ from forge/ after one existing ForgeGradle userdev build.
// No Gradle daemon, download, client or user save is needed. JAVA_HOME must be JDK 17.
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import {fileURLToPath} from 'node:url'
import path from 'node:path'
import {execFileSync} from 'node:child_process'
import {makeBuilding,makeRoad,canonicalState,generate} from '../../engine/index.ts'
import {readNBT} from '../../engine/nbt.ts'
import storage from '../../world/index.cjs'
import writer from '../../world/new-world.cjs'

const root=fileURLToPath(new URL('../',import.meta.url))
const cpFile=path.join(root,'build/classpath/runGameTestServer_minecraftClasspath.txt')
const temp=path.join(root,'build/verification/new-world')
const host=path.join(temp,'host'),classes=path.join(temp,'classes'),saves=path.join(temp,'saves')
const java=tool=>path.join(process.env.JAVA_HOME,'bin',tool+(process.platform==='win32'?'.exe':''))
const cp=(await fs.readFile(cpFile,'utf8')).trim().split(/\r?\n/)
const mod=/^(?:bootstraplauncher|securejarhandler|asm(?:-commons|-util|-analysis|-tree)?|JarJarFileSystems)-[0-9].*\.jar$/
const modules=cp.filter(s=>mod.test(path.basename(s))).join(path.delimiter)
const quoted=s=>'"'+s.replaceAll('\\','/')+'"'
assert.ok(modules.includes('bootstraplauncher'))
for(const dir of [saves,path.join(host,'config'),path.join(host,'gameteststructures'),path.join(classes,'META-INF')])
  await fs.mkdir(dir,{recursive:true})
const write=(file,data)=>fs.writeFile(path.join(host,file),typeof data==='string'?data:JSON.stringify(data))

async function compile(){
  // Limit javac separately and wait for it to exit before starting the test JVM.
  const args=path.join(temp,'compile.args')
  await fs.writeFile(args,['-proc:none','-encoding','UTF-8','-classpath',quoted(cp.join(path.delimiter)),
    '-d',quoted(classes),'src/main/java/dev/mapstudio/States.java','src/main/java/dev/mapstudio/Patch.java',
    'test/NewWorldGameTests.java'].join('\n'))
  execFileSync(java('javac'),['-J-Xmx288m','-J-XX:ActiveProcessorCount=2','@'+args],
    {cwd:root,stdio:'inherit',windowsHide:true})
}

async function prepare(){
  const catalog=JSON.parse(await fs.readFile(path.join(root,'../data/blocks-1.20.1.json'),'utf8')).blocks
  const defaults=new Map(catalog.map(b=>[b.id,b.defaultState]))
  const ground=64, edits=new Map(),palette=['minecraft:air']
  function place(x,y,z,state){
    let name=canonicalState(state)
    if(!name.includes('['))name=defaults.get(name)
    if(!palette.includes(name))palette.push(name)
    edits.set([x,y,z].join(','),[x,y,z,palette.indexOf(name),-1])
  }
  generate([
    makeBuilding('A',-16,ground,-16),
    makeBuilding('B',18,ground,-23,{rotation:90}),
    makeRoad('main',[{x:-30,y:ground,z:15},{x:63,y:ground,z:15}],{lamps:true}),
    makeRoad('branch',[{x:11,y:ground,z:15},{x:11,y:ground,z:43}],{width:5,sidewalk:1})
  ],place)
  place(5,-63,-30,'minecraft:gold_block')
  place(6,-16,-30,'minecraft:emerald_block')
  place(7,64,-30,'minecraft:water[level=0]')
  place(8,65,-30,'minecraft:oak_log[axis=x]')
  place(9,65,-30,'minecraft:oak_stairs[facing=south,half=top,shape=straight,waterlogged=false]')
  const colors='white orange magenta light_blue yellow lime pink gray light_gray cyan purple blue brown green red black'.split(' ')
  colors.forEach((color,x)=>place(x,65,-29,'minecraft:'+color+'_concrete'))
  const patch={format:'mc-map-patch-1',dimension:'minecraft:overworld',dataVersion:3465,palette,changes:[...edits.values()]}
  const save=await writer.createFlatWorld({parent:saves,name:'方域 QA 平地',ground,
    spawn:{x:-23,y:65,z:15},patch})
  const outside=[[-49,15],[80,15],[16,-49],[11,64]]
  const read=await storage.openWorld(save.path)
  try{
    for(const [x,z] of outside)assert.equal(await read.getChunk(x>>4,z>>4,true),null)
  }finally{await read.close()}
  await write('fixture.json',{folder:path.basename(save.path),name:save.name,ground,spawn:save.spawn,outside})
  await write('patch.json',patch)
  console.log('Prepared generated world',save)
}

async function launch(){
  await fs.writeFile(path.join(classes,'META-INF/mods.toml'),
    'modLoader="javafml"\nloaderVersion="[47,48)"\nlicense="All Rights Reserved"\n[[mods]]\n'+
    'modId="mapstudioworldqa"\nversion="0.1"\ndisplayName="MCarcher save QA"\n')
  await fs.copyFile(path.join(root,'src/gametest/empty.snbt'),path.join(host,'gameteststructures/empty.snbt'))
  await write('config/fml.toml','versionCheck = false\nmaxThreads = 2\n')
  // Keep the GameTest host separate from the save under test.
  const hostSettings={biome:'minecraft:plains',features:false,lakes:false,structure_overrides:[],
    layers:[{height:1,block:'minecraft:bedrock'},{height:2,block:'minecraft:dirt'},{height:1,block:'minecraft:grass_block'}]}
  await write('server.properties','level-type=minecraft:flat\ngenerator-settings='+JSON.stringify(hostSettings)+'\n')
  const args=path.join(temp,'launch.args')
  await fs.writeFile(args,[
    '-Xms128m','-Xmx1200m','-XX:ActiveProcessorCount=3','-Dfile.encoding=UTF-8','-Djava.net.preferIPv6Addresses=system',
    '-Dforge.enabledGameTestNamespaces=mapstudioworldqa',quoted('-DlegacyClassPath.file='+cpFile),
    '-DignoreList=bootstraplauncher,securejarhandler,asm-commons,asm-util,asm-analysis,asm-tree,asm,JarJarFileSystems,client-extra,fmlcore,javafmllanguage,lowcodelanguage,mclanguage,forge-',
    '-DmergeModules=jna-5.10.0.jar,jna-platform-5.10.0.jar',
    '-p',quoted(modules),'--add-modules','ALL-MODULE-PATH',
    '--add-opens','java.base/java.util.jar=cpw.mods.securejarhandler',
    '--add-opens','java.base/java.lang.invoke=cpw.mods.securejarhandler',
    '--add-exports','java.base/sun.security.util=cpw.mods.securejarhandler',
    '--add-exports','jdk.naming.dns/com.sun.jndi.dns=java.naming',
    '-classpath',quoted(cp.join(path.delimiter)),'cpw.mods.bootstraplauncher.BootstrapLauncher',
    '--launchTarget','forgegametestserveruserdev','--gameDir','.',
    '--fml.forgeVersion','47.4.0','--fml.mcVersion','1.20.1','--fml.forgeGroup','net.minecraftforge',
    '--fml.mcpVersion','20230612.114412'
  ].join('\n'))
  execFileSync(java('java'),['@'+args],{cwd:host,windowsHide:true,stdio:'inherit',
    env:{...process.env,MOD_CLASSES:'mapstudioworldqa%%'+classes,MCP_MAPPINGS:path.join(root,'build/createSrgToMcp/output.srg')}})
}

async function verify(){
  const json=async name=>JSON.parse(await fs.readFile(path.join(host,name+'.json'),'utf8'))
  const input=await json('fixture'),packet=await json('patch'),report=await json('runtime')
  assert.equal(report.designPositions,packet.changes.length)
  assert.equal(report.worldName,input.name)
  assert.deepEqual(report.spawn,input.spawn)
  assert.equal(report.flatLayers,input.ground+65)
  assert.equal(report.outsideChecks,input.outside.length)
  const read=await storage.openWorld(path.join(saves,input.folder)),chunks=new Map()
  async function chunk(x,z){
    const k=[x>>4,z>>4].join(',')
    if(!chunks.has(k))chunks.set(k,await read.getChunk(x>>4,z>>4,true))
    return chunks.get(k)
  }
  try{
    for(const [x,y,z,n] of packet.changes){
      const value=storage.blockAt(await chunk(x,z),x,y,z)
      assert.equal(value,packet.palette[n],'post-save design at '+[x,y,z])
    }
    for(const [x,z] of input.outside){
      const section=await chunk(x,z)
      assert.equal(storage.blockAt(section,x,input.ground,z),'minecraft:grass_block[snowy=false]')
      assert.equal(storage.blockAt(section,x,input.ground+1,z),'minecraft:air')
    }
  }finally{await read.close()}
  await write('verified.json',{...report,folder:input.folder,postSaveChecked:packet.changes.length})
  console.log('Verified post-save blocks and previously absent chunks',report)
}

// Compare a fresh export with the native LevelStorageAccess rewrite, without launching a JVM.
async function compare(){
  const input=JSON.parse(await fs.readFile(path.join(host,'fixture.json'),'utf8'))
  const packet=JSON.parse(await fs.readFile(path.join(host,'patch.json'),'utf8'))
  const native=(await readNBT(await fs.readFile(path.join(saves,input.folder,'level.dat')))).Data
  const fresh=await writer.createFlatWorld({parent:saves,name:input.name,ground:input.ground,spawn:input.spawn,patch:packet})
  const encoded=(await readNBT(await fs.readFile(path.join(fresh.path,'level.dat')))).Data
  for(const key of ['DragonFight','DataVersion','LevelName','SpawnX','SpawnY','SpawnZ','Difficulty'])
    assert.deepEqual(encoded[key],native[key],key)
  // A dedicated test host may apply its own game mode when attaching a ServerLevel.
  assert.equal(encoded.GameType,1)
  const runtime=JSON.parse(await fs.readFile(path.join(host,'runtime.json'),'utf8'))
  if(runtime.serverMode!==undefined)assert.equal(native.GameType,runtime.serverMode)
  assert.deepEqual(encoded.WorldGenSettings.dimensions['minecraft:overworld'].generator.settings.layers,
    native.WorldGenSettings.dimensions['minecraft:overworld'].generator.settings.layers)
  const result={matchesNativeDefaults:true,dragonFight:encoded.DragonFight,flatLayers:input.ground+65,
    initialGameType:encoded.GameType,serverGameType:native.GameType,
    encodedBytes:fresh.bytes,reference:input.folder,fresh:path.basename(fresh.path)}
  await write('metadata-comparison.json',result)
  console.log('Fresh export matches game-saved metadata',result)
}
const step=process.argv[2]??'all'
for(const task of [compile,prepare,launch,verify,compare])if(step==='all'||step===task.name)await task()
