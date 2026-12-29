import './isolate-profile.cjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import fs from 'node:fs/promises'
import {gunzipSync} from 'node:zlib'
import {fileURLToPath} from 'node:url'
import {bundle} from './bundle.mjs'
import {temporary} from '../world/test/fixtures.cjs'
import {readPack,manifestZip} from '../world/pack-files.cjs'
import {packManager} from '../desktop/pack-manager.cjs'

const {validateRiverSegment,validateNatureTool}=bundle(`
 export {validateRiverSegment,validateNatureTool} from './src/terrain/tool-schema'
`)
const mat=name=>[{state:'minecraft:'+name,weight:1}]
const segment={preset:'natural',width:6,profile:[1,4,6,5,3,1],nature:{erosion:.6,bars:.3,meander:.8},
 left:{width:4,steps:[0,1,1,3],cap:mat('smooth_stone'),wall:mat('bricks'),base:mat('stone'),facilities:{path:true,rail:true,lampSpacing:16,treeSpacing:10}},
 right:{width:5,height:1,slope:.75}}
const parse=s=>validateNatureTool({kind:'river',level:63,points:[{x:-16,z:0},{x:16,z:0}],segments:[s]}).segments[0]

test('河道 · 预设与工程使用同一份断面、分层、坡度和设施校验',()=>{
 const s=validateRiverSegment(segment)
 assert.equal(s.depth,6)
 assert.deepEqual(parse(segment),s)
 assert.deepEqual(validateRiverSegment(s),s)
 assert.equal(parse({preset:'canal'}).left.slope,undefined)
 assert.deepEqual(parse({preset:'natural',nature:{bars:.5},right:{facilities:{rail:true}}}).nature,{meander:0,erosion:0,bars:.5})
 for(const o of [{nature:{erosion:1.1}},{nature:{bars:null}},{nature:{flow:0}},{preset:'urban'},{profile:[1]},
  {profile:[1,2,3,4,5,0]},{left:{steps:[1,1,33]}},{right:{width:2,steps:[1]}},{right:{slope:-.1}},
  {right:{slope:Infinity}},{right:{base:mat('water')}},{right:{cap:mat('chest')}},{left:{wall:[]}},
  {left:{facilities:{lampSpacing:257}}},{left:{facilities:{rail:'on'}}},{left:{facilities:{command:'test'}}}]){
  assert.throws(()=>parse({...segment,...o}))
  assert.throws(()=>validateRiverSegment({...segment,...o},undefined,true))
 }
})

test('河道 · 多预设 ZIP 从本机导出至独立配置，安装、重启、停用和删除均保留已应用副本',async t=>{
 const {dir,cleanup}=await temporary()
 t.after(cleanup)
 const profile=path.join(dir,'recipient')
 await fs.mkdir(profile)
 process.env.MCARCHER_PACK_HOME=profile
 const manager=()=>packManager(profile,async()=>{})
 const pack=manager(),file=path.join(dir,'两岸.zip')
 const entries=[{name:'多级平台',segment:validateRiverSegment(segment)},{name:'直墙渠',segment:{preset:'canal'}}]
 await fs.writeFile(file,pack.exportRivers(entries))
 const {manifest,files}=await readPack(file)
 assert.deepEqual(files,{})
 assert.deepEqual(manifest.riverPresets,entries)
 const {id}=manifest
 const {token,names}=await pack.prepare(file)
 assert.deepEqual(names,[])
 await pack.change({action:'install',token})
 const installed=manager()
 const find=()=>installed.get().packs.find(p=>p.manifest.id===id)
 assert.equal(find().enabled,true)
 const copy=parse(find().manifest.riverPresets[0].segment)
 copy.profile[0]=9
 assert.equal(find().manifest.riverPresets[0].segment.profile[0],1)
 await installed.change({action:'toggle',id,enabled:false})
 assert.equal(find().enabled,false)
 await installed.change({action:'toggle',id,enabled:true})
 assert.equal(find().enabled,true)
 await installed.change({action:'remove',id})
 assert.equal(find(),undefined)
 assert.equal(copy.left.steps[3],3)
 assert.equal(copy.right.slope,.75)
 assert.deepEqual((await readPack(file)).manifest,manifest)
 const invalid=[[],[entries[0],entries[0]],[{name:'<b>',segment}],[{name:'外部',segment,path:'x'}],
  [{name:'过深',segment:{...segment,profile:[1,2,3,4,5,200]}}],[{name:'额外',segment:{...segment,script:'test'}}]]
 for(const riverPresets of invalid){
  assert.throws(()=>pack.exportRivers(riverPresets))
  await fs.writeFile(file,manifestZip({...manifest,riverPresets}))
  await assert.rejects(pack.prepare(file))
 }
 const mod={preset:'urban',left:{cap:[{state:'test:quay',weight:1}]}}
 assert.doesNotThrow(()=>pack.exportRivers([{name:'依赖目录',segment:mod}]))
 assert.throws(()=>parse(mod),/目录/)
})

test('河道 · 随附清川扩展包与可编辑示例的五种河段参数逐项相同',async()=>{
 const sample=file=>fileURLToPath(new URL('../docs/examples/v0.10-river-'+file,import.meta.url))
 const {manifest}=await readPack(sample('presets.zip'))
 const project=JSON.parse(gunzipSync(await fs.readFile(sample('design.mcs'))))
 const segments=project.objects.flatMap(o=>o.nature.parameters.segments)
 const entries=manifest.riverPresets.map(e=>parse(e.segment))
 assert.deepEqual(entries.map(s=>s.preset),['natural','urban','canal','flood','irrigation'])
 assert.deepEqual(entries,[segments[0],...segments.slice(2)])
})
