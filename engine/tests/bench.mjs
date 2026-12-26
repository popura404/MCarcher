import { performance } from 'node:perf_hooks'
import { generate, makeRoad, makeBuilding, makePrefab, objectBounds, AIR } from '../index.ts'

const point=(x,z,y=65)=>({x,y,z})
const road=makeRoad('road',[point(-90,3),point(-6,3),point(43,12),point(98,-8)],{lamps:true,clearance:4})
const branch=makeRoad('branch',[point(0,-90),point(0,3),point(12,15),point(12,104)],{clearance:4,sidewalk:2,width:5})
const house=makeBuilding('house',16,65,-20)
const base=[road,branch,house]
const roadLong=makeRoad('long',Array.from({length:32_768},(_,i)=>point((i-16_384)*4,Math.round(8*Math.sin(i/50)))),{clearance:4})
const template={name:'palette',palette:Array.from({length:4096},(_,i)=>'custom:brick_'+i+'[axis=x]'),blocks:Array.from({length:256*256*2},(_,i)=>Math.floor(i/2)%(i%2?4096:65536)),width:256,height:1,depth:256,warnings:[]}
const prefab=makePrefab('custom',-100,70,-100,template,{rotation:90})
const tasks=[[-1,-1],[0,-1],[-1,0],[0,0],[1,-1],[2,-2],[1,0],[2,0]].map(([x,z])=>
  ({minX:x*16-1,maxX:x*16+16,minZ:z*16-1,maxZ:z*16+16,minY:-256,maxY:4096}))
function run(label,items,bounds=tasks){
  let count=0,solid=0
  function receive(_x,_y,_z,state){
    count++;if(state!==AIR)solid++
  }
  function doRun(){
    count=0;solid=0
    for(const b of bounds){
      const list=items.filter(o=>{
        const s=objectBounds(o)
        return s.minX<=b.maxX&&s.maxX>=b.minX&&s.minZ<=b.maxZ&&s.maxZ>=b.minZ
      })
      generate(list,receive,b)
    }
  }
  const times=[]
  for(let i=-6;i<31;i++){
    const t=performance.now();doRun()
    if(i>=0)times.push(performance.now()-t)
  }
  times.sort((a,b)=>a-b)
  console.log(label,{tiles:bounds.length,count,solid,median:+times[15].toFixed(3),p95:+times[29].toFixed(3)})
}
console.log('Single thread, milliseconds, 31 warmed iterations. Includes bounds and emission, no I/O or drawing.')
run('Road + intersection + 2F warehouse',base)
run('Long road, 32,768 vertices',[roadLong])
run('4,096 distinct prefab states',[prefab])
run('Larger area',base,[{minX:-128,minZ:-128,maxX:127,maxZ:127,minY:0,maxY:200}])
