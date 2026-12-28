// Export the built-in sample or a saved flat project with the same batch
// compiler as the desktop and MCP. Never load a linked save or a mod JAR.
import {readFile,readdir,writeFile} from 'node:fs/promises'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import {bundle} from '../tests/bundle.mjs'
import {archive,temporary} from '../world/test/fixtures.cjs'
import {createFlatWorld} from '../world/new-world.cjs'
import {openWorld,biomeAt} from '../world/index.cjs'

const {compileWorld,districtProject,workspace,emitBiomes,overlapsCell}=bundle(`
 export {compileWorld} from './src/compile-worker'
 export {districtProject} from './src/districts/projects'
 export {workspace} from './mcp/workspace'
 export {emitBiomes,overlapsCell} from './src/terrain/store'
`)

// Compare the on-disk quart samples with the original visible layers in
// project order. Later layers win, including across world batch boundaries.
async function verifyBiomes(folder,items,zones,written){
 const chunks=new Map()
 emitBiomes(items,(x,y,z,id)=>{
  if(zones.some(zone=>overlapsCell(zone,x,y,z)))return
  const cx=x>>4,cz=z>>4,key=cx+','+cz
  if(!chunks.has(key))chunks.set(key,{cx,cz,cells:new Map()})
  // World quart Y in the high bits, then the local quart Z and X.
  chunks.get(key).cells.set((y>>2)*16+(z&12)+(x>>2&3),id)
 })
 if(!chunks.size&&!written)return
 const world=await openWorld(folder,'minecraft:overworld',{cacheMiB:8})
 let checked=0
 try{
  for(const {cx,cz,cells} of chunks.values()){
   const c=await world.getChunk(cx,cz,true)
   if(!c||c.partial)throw Error('群系回读缺少完整区块 '+[cx,cz])
   for(const [index,want] of cells){
    const x=cx*16+(index&3)*4,y=(index>>4)*4,z=cz*16+(index&12)
    const got=biomeAt(c,x,y,z)
    if(got!==want)throw Error('群系回读不符 '+[x,y,z]+'，预期 '+want+'，实际 '+got)
    checked++
   }
  }
  if(checked!==written)throw Error('群系回读数量与写入记录不符')
 }finally{await world.close()}
}

export async function buildDistrictWorld(source,{shaded=false}={}){
 if(shaded&&source)throw Error('榕荫路示例与外部工程不能同时指定')
 const {project}=source
  ?await workspace(path.dirname(path.resolve(source))).load(path.basename(source))
  :districtProject(shaded?'shaded':'all')
 if(project.world)throw Error('仅平地工程可以生成独立存档')
 const {ground,zones,objects,catalog}=project
 const name=shaded?'榕荫路 · 第三版':source?project.name:'大陆街区 · 林荫大道'
 const spawn=source?undefined:shaded?{x:0,y:ground+1,z:0}:{x:215,y:ground+1,z:-185}
 const items=objects.filter(o=>!o.hidden)
 const {patches,problems,modIds,modBiomes}=await compileWorld({name,flat:ground,zones,
  items,catalog:catalog?.blocks,biomeCatalog:catalog?.biomes})
 if(problems.length)throw Error('无法生成存档：'+problems[0].state)
 const used=new Set(modIds)
 const modBlocks=catalog?.blocks.filter(b=>used.has(b.id))
 const mods=new Set([...modIds,...modBiomes].map(id=>id.split(':')[0]))
 if(mods.size)console.warn('此存档需要对应 Forge 模组：'+[...mods].join('、'))
 const tmp=await temporary()
 try{
  const result=await createFlatWorld({parent:tmp.dir,name,ground,patch:patches,spawn,modBlocks,modBiomes})
  await verifyBiomes(result.path,items,zones,result.biomeChanges)
  const prefix=shaded?'MCarcher-Rongyin-3/':source?'MCarcher-Districts/':'MCarcher-Districts-2000/',region=path.join(result.path,'region')
  const files=[[prefix+'level.dat',await readFile(path.join(result.path,'level.dat'))]]
  for(const file of (await readdir(region)).sort()){
   files.push([prefix+'region/'+file,await readFile(path.join(region,file))])
  }
  return archive(files)
 }finally{await tmp.cleanup()}
}

if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const args=process.argv.slice(2),output=args.pop()
 const shaded=args[0]==='--shaded'
 if(args.length>1||!output?.endsWith('.zip')||(args.length&&!shaded&&!/\.mcs$/i.test(args[0])))
  throw Error('用法  npm run districts:world -- [平地工程.mcs | --shaded] <新文件.zip>')
 const zip=await buildDistrictWorld(shaded?undefined:args[0],{shaded})
 await writeFile(output,zip,{flag:'wx'})
 console.log(output,zip.length,'字节')
}
