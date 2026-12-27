import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import {open,readFile,writeFile,mkdir} from 'node:fs/promises'
import {gunzipSync} from 'node:zlib'
import {centralDir,readRaw} from '../world/jar.cjs'
import {temporary} from '../world/test/fixtures.cjs'
import {verifyUrbanWorld} from '../tools/urban-example.mjs'
import {bundle} from './bundle.mjs'
import {planningContext} from './fixtures/planning.mjs'

const {parseProject,serialize,projectFormat,auditDistrict}=bundle(`
 export {parseProject,serialize,projectFormat} from './src/model'
 export {auditDistrict} from './src/district-audit'
`)
const file=name=>new URL('../docs/examples/'+name,import.meta.url)
async function project(name){
 const text=gunzipSync(await readFile(file(name+'.mcs'))).toString()
 const p=parseProject(text)
 assert.deepEqual(JSON.parse(serialize(p,p.view)),JSON.parse(text))
 assert.equal(projectFormat(p.objects),p.format)
 return p
}
async function world(name,prefix,project){
 const tmp=await temporary(),f=await open(file(name+'.zip'))
 try{
  await mkdir(path.join(tmp.dir,'region'))
  const {selected,at}=await centralDir(f,(await f.stat()).size,()=>true)
  for(const entry of selected){
   assert.ok(entry.name.startsWith(prefix+'/'))
   const relative=entry.name.slice(prefix.length+1)
   assert.match(relative,/^(level\.dat|region\/r\.-?\d+\.-?\d+\.mca)$/)
   assert.ok(entry.len<16*1024*1024)
   await writeFile(path.join(tmp.dir,relative),await readRaw(f,entry,at),{flag:'wx'})
  }
  return await verifyUrbanWorld(project,tmp.dir)
 }finally{await f.close();await tmp.cleanup()}
}

test('v0.4 发布样例可重开，保留公园及旧楼，全部 13 处入口与 ZIP 中 129,165 格一致',async()=>{
 const before=await project('v0.4-site'),p=await project('v0.4-neighborhood')
 assert.deepEqual(p.objects.slice(0,before.objects.length),before.objects)
 assert.deepEqual(p.zones,before.zones)
 assert.equal(p.objects.length,24)
 assert.equal(p.marks.length,1)
 const ids=p.objects.filter(o=>o.kind==='building').map(o=>o.id)
 const report=await auditDistrict(planningContext({project:p}),{ids,includePath:true})
 assert.equal(report.summary.pass,13)
 assert.equal(report.complete,true)
 const verified=await world('v0.4-neighborhood','MCarcher-Neighborhood',p)
 assert.deepEqual(verified,{chunks:134,cells:129165,solid:50308,dataVersion:3465})
})
