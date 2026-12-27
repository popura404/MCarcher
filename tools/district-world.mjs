// Export the built-in sample or a saved flat project with the same batch
// compiler as the desktop and MCP. Never load a linked save or a mod JAR.
import {readFile,readdir,writeFile} from 'node:fs/promises'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import {bundle} from '../tests/bundle.mjs'
import {archive,temporary} from '../world/test/fixtures.cjs'
import {createFlatWorld} from '../world/new-world.cjs'

const {compileWorld,districtProject,workspace}=bundle(`
 export {compileWorld} from './src/compile-worker'
 export {districtProject} from './src/districts/projects'
 export {workspace} from './mcp/workspace'
`)

export async function buildDistrictWorld(source){
 const {project}=source
  ?await workspace(path.dirname(path.resolve(source))).load(path.basename(source))
  :districtProject('all')
 if(project.world)throw Error('仅平地工程可以生成独立存档')
 const {ground,zones,objects,catalog}=project
 const name=source?project.name:'大陆街区 · 九十年代到千禧年'
 const spawn=source?undefined:{x:215,y:ground+1,z:-185}
 const {patches,problems,modIds}=await compileWorld({name,flat:ground,zones,
  items:objects.filter(o=>!o.hidden),catalog:catalog?.blocks})
 if(problems.length)throw Error('无法生成存档：'+problems[0].state)
 const used=new Set(modIds)
 const modBlocks=catalog?.blocks.filter(b=>used.has(b.id))
 if(used.size)console.warn('此存档需要对应 Forge 模组：'+[...new Set(modIds.map(id=>id.split(':')[0]))].join('、'))
 const tmp=await temporary()
 try{
  const result=await createFlatWorld({parent:tmp.dir,name,ground,patch:patches,spawn,modBlocks})
  const prefix='MCarcher-Districts/',region=path.join(result.path,'region')
  const files=[[prefix+'level.dat',await readFile(path.join(result.path,'level.dat'))]]
  for(const file of (await readdir(region)).sort()){
   files.push([prefix+'region/'+file,await readFile(path.join(region,file))])
  }
  return archive(files)
 }finally{await tmp.cleanup()}
}

if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const args=process.argv.slice(2),output=args.pop()
 if(args.length>1||!output?.endsWith('.zip')||(args.length&&!/\.mcs$/i.test(args[0])))
  throw Error('用法  npm run districts:world -- [平地工程.mcs] <新文件.zip>')
 const zip=await buildDistrictWorld(args[0])
 await writeFile(output,zip,{flag:'wx'})
 console.log(output,zip.length,'字节')
}
