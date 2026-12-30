import {buildingRegions,generate} from '../../engine/index.ts'
import {isAir} from '../../engine/states.ts'
import type {SamplingContext} from '../agent-sample'
import {objectDigest} from '../city/revisit'
import {bounds,hit,touches,type Item,type Point} from '../model'
import type {PlanIssue} from '../urban/types'
import type {StreetLink} from './types'

export const treeName={camphor:'香樟',banyan:'榕树',flame:'凤凰木'}
type Species=keyof typeof treeName
const species=Object.keys(treeName) as Species[]
const wood={camphor:'oak',banyan:'dark_oak',flame:'jungle'}
const accent={camphor:'birch',banyan:'jungle',flame:'azalea'}

export function plantDigest(o:Item){
 const {hidden,locked,...body}=o
 return objectDigest(body)
}

export function treeSpecies(o:Item):Species|undefined{
 if(o.kind!=='prefab')return
 return species.find(k=>o.template.palette.some(v=>v.split('[')[0]==='minecraft:'+wood[k]+'_wood'))
}

// Keep every occupied cell, the trunk axis, branch directions, the original
// tree pit and the two distinct leaf colours. Only the species changes.
function recolor(o:Extract<Item,{kind:'prefab'}>,from:Species,to:Species){
 const name=(o.name.startsWith('小型')?'小型':'')+treeName[to]
 const palette=o.template.palette.map(state=>{
  const block=state.split('[')[0]
  const stem=block==='minecraft:'+wood[from]+'_wood'?wood[to]+'_wood':
   block==='minecraft:'+wood[from]+'_leaves'?wood[to]+'_leaves':
   block==='minecraft:'+accent[from]+'_leaves'?accent[to]+'_leaves':undefined
  return stem?'minecraft:'+stem+state.slice(block.length):state
 })
 return {...o,name,template:{...o.template,name,palette}}
}

export function changeTree(o:Item,link:StreetLink,to:Species){
 const from=treeSpecies(o)
 if(!link.key.startsWith('tree-')||o.kind!=='prefab'||!from||!species.includes(to))throw Error('请选择已登记的乔木和有效树种')
 if(o.locked||o.manual||o.hidden||o.binding)throw Error('不能更换锁定、手工、隐藏或联动的树木')
 if(o.template.blocks.length>16000||Math.max(o.template.width,o.template.depth,o.template.height)>24)
  throw Error('原树形已超出单棵规划树范围，请先核对手改内容')
 // The link keeps its original digest. Normal replants protect the edit,
 // but a subsequent single-tree edit can verify and reverse it exactly.
 if(plantDigest(o)!==link.digest&&(![treeName[from],'小型'+treeName[from]].includes(o.name)||o.template.name!==o.name||
    !species.some(k=>k!==from&&plantDigest(recolor(o,from,k))===link.digest)))
  throw Error('这棵树另有手改内容，不能覆盖')
 if(from===to)throw Error('该树已是'+treeName[to]+'，请选择其他树种')
 return {...recolor(o,from,to),id:link.key}
}

// A hand-moved or locked tree can already intersect a building. Keep it
// untouched but never count that scene as reviewed merely because it was
// excluded from the planting pass. Test actual occupied voxels, not a box.
export function buildingConflict(source:SamplingContext,keep:Map<string,Item>,signal?:AbortSignal):PlanIssue|undefined{
 let work=0
 for(const [key,o] of keep){
  if(o.kind!=='prefab'||o.hidden||!key.startsWith('tree-'))continue
  signal?.throwIfAborted()
  const box=bounds(o),nearby=source.index.query(box).filter(b=>!b.hidden&&b.kind==='building')
  for(const home of nearby){
   if(home.kind!=='building')continue
   const volumes=buildingRegions(home).filter(b=>touches(b,box))
   if(!volumes.length)continue
   if((work+=volumes.length*o.template.blocks.length)>8000000)
    return {code:'TREE_BUDGET',level:'error',id:o.id,message:'保留树木与建筑相交范围过大，未能完成树冠复核'}
   let point:Point|undefined
   generate([o],(x,y,z,state)=>{
    if(!point&&!isAir(state)&&volumes.some(b=>hit(b,x,z)&&b.minY<=y&&b.maxY>=y))point={x,y,z}
   })
   if(point)return {code:'TREE_BUILDING',level:'error',point,id:o.id,
    message:'保留的树木 '+o.id+' 与建筑 '+home.id+' 相交，请先核对枝叶、树干和入口'}
  }
 }
}
