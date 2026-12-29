import {generate} from '../../engine/index.ts'
import type {TreeForm} from '../districts/shaded-trees'
import type {Layer} from '../districts/site'
import {bounds,touches,type Bounds,type Item} from '../model'
import type {PlantOptions,PlantResult} from './types'

// Legacy streets keep their original fan templates. Custom crowns use
// concentric scanlines so a requested radius bounds the diagonal too.
export function shapedTree(a:Layer,s:PlantOptions,form:TreeForm,seed:number,small:boolean){
 const [lo,hi]=s.heightRange??[7,12]
 const height=small?lo:lo+seed%(hi-lo+1)
 const r=Math.min(small?2:5,s.crownRadius??(form==='camphor'?3:4))
 const wood={camphor:'oak',banyan:'dark_oak',flame:'jungle'}[form]
 const accent={camphor:'birch',banyan:'jungle',flame:'azalea'}[form]
 const rise=Math.min(height-3,r+(form==='banyan'?2:form==='flame'?0:1))
 const low=height-rise,wide=height-Math.max(1,Math.floor(rise/2))
 a.ground(-1,0,1,0,'chiseled_stone_bricks')
 a.dot(0,0,0,'rooted_dirt')
 for(let h=low;h<=height;h++){
  const radius=h===wide?r:h===height?Math.floor(r/2):Math.max(1,r-1)
  for(let z=-radius;z<=radius;z++){
   const span=Math.floor(Math.sqrt(radius*radius-z*z))
   const leaf=h===height||(seed+z+h)%5===0?accent:wood
   a.box(-span,h,z,span,h,z,leaf+'_leaves[persistent=true]')
  }
 }
 a.post(0,0,1,wide,wood+'_wood')
 if(r>2){
  a.box(-r+2,wide,0,r-2,wide,0,wood+'_wood[axis=x]')
  a.box(0,wide,-r+2,0,wide,r-2,wood+'_wood[axis=z]')
 }
}

// Count the union of visible leaf projections, not bounding rectangles.
// Conserved objects count first. They are never cut down to reach a cap.
export function canopyBudget(out:PlantResult,area:Bounds,percent:number|undefined,
 keep:Map<string,Item>,within:(x:number,z:number)=>boolean,signal?:AbortSignal){
 if(percent===undefined)return
 const width=area.maxX-area.minX+1,depth=area.maxZ-area.minZ+1
 const covered=new Uint8Array(width*depth),index=(x:number,z:number)=>(z-area.minZ)*width+x-area.minX
 let size=0,work=0
 for(let z=area.minZ;z<=area.maxZ;z++){
  signal?.throwIfAborted()
  for(let x=area.minX;x<=area.maxX;x++)if(within(x,z))size++
 }
 const stats=out.coverage={area:size,canopy:0,limit:Math.floor(size*percent/100)}
 function reserve(o:Item,fixed=false){
  if(o.kind!=='prefab'||o.hidden||!touches(area,bounds(o)))return true
  signal?.throwIfAborted()
  if((work+=o.template.blocks.length/2)>8_000_000)throw Error('树冠覆盖核对超出预算，请缩小范围')
  const fresh=new Set<number>()
  generate([o],(x,_,z,state)=>{
   if(!state.includes('_leaves'))return
   const i=index(x,z)
   if(!covered[i]&&within(x,z))fresh.add(i)
  },area)
  if(!fixed&&(!fresh.size||stats.canopy+fresh.size>stats.limit))return false
  for(const i of fresh)covered[i]=1
  stats.canopy+=fresh.size
  return true
 }
 for(const [key,o] of keep)if(key.startsWith('tree-'))reserve(o,true)
 return (o:Item)=>reserve(o)
}
