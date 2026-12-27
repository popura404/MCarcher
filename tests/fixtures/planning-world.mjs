import {temporary} from '../../world/test/fixtures.cjs'
import {createFlatWorld} from '../../world/new-world.cjs'
import {copyFile} from 'node:fs/promises'
import path from 'node:path'

// Stage two disposable Anvil worlds. Swap just the region under the candidate
// to mimic a background save, without ever locating a user's instance.
export async function planningWorld(t,spawnRadius=4){
 const temp=await temporary()
 t.after(()=>temp.cleanup())
 const make=(folder,state)=>createFlatWorld({parent:temp.dir,folder,name:'接路复核',ground:64,spawn:{x:0,z:16},spawnRadius,
  patch:{format:'mc-map-patch-1',dimension:'minecraft:overworld',dataVersion:3465,
   palette:['minecraft:water[level=0]',state],changes:[[0,64,0,0,-1],[25,64,0,1,-1]]}})
 const base=await make('base','minecraft:stone')
 const changed=await make('changed','minecraft:bricks')
 const replace=()=>copyFile(path.resolve(changed.path,'region/r.0.0.mca'),path.resolve(base.path,'region/r.0.0.mca'))
 const area={minX:-48,maxX:47,minY:-64,maxY:319,minZ:-40,maxZ:39}
 const connections=[{x:-37,y:64,z:0},{x:36,y:64,z:0}]
 return {root:temp.dir,path:base.path,replace,area,connections}
}
