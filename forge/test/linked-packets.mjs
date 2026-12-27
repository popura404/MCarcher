// Use the actual TypeScript layer builder, compiler and history verifier.
// Handwritten rows are expectations only. All three successful game packets
// are generated from the closed, linked Anvil world.
import assert from 'node:assert/strict'
import {bundle} from '../../tests/bundle.mjs'
import storage from '../../world/index.cjs'

const {compile,verifyHistory,fresh,createGrid,stageLayer,makePrefab,loadCatalog}=bundle(
  "export {compile} from './src/compile-worker';"+
  "export {verifyHistory} from './src/verify';"+
  "export {fresh} from './src/model';"+
  "export {createGrid} from './src/terrain/grid';"+
  "export {stageLayer} from './src/terrain/stage';"+
  "export {loadCatalog} from './src/registry';"+
  "export {makePrefab} from './engine/index.ts';"
)
export async function compileLinked(original,expected,registry){
  const world=await storage.openWorld(original)
  const catalog={blocks:[...loadCatalog(registry).values()],biomes:registry.biomes,names:{}}
  const project={...fresh(),catalog}
  const read=coords=>world.getChunks(coords,true)
  const packets={},history=[]
  try{
    for(const [name,p] of Object.entries(expected)){
      const items=p.changes.map(([x,y,z,n],i)=>makePrefab(name+'-block-'+i,x,y,z,{
        name,width:1,height:1,depth:1,palette:[p.palette[n]],blocks:[0,0],warnings:[]
      }))
      for(const [qx,qy,qz,n] of p.biomeChanges??[]){
        const x=qx*4,y=qy*4,z=qz*4,id=p.biomePalette[n]
        const area={minX:x,maxX:x+3,minY:y,maxY:y+3,minZ:z,maxZ:z+3}
        const c=await world.getChunk(x>>4,z>>4,true)
        const grid=createGrid(project,area,new Map([[[c.cx,c.cz].join(','),c]]))
        const {sink,finish}=stageLayer(grid,{id:name+'-quart-'+items.length,operation:'biome',name,
          parameters:{kind:'biome',mode:'band',minY:y,maxY:y+3,id,required:true}})
        sink.setBiome(x,y,z,id)
        const layer=finish()
        assert(layer.ready&&layer.stats.biomes===1,JSON.stringify(layer.stats.problems))
        items.push(layer.item)
      }
      const input={op:'patch',items,zones:[],name,old:[],world:world.info,catalog:catalog.blocks,biomeCatalog:catalog.biomes}
      const preview=await compile({...input,inspect:true},read)
      await world.invalidate()
      const result=await compile(input,read)
      assert.equal(preview.text,result.text,'preview and final compiler differ')
      assert.deepEqual(result.problems,[])
      assert.equal(result.count,p.changes.length+(p.biomeChanges?.length??0))
      packets[name]=JSON.parse(result.text)
      history.push(...result.history)
    }
    return {packets,history,catalog}
  }finally{await world.close()}
}

export async function verifyLinked(target,{history,catalog},applied){
  const world=await storage.openWorld(target)
  try{
    const {patches,examples,...result}=await verifyHistory(history,coords=>world.getChunks(coords,true),catalog.blocks)
    const count=history.reduce((n,h)=>n+h.changes.length+(h.biomes?.changes.length??0),0)
    assert.equal(result.applied,applied?count:0,JSON.stringify(examples))
    assert.equal(result.waiting,applied?0:count)
    assert.equal(result.unavailable+result.different,0)
    assert(patches.every(p=>p.status===(applied?'applied':'pending')))
    return result
  }finally{await world.close()}
}
