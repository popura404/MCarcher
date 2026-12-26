import {detour} from './detour'

self.onmessage=({data:{road,index,obstacles,gap}})=>{
 try{postMessage({points:detour(road,index,obstacles,gap)})}
 catch(e){postMessage({error:(e as Error).message})}
}
