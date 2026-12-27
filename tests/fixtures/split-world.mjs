import path from 'node:path'
import fs from 'node:fs/promises'
import {gzipSync} from 'node:zlib'
import {metadata,chunk,section,region} from '../../world/test/fixtures.cjs'
import {bundle} from '../bundle.mjs'

/** Sixteen air chunks, no player data. The design adds 64 × 64 × 128 blocks. */
export async function splitWorld(root){
 const {fresh,initialView,serialize,valid}=bundle("export {fresh,initialView,serialize,valid} from './src/model'")
 const folder=path.join(root,'ForgeBatch')
 await fs.mkdir(folder)
 await fs.writeFile(path.join(folder,'level.dat'),metadata('ForgeBatch'))
 const entries=[]
 for(let z=0;z<4;z++)for(let x=0;x<4;x++)
  entries.push({cx:x,cz:z,raw:chunk(x,z,[section(3,['minecraft:stone'])])})
 const file=await region(path.join(folder,'region'),0,0,entries)
 const world={name:'ForgeBatch',path:'ForgeBatch',dimension:'minecraft:overworld',dataVersion:3465}
 const o=valid({id:'highland',kind:'terrain',name:'人工台地',x:0,y:64,z:0,width:64,depth:64,
  sourceWidth:1,sourceDepth:1,heights:new Uint16Array(1),min:191,max:191,sea:63,invert:false,water:false,
  material:'minecraft:granite'})
 const design={...fresh('分区复核'),objects:[o],world}
 const project=path.join(root,'split.mcs')
 await fs.writeFile(project,gzipSync(serialize(design,{...initialView(),x:32,y:191,z:32,zoom:3})))
 return {project,folder,file,original:await fs.readFile(file)}
}
