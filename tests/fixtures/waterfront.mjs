import {bundle} from '../bundle.mjs'
import {box,at} from './nature.mjs'
import {planningContext} from './planning.mjs'

const {fresh,previewNature,acceptNature}=bundle(`
 export {fresh} from './src/model'
 export {previewNature,acceptNature} from './src/terrain/plan'
`)

/** Use a committed terrain layer with real hydraulic works, not a line
 * drawing or an inferred buffer around the input control points. */
export async function waterfrontSite(){
 const area=box(-88,87,-52,51),ctx=planningContext({project:fresh('滨河步道')})
 const bank={width:4,height:1,facilities:{path:true,rail:true,lampSpacing:18}}
 const points=[at(-66,-8),at(-24,-8),at(24,8),at(66,8)]
 const spec={kind:'river',level:63,seed:1997,points,
  segments:[11,13,11].map(width=>({preset:'urban',width,depth:4,left:bank,right:bank}))}
 const preview=await previewNature(ctx,{area,spec})
 if(!preview.ready)throw Error(JSON.stringify(preview.stats.problems))
 const result=await acceptNature(ctx,preview),targetId='river-bend'
 const project={...result,objects:[{...result.objects[0],id:targetId}]}
 const landscape={kind:'waterfront',key:'promenade',targetId,seed:1997,density:78,spacing:9,
  setback:5,clearWidth:2,palette:'mixed',furniture:true,minimumTrees:2}
 return {project,area,landscape}
}
