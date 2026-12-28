// Start a bounded Forge userdev GameTest JVM using the same offline classpath
// as Gradle. This launcher never starts a networked dedicated server.
import fs from 'node:fs/promises'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import {execFileSync} from 'node:child_process'

export const root=fileURLToPath(new URL('../',import.meta.url))
export const cpFile=path.join(root,'build/classpath/runGameTestServer_minecraftClasspath.txt')
export const cp=(await fs.readFile(cpFile,'utf8')).trim().split(/\r?\n/)
export const java=tool=>process.env.JAVA_HOME?path.join(process.env.JAVA_HOME,'bin',tool+(process.platform==='win32'?'.exe':'')):tool
export const quoted=s=>'"'+s.replaceAll('\\','/')+'"'
const mod=/^(?:bootstraplauncher|securejarhandler|asm(?:-commons|-util|-analysis|-tree)?|JarJarFileSystems)-[0-9].*\.jar$/
const modules=cp.filter(s=>mod.test(path.basename(s))).join(path.delimiter)

export async function launchGameTest({host,classes,modId,namespace,spawn,strata=false}){
  const testRoot=await fs.realpath(path.join(root,'build/verification'))
  const origin=await fs.realpath(host)
  if(!origin.startsWith(testRoot+path.sep)||!modules.includes('bootstraplauncher'))throw Error('unexpected GameTest location or classpath')
  const args=path.join(host,'launch.args')
  await fs.writeFile(args,[
    '-Xms128m','-Xmx1600m','-XX:ActiveProcessorCount=4','-Dfile.encoding=UTF-8','-Djava.net.preferIPv6Addresses=system',
    '-Dforge.enabledGameTestNamespaces='+namespace,quoted('-DlegacyClassPath.file='+cpFile),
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
    '--fml.mcpVersion','20230612.114412',...(spawn?['--spawnPos',spawn.join(',')]:[])
  ].join('\n'))
  const mods=[modId+'%%'+classes]
  if(strata){
    const content=path.join(testRoot,'strata')
    await fs.access(path.join(content,'META-INF/mods.toml'))
    mods.push('mcarcher_strata%%'+content)
  }
  execFileSync(java('java'),['@'+args],{cwd:origin,windowsHide:true,stdio:'inherit',timeout:900_000,
    env:{...process.env,MOD_CLASSES:mods.join(path.delimiter),MCP_MAPPINGS:path.join(root,'build/createSrgToMcp/output.srg')}})
}
