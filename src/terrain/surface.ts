import {within} from '../baseline'
import {terrainHeight,type Project,type Terrain} from '../model'
import {natureTile} from './store'

/** A column affected by any visible voxel edit must be re-read all the
 * way through its stack, even if a newer heightfield also overlaps it.
 * Cached Ys describe the proposal at creation, not the current lower layers. */
export function surfaceAt(project:Project,terrain:Terrain[],x:number,z:number){
 let legacy:{y:number,state:string}|undefined
 for(let k=terrain.length-1;k>=0;k--){
  const t=terrain[k]
  if(x<t.x||x>=t.x+t.width||z<t.z||z>=t.z+t.depth)continue
  if(t.nature){
   const column=natureTile(t,x,z)?.columns,i=(z&15)*16+(x&15)
   if(column&&column[i]!==column[i+1])return 'layered' as const
  }else if(!legacy){
   const y=terrainHeight(t,x,z)
   if(Number.isFinite(y)&&!project.zones.some(b=>within(b,x,y,z)))legacy={y,state:t.material}
  }
 }
 return legacy
}
