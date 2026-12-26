'use strict'
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict')
const {gzipSync}=require('node:zlib')

// Combined workload. Real Anvil data from tools/sparse.cjs, a shared template
// and one road spanning 2,048 chunks.
module.exports=async function({page,action,loc,settle,choose,shot,output,errors}){
 const {bundle}=await import('../tests/bundle.mjs')
 const {fresh,serialize,initialView,makeBuilding,makePrefab,makeRoad}=bundle("export * from './src/model.ts';export {makeBuilding,makePrefab,makeRoad} from './engine/index.ts'")
 const world=process.env.STUDIO_STRESS
 const p=fresh('编辑跟手测试')
 p.world={path:world,dimension:'minecraft:overworld',dataVersion:3465,name:'方域 · 稀疏河谷测试'}
 const template={name:'铺地',width:12,depth:12,height:1,palette:['minecraft:smooth_stone'],blocks:[],warnings:[]}
 for(let i=0;i<144;i++)template.blocks.push(i,0)
 p.library.push(template)
 for(let i=0;i<20000;i++){
  const z=Math.floor(i/200)-50
  p.objects.push(makePrefab('base'+i,(i%200-100)*20,64,z*24+(z<0?-80:80),template,{name:'广场 '+i}))
 }
 const points=Array.from({length:4097},(_,i)=>({x:(i-2048)*8,y:64,z:0}))
 p.objects.push(makeRoad('artery',points,{name:'跨区道路',width:7,sidewalk:2,lamps:false}))
 p.objects.push(makeBuilding('station',-10,64,-32,{name:'车站',width:21,depth:17,floors:2}))
 const f=path.join(output,'edit-bench.mcs')
 fs.writeFileSync(f,gzipSync(serialize(p,{...initialView(),mode:'map',zoom:10,angle:0,selected:'artery',node:2048})))
 const get=k=>loc('#inspector [data-field="'+k+'"]').inputValue()
 await choose(f)
 const start=performance.now()
 await action('file');await loc('#menu [data-do=project]').click()
 await page.waitForFunction(()=>document.title.includes('编辑跟手测试')&&document.querySelector('#status').innerText.includes('只读'))
 const opened=performance.now()-start
 await settle()
 assert.equal(await get('pz'),'0')
 const box=await loc('#layer').boundingBox()
 const cx=box.x+box.width/2,cz=box.y+box.height/2
 const report={viewport:[1920,1080],objects:p.objects.length,roadPoints:points.length,openMs:Math.round(opened),gestures:[]}
 async function drag(kind,x,z,dx,dz){
  await page.mouse.move(cx+x,cz+z)
  await page.mouse.down()
  await page.evaluate(()=>{
   const el=document.getElementById('layer')
   const times=[],delays=[]
   let received=0
   const record=event=>{
    const t=event.timeStamp
    received++
    requestAnimationFrame(()=>{
     const now=performance.now()
     delays.push(now-t)
     times.push(now)
    })
   }
   el.addEventListener('pointermove',record)
   window.endEditBench=()=>{
    el.removeEventListener('pointermove',record)
    const stats=values=>{
     values.sort((a,b)=>a-b)
     const at=k=>+(values[Math.min(values.length-1,Math.floor(values.length*k))]||0).toFixed(2)
     return {p50:at(.5),p95:at(.95),max:at(1)}
    }
    return {received,eventToFrameMs:stats(delays),intervalMs:stats(times.slice(1).map((n,i)=>n-times[i]))}
   }
  })
  for(const factor of [1,0,1,0,1])await page.mouse.move(cx+x+dx*factor,cz+z+dz*factor,{steps:22})
  const result=await page.evaluate(async()=>{
   await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))
   return window.endEditBench()
  })
  const t=performance.now()
  await page.mouse.up()
  await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
  await page.waitForFunction(()=>document.getElementById('status').innerText.includes('已缓存'),null,{timeout:40000})
  const row={kind,...result,commitMs:+(performance.now()-t).toFixed(2)}
  console.log(JSON.stringify(row));report.gestures.push(row)
  assert.ok(result.received>=40)
 }
 await drag('road-map',5,5,0,70)
 assert.equal(await get('pz'),'7')
 await shot('drag-road')
 await action('undo');await settle()
 assert.equal(await get('pz'),'0')
 await drag('building-map',5,-230,90,20)
 assert.equal(await get('x'),'-1')
 await action('undo');await settle()
 assert.equal(await get('x'),'-10')
 await page.mouse.click(cx+5,cz+5)
 await action('3d');await settle()
 await drag('road-3d',5,4,0,55)
 assert.ok(+await get('pz')>4)
 await shot('drag-3d');await action('undo');await settle()
 await drag('building-3d',5,-226,90,20)
 assert.equal(await get('x'),'-1')
 await action('undo');await settle()
 assert.equal(await get('x'),'-10')
 fs.writeFileSync(path.join(output,'edit-bench.json'),JSON.stringify(report,null,2))
 console.log('Edit bench OK. Open ms',report.openMs)
 assert.deepEqual(errors,[])
}
