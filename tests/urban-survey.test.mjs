import test from 'node:test'
import assert from 'node:assert/strict'
import {bundle} from './bundle.mjs'
import {flatSite,riverSite,complexSite,planningContext} from './fixtures/planning.mjs'

const {surveySite,districtSpec,districtEntries}=bundle(`
 export {surveySite} from './src/urban/survey'
 export {districtSpec} from './src/urban/spec'
 export {districtEntries} from './src/district-audit'
`)
const specFor=({project,area,counts,connections,seed},extra={})=>districtSpec(project,{area,counts,connections,seed,...extra})

test('规划参数只接受声明的字段，验证范围、对象、标高、数量并与表单脱离',()=>{
 const s=flatSite(),valid=specFor(s,{connections:[{...s.connections[0],roadId:'west'}],keepIds:['west','west']})
 assert.deepEqual(valid.keepIds,['west'])
 assert.equal(valid.connections[0].roadId,'west')
 assert.deepEqual(valid.counts,s.counts)
 const p=s.connections[0]
 for(const [input,re] of [
  [{speling:3},/未知参数/],[{area:null},/规划选区/],[{area:{...s.area,maxX:1024}},/缩小/],
  [{area:{...s.area,minZ:-512,maxZ:511,minX:-512,maxX:511}},/缩小/],
  [{area:{...s.area,minY:320}},/最高 Y/],[{connections:[p,p]},/重复/],
  [{connections:[{...p,roadId:s.oldId}]},/道路不存在/],[{connections:[{...p,x:-500}]},/接点/],
  [{connections:[{...p,y:NaN}]},/接点/],[{counts:{house:1}},/未知参数/],[{counts:{warehouse:123,shop:7}},/128/],
  [{seed:-1},/种子/],[{spacing:10},/间距/],[{maxSlope:1},/水平距离/],[{mainWidth:3,branchWidth:5},/支路/],
  [{gap:1.5},/楼距/],[{waterBuffer:null},/水岸/],[{noBuild:[{}]},/禁建范围/],
  [{keepIds:['missing']},/找不到保留对象/],[{excludedLotIds:['../foo']},/编号无效/]
 ])assert.throws(()=>specFor(s,input),re)
 const clean=specFor(s)
 s.counts.warehouse=10;s.area.minX=9;p.x=-1
 assert.equal(clean.area.minX,-112)
 assert.equal(clean.counts.warehouse,6)
 assert.equal(clean.connections[0].x,-100)
})

test('平地按列保留旧楼、门前通道、保护地和附加禁建范围，空白处不读存档',async()=>{
 const s=flatSite(),ctx=planningContext(s),before=structuredClone(s.project)
 const noBuild=[{...s.area,minZ:90,maxZ:91}]
 const {at,stats}=await surveySite(ctx,specFor(s,{noBuild}))
 assert.equal(stats.chunks,0)
 assert.equal(stats.protected,23*32+224*2)
 assert.equal(stats.unknown,0)
 assert.equal(at(112,0).y,null)
 assert.match(at(-23,8).blocked,/保护区/)
 assert.match(at(20,90).blocked,/禁建/)
 assert.match(at(-89,-60).blocked,/锁定/)
 const old=s.project.objects.find(o=>o.id===s.oldId)
 for(const {outside:{x,z}} of districtEntries(old))assert.match(at(x,z).blocked,/入口/)
 assert.equal(at(-100,0).blocked,undefined)
 assert.equal(at(34,8).y,64)
 assert.deepEqual(s.project,before)
})

