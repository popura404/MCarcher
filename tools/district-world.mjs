// Regenerate the published sample from the joined city, including shared roads.
// This developer command takes no input save, arbitrary patch or user project.
import assert from 'node:assert/strict'
import {readFile,readdir,writeFile} from 'node:fs/promises'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import {bundle} from '../tests/bundle.mjs'
import {archive,temporary} from '../world/test/fixtures.cjs'
import {createFlatWorld} from '../world/new-world.cjs'
import {maskFromHeader} from '../world/region.cjs'
import {prepareRegion,regionData} from '../world/anvil-write.cjs'

const {compile,itemsBounds,districtProject,frontage,depth}=bundle(`
 export {compile} from './src/compile-worker'
 export {itemsBounds} from './src/assembly'
 export {districtProject} from './src/districts/projects'
 export {frontage,depth} from './src/districts/site'
`)

async function collect(groups,dir,area){
 let count=0
 for(const file of await readdir(dir)){
  const m=/^r\.(-?\d+)\.(-?\d+)\.mca$/.exec(file)
  assert.ok(m,file)
  const rx=Number(m[1]),rz=Number(m[2])
  if(!groups.has(file))groups.set(file,{rx,rz,chunks:[],slots:new Set()})
  const group=groups.get(file),bytes=await readFile(path.join(dir,file))
  for(const [slot,status] of maskFromHeader(bytes,bytes.length).entries()){
   if(!status)continue
   assert.equal(status,1)
   assert.ok(!group.slots.has(slot),'区块重叠 '+file+' #'+slot)
   group.slots.add(slot)
   const cx=rx*32+slot%32,cz=rz*32+(slot>>5)
   assert.ok(cx*16>=area.minX&&cx*16+15<=area.maxX&&cz*16>=area.minZ&&cz*16+15<=area.maxZ)
   const start=bytes.readUIntBE(slot*4,3)*4096,size=bytes.readUInt32BE(start)
   assert.ok(size>1&&size+4<=bytes[slot*4+3]*4096)
   assert.equal(bytes[start+4],2)
   group.chunks.push({cx,cz,body:bytes.subarray(start+5,start+4+size)})
   count++
  }
 }
 return count
}

export async function buildDistrictWorld(){
 const {project,sites}=districtProject('all')
 const {ground,objects}=project,b=itemsBounds(objects),groups=new Map()
 const name='大陆街区 · 九十年代到千禧年',prefix='MCarcher-Districts/'
 const spawn={x:215,y:ground+1,z:-185}
 const lastX=Math.max(...sites.map(s=>s.origin.x)),firstZ=Math.min(...sites.map(s=>s.origin.z))
 const tmp=await temporary()
 let level
 try{
  for(const {id,origin:{x,z}} of sites){
   // Each seam is on a 16-block boundary. The outermost lots include the
   // projecting ends of the avenues. Clip after the road network is merged.
   const area={...b,minX:x===0?b.minX&~15:x-frontage/2,maxX:x===lastX?b.maxX|15:x+frontage/2-1,
    minZ:z===firstZ?b.minZ&~15:z-depth+16,maxZ:z===0?b.maxZ|15:z+15}
   const r=await compile({op:'patch',name,area,items:objects,zones:[],old:[],flat:ground})
   assert.deepEqual(r.problems,[])
   assert.equal(r.skipped,0)
   const result=await createFlatWorld({parent:tmp.dir,folder:id,name,ground,patch:r.text,
    spawn:id==='convention'?spawn:{x,z:z+7}})
   if(id==='convention'){
    assert.deepEqual(result.spawn,spawn)
    level=await readFile(path.join(result.path,'level.dat'))
   }
   assert.equal(await collect(groups,path.join(result.path,'region'),area),r.chunks)
  }
 }finally{await tmp.cleanup()}
 assert.ok(level)
 const files=[[prefix+'level.dat',level]],now=Date.now()
 for(const group of groups.values()){
  const region=prepareRegion(group,chunk=>chunk.body)
  files.push([prefix+'region/'+region.file,regionData(region,now)])
 }
 return archive(files)
}

if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 if(process.argv.length!==3||!process.argv[2].endsWith('.zip'))throw Error('用法  npm run districts:world -- <新文件.zip>')
 const zip=await buildDistrictWorld()
 await writeFile(process.argv[2],zip,{flag:'wx'})
 console.log(process.argv[2],zip.length,'字节')
}
