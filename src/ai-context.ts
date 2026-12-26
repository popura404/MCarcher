import type {Bounds,Point,Project,Item} from './model'
import type {BlockInfo} from './registry'

const safeId=(s:string)=>s.length<=128&&/^[a-z0-9_.-]+:[a-z0-9_./-]+$/.test(s)
const builtins='air stone stone_bricks bricks smooth_stone smooth_sandstone smooth_quartz polished_andesite white_concrete light_gray_concrete gray_concrete black_concrete yellow_concrete orange_concrete cyan_concrete oak_planks oak_log glass light_blue_stained_glass iron_bars sea_lantern lantern dirt grass_block water'.split(' ').map(v=>'minecraft:'+v)
const roadOrBuilding=/(?:^|[:_])(?:asphalt|cement|pavement|road|trafficcone|bus_stop|streetlamp|lamp_post|brick|glass|planks|beam|pillar|roof|tile|concrete|bike|chair|bench|wall)(?:$|[_0-9])/
function selectedStates(o?:Item){
 if(!o)return []
 if(o.kind==='road')return [o.material,o.markingMaterial,o.sidewalkMaterial,o.lampMaterial,o.poleMaterial,o.plinthMaterial]
 if(o.kind==='building')return [o.wall,o.floor,o.glass,o.roof,o.trim,o.partition,...Object.values(o.floorPlans||{}).flatMap(p=>[p.floor,p.partition])]
 if(o.kind==='prefab')return o.template.palette.slice(0,24)
 return [o.material]
}
// Keep the prompt independent of catalog size. No resource paths, raw aliases,
// templates, language files or textures enter the exported summary.
export function materialContext(p:Project,materials:Record<string,string>,selected:Item|undefined,prompt:string){
 const query=prompt.toLowerCase().slice(0,8000)
 const direct=new Set(query.match(/[a-z0-9_.-]+:[a-z0-9_./-]+/g)||[])
 const used=new Set(selectedStates(selected).map(s=>s?.split('[')[0]))
 const includes=(s:string)=>s.length>=2&&query.includes(s.toLowerCase())
 const registry=new Map<string,BlockInfo>(p.catalog?.blocks.map(b=>[b.id,b]))
 const ranked:{id:string,score:number}[]=[]
 const requested=[['沥青','asphalt'],['锥桶','trafficcone'],['路锥','trafficcone'],['水泥','cement'],['护栏','road_fence'],['站牌','bus_stop'],['公交站','bus_stop'],['路灯','road_light'],['街灯','streetlamp'],['单车','bicycle'],['长椅','bench']].filter(([word])=>query.includes(word))
 for(const [id,name] of Object.entries(materials)){
  if(!safeId(id))continue
  const meta=registry.get(id)
  const vanilla=id.startsWith('minecraft:')
  if(meta?.blockEntity||registry.size&&!meta&&!vanilla)continue
  const local=id.slice(id.indexOf(':')+1)
  const literal=direct.has(id)
  const match=includes(name)||includes(local)||p.catalog?.terms?.[id]?.some(includes)
  const alias=requested.some(([,part])=>local===part||local.startsWith(part+'_'))
  const common=builtins.includes(id)
  const score=literal?100:match?85:alias?78:used.has(id)?76:common?70:!vanilla&&roadOrBuilding.test(id)?(local.length<14?35:24):0
  ranked.push({id,score})
 }
 ranked.sort((a,b)=>b.score-a.score)
 const ids:string[]=[],materialNames:Record<string,string>={},materialDefaults:Record<string,string>={}
 let vanilla=0,modded=0,defaults=0
 for(const {id,score} of ranked){
  if(ids.length>=144)break
  const mc=id.startsWith('minecraft:')
  if(score<75&&(mc?vanilla>=96:modded>=72))continue
  mc?vanilla++:modded++
  ids.push(id)
  const n=materials[id]
  if(!mc&&n.length<=40&&/^[\p{Script=Han}a-zA-Z0-9 ()（）·_+-]+$/u.test(n)&&/\p{Script=Han}/u.test(n))materialNames[id]=n
  const state=registry.get(id)?.defaultState
  if(score>=75&&defaults<16&&state&&state!==id&&state.length<=256){materialDefaults[id]=state;defaults++}
 }
 return {materials:ids,materialNames,materialDefaults}
}

export function surfaceContext(center:Point,area:Bounds|undefined,sample:(x:number,z:number)=>number|undefined){
 function axis(min:number,max:number){
  const n=Math.min(9,max-min+1)
  return Array.from({length:n},(_,i)=>min+Math.round((max-min)*i/Math.max(1,n-1)))
 }
 const x=axis(area?.minX??center.x-48,area?.maxX??center.x+48)
 const z=axis(area?.minZ??center.z-48,area?.maxZ??center.z+48)
 const elevation=z.map(j=>x.map(i=>sample(i,j)??null))
 return {x,z,elevation,usage:'elevation 按 z 行、x 列排列。为已加载存档表面或已导入的地形高度 Y，可能包含树冠、屋顶或水面，null 为未知。仅作道路选线与建筑标高参考。'}
}
