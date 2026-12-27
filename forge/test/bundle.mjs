// Exercise the oversized linked export against a closed synthetic world.
// The expected counts are independent of the compiler's split decisions.
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import {bundle} from '../../tests/bundle.mjs'
import writer from '../../world/new-world.cjs'
import storage from '../../world/index.cjs'
import {publishBundle} from '../../world/patch-bundle.cjs'

const {compileBundle,fresh,valid,makePrefab,createGrid,stageLayer}=bundle(`
 export {compileBundle} from './src/patch-bundle'
 export {fresh,valid} from './src/model'
 export {makePrefab} from './engine/index.ts'
 export {createGrid} from './src/terrain/grid'
 export {stageLayer} from './src/terrain/stage'
`)

export async function createBundle(parent,original,config,catalog){
 const info=await writer.createFlatWorld({parent,folder:'original',name:'MCarcher linked bundle',ground:63,
  spawn:{x:0,y:64,z:72},spawnRadius:8,patch:{
   format:'mc-map-patch-1',dimension:'minecraft:overworld',dataVersion:3465,
   palette:['minecraft:stone'],changes:[[-128,63,-64,0,-1]]
  }})
 const project=fresh(info.name)
 const terrain=valid({kind:'terrain',id:'earth',name:'填土',x:-128,y:64,z:-64,width:256,depth:128,
  min:79,max:79,sourceWidth:1,sourceDepth:1,heights:new Uint16Array(1),invert:false,
  sea:63,water:false,material:'minecraft:granite'})
 const beam=makePrefab('beam',-128,80,-64,{width:256,height:1,depth:128,name:'端点',
  palette:['mapstudio:fixture_beam[axis=x]','mapstudio:fixture_beam[axis=z]'],blocks:[0,0,32767,1],warnings:[]})
 const area={minX:-4,maxX:3,minY:64,maxY:71,minZ:-4,maxZ:3}
 const {sink,finish}=stageLayer(createGrid(project,area),{id:'river',operation:'biome',name:'河流',
  parameters:{kind:'biome',mode:'band',minY:64,maxY:71,id:'minecraft:river',required:true}})
 for(const x of [-4,0])for(const y of [64,68])for(const z of [-4,0])sink.setBiome(x,y,z,'minecraft:river')
 const layer=finish()
 assert.equal(layer.ready,true)
 const input=await storage.openWorld(original)
 const packets={},sizes={}
 let preparation
 try{
  const q={world:input.info,name:info.name,items:[terrain,layer.item,beam],old:[],zones:[],op:'patch',
   catalog:catalog.blocks,biomeCatalog:catalog.biomes}
  preparation=await compileBundle(q,coords=>input.getChunks(coords,true))
 }finally{await input.close()}
 assert.equal(preparation.parts.length,2)
 assert.equal(preparation.count,524288+2+8)
 assert.equal(preparation.biomeCount,8)
 const published=await publishBundle(path.join(parent,'export'),preparation)
 const guide=await fs.readFile(path.join(published,'施工与回退顺序.txt'),'utf8')
 assert.equal(guide.replace(/^\uFEFF/,''),preparation.instructions)
 for(const part of preparation.parts){
  assert(part.count<=500000)
  const name=path.basename(part.name,'.json')
  packets[name]=JSON.parse(part.text)
  sizes[name]={count:part.count,biomeCount:part.biomeCount,chunks:part.chunks}
  const source=path.join(published,part.name)
  assert.equal(await fs.readFile(source,'utf8'),part.text)
  await fs.copyFile(source,path.join(config,part.name),fs.constants.COPYFILE_EXCL)
 }
 return {
  linked:{history:preparation.history,packets,catalog},
  input:{name:info.name,ground:info.ground,bundle:sizes}
 }
}
