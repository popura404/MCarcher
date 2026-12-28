import assert from 'node:assert/strict'
import {readFile,writeFile} from 'node:fs/promises'
import {resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {gunzipSync} from 'node:zlib'
import {bundle} from '../tests/bundle.mjs'
import {createFlatWorld} from '../world/new-world.cjs'
import {temporary} from '../world/test/fixtures.cjs'
import {pack} from './urban-example.mjs'

// The saved projects hold the design. These settings preserve the original
// archive root, spawn and LastPlayed/region timestamps for reproducible ZIPs.
// v0.9 cities already declare their folder, spawn and pre-generated fringe.
const samples=new Map([
 ['v0.4-neighborhood',[1798386564157,'MCarcher-Neighborhood',-134,-5]],
 ['v0.6-eastbank',[1798390601308,'MCarcher-Eastbank',0,4]],
 ['v0.6-river',[1798389398603,'MCarcher-River',0,4]],
 ['v0.6-scale',[1798390597730,'MCarcher-Eastport',0,4]],
 ['v0.7-comparison',[1798395909330,'MCarcher-Comparison',0,16]],
 ['v0.7-heightmap',[1798395908960,'MCarcher-Heightmap',0,16]],
 ['v0.7-mixed',[1798397160198,'MCarcher-Riverbend',6,37]],
 ['v0.7-snapshot',[1798395552196,'MCarcher-Snapshot',0,16]],
 ['v0.8-atlas',[1798400715790,'MCarcher-Road-Atlas',145,-104]],
 ['v0.8-crossing',[1798400566722,'MCarcher-Lanjiang',-80,-12]],
 ['v0.8-network',[1798457413928,'MCarcher-Qingwan',-49,91]],
 ['v0.9-city',[1798461241016]],
 ['v0.9-scale',[1798461332625]]
])
const {parseProject,compileWorld}=bundle(`
 export {parseProject} from './src/model'
 export {compileWorld} from './src/compile-worker'
`)

async function archive(stem){
 const spec=samples.get(stem)
 if(!spec)throw Error('未知示例，请选择 '+[...samples.keys()].join('、'))
 const [now,prefix,x,z]=spec
 const raw=await readFile(new URL('../docs/examples/'+stem+'.mcs',import.meta.url))
 const p=parseProject(gunzipSync(raw).toString('utf8'))
 assert.equal(p.world,undefined)
 if(!prefix){
  const {buildCityArchive}=await import('./city-example.mjs')
  return (await buildCityArchive(stem==='v0.9-scale',p,p.cityPlans[0].spec,now)).bytes
 }
 const {name,ground,zones,catalog}=p
 const {patches,problems}=await compileWorld({name,flat:ground,zones,items:p.objects.filter(o=>!o.hidden),
  catalog:catalog?.blocks,biomeCatalog:catalog?.biomes})
 assert.deepEqual(problems,[])
 const tmp=await temporary()
 try{
  const world=await createFlatWorld({parent:tmp.dir,name,ground,now,spawn:{x,z},patch:patches,
   modBlocks:catalog?.blocks,modBiomes:catalog?.biomes})
  return await pack(world.path,prefix)
 }finally{await tmp.cleanup()}
}

export async function exportExampleWorld(stem,file){
 const bytes=await archive(stem)
 await writeFile(file,bytes,{flag:'wx'})
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const [stem,file,...extra]=process.argv.slice(2)
 if(!file?.endsWith('.zip')||extra.length)throw Error('用法  node tools/example-world.mjs <示例名> <新文件.zip>')
 await exportExampleWorld(stem,file)
 console.log(file)
}
