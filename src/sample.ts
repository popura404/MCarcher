import {makeBuilding,makePrefab,makeRoad} from '../engine/index.ts'
import {fresh,uid,pt,type Project,type Template,type Building} from './model'
export function sample():Project{
 const p=fresh('东岸仓储区 · 示例')
 const road=(name:string,coords:number[][],width=7)=>makeRoad(uid(),coords.map(([x,z])=>pt(x,64,z)),{name,width,sidewalk:2,lamps:true,lampSpacing:18,clearance:4})
 const build=(name:string,x:number,z:number,style:Building['style'],extra:Partial<Building>)=>makeBuilding(uid(),x,64,z,{name,style,...extra})
 p.objects=[
  road('滨河大道',[[-105,5],[-41,5],[34,5],[57,-9],[98,-9]],9),
  road('货场支路',[[6,-88],[6,5],[6,31],[15,46],[15,92]],5),
  build('西区仓库',-29,-22,'warehouse',{width:27,depth:18,wall:'minecraft:white_concrete',roof:'minecraft:cyan_concrete'}),
  build('物流中心',14,-24,'warehouse',{width:25,depth:19,roof:'minecraft:orange_terracotta',wall:'minecraft:smooth_sandstone'}),
  build('沿街商铺',-24,15,'shop',{width:21,depth:13,floors:1,rotation:180,roof:'minecraft:bricks'}),
  build('公寓 A',16,14,'residential',{width:15,depth:15,floors:2,rotation:180,roof:'minecraft:deepslate_tiles'})
 ]
 const tree:Template={name:'行道树',width:5,height:8,depth:5,blocks:[],warnings:[],palette:['minecraft:oak_log[axis=y]','minecraft:oak_leaves[persistent=true]']}
 for(let y=0;y<8;y++)for(let z=0;z<5;z++)for(let x=0;x<5;x++){
  const trunk=x===2&&z===2&&y<5
  if(trunk||y>=3&&Math.abs(x-2)+Math.abs(z-2)<=(y===7?1:y===6?2:3))tree.blocks.push(y*25+z*5+x,trunk?0:1)
 }
 p.library.push(tree)
 const grove:Template={name:'绿化带',width:94,height:8,depth:75,blocks:[],warnings:[],palette:tree.palette}
 const ts=[[-35,-9],[-35,-17],[-35,-25],[-27,-29],[-18,-29],[-9,-29],[-1,-29],[16,-30],[26,-30],[37,-30],[44,-19],[44,-11],[-30,16],[-30,23],[-30,30],[-21,35],[-13,35],[-5,35],[37,13],[37,21],[37,29]]
 const pairs:number[][]=[]
 for(const [x,z] of ts)for(let i=0;i<tree.blocks.length;i+=2){
  const n=tree.blocks[i]
  pairs.push([x+40+n%5+(z+35+Math.floor(n/5)%5)*94+Math.floor(n/25)*94*75,tree.blocks[i+1]])
 }
 grove.blocks=pairs.sort((a,b)=>a[0]-b[0]).flat()
 p.objects.push({...makePrefab(uid(),-42,65,-37,grove),locked:true})
 return p
}