test('读取工程河床、水面与逐列退避带，不跨越保护绿带',async()=>{
 const s=riverSite(),ctx=planningContext(s)
 const {at,stats}=await surveySite(ctx,specFor(s,{waterBuffer:3}))
 assert.equal(at(0,-121).water,true)
 assert.equal(at(0,-121).y,63)
 assert.ok(stats.water>6000&&stats.buffer>2000)
 assert.equal(stats.protected,448*14)
 assert.equal(at(0,-109).buffer,true)
 assert.equal(at(0,-100).blocked,undefined)
 assert.match(at(0,-90).blocked,/保护/)
 const kept=await surveySite(ctx,specFor(s,{keepIds:['river'],waterBuffer:0}))
 assert.equal(kept.stats.buffer,0)
 assert.match(kept.at(0,-100).blocked,/保留/)
})

test('区块按八个一组读取，坡地按地面标高采样，高架与主路分开，缺块不是空气',async()=>{
 const s=complexSite(),ctx=planningContext(s)
 const reads=[]
 ctx.readChunks=(coords,detail)=>{assert.equal(detail,true);reads.push(coords.length);return s.readChunks(coords,detail)}
 const {at,stats,issues}=await surveySite(ctx,specFor(s))
 assert.equal(stats.chunks,120)
 assert.equal(Math.max(...reads),8)
 assert.equal(reads.length,21)
 assert.equal(reads.reduce((n,x)=>n+x,0),168,'原选区 120 块，水岸边带另读 48 块')
 assert.equal(at(0,0).y,67)
 assert.equal(at(64,0).y,70)
 assert.equal(at(-64,0).y,64)
 assert.equal(at(50,50).y,78)
 assert.equal(at(30,-26).water,true)
 assert.equal(stats.unknown,512)
 assert.deepEqual(issues.map(i=>i.code),['UNKNOWN_CHUNK','UNKNOWN_CHUNK','UNKNOWN_BANK'])
 assert.match(at(15,16).blocked,/未知地形/)
 assert.equal(at(15,16).water,false)
 assert.equal(at(16,16).y,null)
 assert.match(at(-32,32).blocked,/未完整/)
})

test('存档按详细方块保护地基空洞、屋面和容器，读取器故障不会退回平地',async()=>{
 const s=complexSite(),ctx=planningContext(s),area={minX:0,maxX:15,minZ:0,maxZ:15,minY:-64,maxY:319}
 const spec=specFor(s,{area,connections:[]})
 const [chunk]=await s.readChunks([[0,0]],true)
 chunk.blockEntities.push({x:0,y:45,z:0,id:'minecraft:chest'})
 const y=chunk.heights[1],sec=chunk.sections.find(sec=>sec.y===y>>4)
 sec.blocks[((y-1)&15)*256+1]=0
 sec.blocks[(y&15)*256+2]=chunk.top[2]=chunk.palette.push('minecraft:bricks')-1
 ctx.readChunks=async(coords,detail)=>(await s.readChunks(coords,detail)).map(c=>c?.cx===0&&c.cz===0?chunk:c)
 const result=await surveySite(ctx,spec)
 assert.match(result.at(0,0).blocked,/方块实体/)
 assert.match(result.at(1,0).blocked,/地基/)
 assert.match(result.at(2,0).blocked,/建筑/)
 assert.equal(result.at(3,0).blocked,undefined)
 ctx.readChunks=async()=>{throw Error('I/O')}
 const unknown=await surveySite(ctx,spec)
 assert.equal(unknown.stats.available,0)
 assert.equal(unknown.stats.unknown,256)
 ctx.world=undefined
 await assert.rejects(surveySite(ctx,spec),/离线/)
})

test('取消读取或工程替换会立即中止，不更改任何对象',async()=>{
 const s=complexSite(),ctx=planningContext(s),before=structuredClone(s.project)
 const ctl=new AbortController()
 await assert.rejects(surveySite(ctx,specFor(s),{signal:ctl.signal,onProgress:(_,done)=>{if(done)ctl.abort()}}),{name:'AbortError'})
 assert.deepEqual(s.project,before)
 ctx.readChunks=async()=>{ctx.project={...ctx.project};return []}
 await assert.rejects(surveySite(ctx,specFor(s)),/发生变化/)
 assert.deepEqual(s.project,before)
})
