import test from 'node:test'
import assert from 'node:assert/strict'
import {join} from 'node:path'
import {temporary} from '../world/test/fixtures.cjs'
import {tools} from '../mcp/tools.cjs'
import {check} from '../mcp/protocol.cjs'
import {verifyUrbanWorld} from '../tools/urban-example.mjs'
import {bundle} from './bundle.mjs'

const {createSession,workspace}=bundle(`
 export {createSession} from './mcp/session'
 export {workspace} from './mcp/workspace'
`)

test('斜街建筑与联动住宅导出 Java 世界，跨区块读回整楼、门洞与直角楼板',async t=>{
 const tmp=await temporary()
 let session
 t.after(async()=>{try{await session?.close()}finally{await tmp.cleanup()}})
 session=await createSession({root:tmp.dir,enabled:[]})
 const signal=new AbortController().signal
 let {revision}=await session.call('studio_status',{},signal)
 async function call(name,args){
  const schema=tools.find(tool=>tool.name===name).inputSchema
  if(schema.required.includes('revision'))args={revision,...args}
  check(args,schema)
  const result=await session.call(name,args,signal)
  revision=result.revision
  return result
 }
 // The 12 × 15 shop crosses both axes, touching four region files.
 const shop={type:'building.add',style:'shop',width:12,depth:15,x:-10,y:64,z:-9,
  floors:3,rotation:-38.8,floor:'minecraft:gold_block'}
 const home={type:'building.add',style:'residential',width:25,depth:13,x:20,y:64,z:-12,
  floors:3,rotation:45,assembly:{recipe:'cn-residence',version:1}}
 const {ids}=await call('apply_design',{operations:[shop,home]})
 assert.equal(ids.length,4)
 await call('save_project',{path:'street.mcs'})
 await call('open_project',{mode:'open',path:'street.mcs'})
 const {bounds}=await call('read_object',{id:ids[0]})
 const {plan}=await call('inspect_building',{id:ids[0],level:0})
 const result=await call('export_design',{format:'world',path:'street',spawn:{x:0,z:14}})
 assert.ok(result.valid,JSON.stringify(result.issues))
 const {project}=await workspace(tmp.dir).load('street.mcs')
 const checked=await verifyUrbanWorld(project,join(tmp.dir,'street'))
 assert.ok(checked.chunks>=4&&checked.solid>1000)
 t.diagnostic('Java 世界逐格核对 '+checked.cells+' 格，覆盖 '+checked.chunks+' 个区块')

 // An independent geometric test catches a sheared or snapped footprint
 // even if preview and export accidentally share the same bug.
 await call('open_project',{mode:'world',path:'street'})
 const {minX,minZ,maxX,maxZ}=bounds
 const points=[]
 for(let z=minZ;z<=maxZ;z++)for(let x=minX;x<=maxX;x++)points.push([x,shop.y,z])
 const {blocks}=await call('read_blocks',{layer:'world',points})
 const theta=shop.rotation*Math.PI/180,c=Math.cos(theta),s=Math.sin(theta)
 for(const {x,z,state,source} of blocks){
  assert.equal(source,'world')
  const dx=x-(minX+maxX)/2,dz=z-(minZ+maxZ)/2
  const inside=Math.abs(dx*c+dz*s)<shop.width/2&&Math.abs(-dx*s+dz*c)<shop.depth/2
  assert.equal(state===shop.floor,inside,'楼板边界 '+x+','+z)
 }
 assert.ok(plan.worldEntrances.length)
 for(const {x,z,dx,dz} of plan.worldEntrances){
  const {blocks}=await call('read_blocks',{layer:'world',points:[
   [x,65,z],[x,66,z],[x+dx,65,z+dz],[x+dx,66,z+dz]
  ]})
  assert.match(blocks[0].state,/^minecraft:oak_door\[.*half=lower/)
  assert.equal(blocks[1].state,blocks[0].state.replace('half=lower','half=upper'))
  assert.deepEqual(blocks.slice(2).map(b=>b.state),['minecraft:air','minecraft:air'])
 }
})
