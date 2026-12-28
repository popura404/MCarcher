import test from 'node:test'
import assert from 'node:assert/strict'
import {AIR,GRADES,chainage,generate,gradedCells,gradedRoad,makeRoad,objectBounds,positionAt,
 preset,regrade,resample,sectionWidth,validateNetworkRoad} from '../index.ts'
import {baked,key,p,read,verifySingle,verifyClipped} from './util.mjs'
import {snapPort,sampledPort} from '../graded-geometry.ts'

const expected=[
 [['shoulder',3],['lane',10],['median',3],['lane',10],['shoulder',3]],
 [['sidewalk',2],['cycle',2],['lane',5],['median',3],['lane',5],['cycle',2],['sidewalk',2]],
 [['sidewalk',2],['cycle',2],['lane',7],['cycle',2],['sidewalk',2]],
 [['sidewalk',2],['lane',5],['sidewalk',2]],
 [['sidewalk',1],['lane',5],['sidewalk',1]],
 [['shared',3]],[['path',2]]
]
const light=c=>c.lamp||!!c.insetLight
function cellsConnected(cells,label=''){
 const available=new Set(cells.map(c=>c.x+','+c.z))
 assert.ok(available.size,label)
 const queue=[cells[0]]
 available.delete(queue[0].x+','+queue[0].z)
 for(let i=0;i<queue.length;i++){
  const q=queue[i]
  for(const [x,z] of [[q.x-1,q.z],[q.x+1,q.z],[q.x,q.z-1],[q.x,q.z+1]])
   if(available.delete(x+','+z))queue.push({x,z})
 }
 assert.equal(available.size,0,label+' 孤立格 '+[...available].slice(0,4).join(' / '))
}
function tiled(roads){
 const whole=baked(roads,undefined,true),tiles=new Set()
 for(const k of whole.keys()){
  const [x,,z]=k.split(',').map(Number)
  tiles.add((x>>4)+','+(z>>4))
 }
 const rest=new Map(whole)
 for(const part of [...tiles].reverse()){
  const [cx,cz]=part.split(',').map(Number)
  const crop={minX:cx*16,maxX:cx*16+15,minZ:cz*16,maxZ:cz*16+15}
  for(const [k,s] of baked(roads,crop,true)){
   assert.equal(whole.get(k),s,'区块 '+part+' 坐标 '+k)
   assert.ok(rest.delete(k),k)
  }
 }
 assert.equal(rest.size,0)
 return whole
}

test('R1 七级 96 格整断面、标线、灯位和控制点切分保持统一里程',()=>{
 for(let i=0;i<7;i++)for(const reverse of [false,true]){
  const grade=GRADES[i],d=preset(grade),parts=expected[i]
  const width=[29,21,15,9,7,3,2][i]
  assert.deepEqual(d.section.map(b=>[b.kind,b.width]),parts)
  const a=[p(-48,-17),p(-31,-17),p(15,-17),p(48,-17)]
  const road=gradedRoad('r'+i,reverse?a.reverse():a,grade)
  assert.equal(road.width+2*road.sidewalk,width)
  assert.equal(chainage(road),96)
  const cells=gradedCells([road]).filter(c=>c.x>=-48&&c.x<=48)
  const map=verifySingle(road)
  assert.equal(cells.length,97*width)
  for(let s=0;s<=96;s++){
   const x=reverse?48-s:s-48
   const row=cells.filter(c=>c.x===x).sort((a,b)=>reverse?b.z-a.z:a.z-b.z)
   assert.equal(row.length,width)
   let k=0
   for(const [kind,count] of parts)for(let j=0;j<count;j++){
    const c=row[k++]
    assert.equal(c.kind,kind)
    assert.equal(c.along,s)
    const stripe=i<=4&&kind==='lane'&&j===Math.floor((count-1)/2)&&s%6<3
    assert.equal(c.state===road.markingMaterial,stripe,grade+' '+s+' / '+c.z)
    const lamp=i<=4&&(k===1||k===width)&&s%road.lampSpacing===road.lampSpacing/2
    assert.equal(light(c),lamp,grade+' '+s+' / '+c.z)
    if(lamp)assert.equal(read(map,c.x,i===4?64:69,c.z),'minecraft:sea_lantern')
   }
  }
  const saved=JSON.parse(JSON.stringify(road))
  validateNetworkRoad(saved)
  assert.deepEqual(baked([saved]),map)
  const diagonal=gradedRoad('d',[p(-48,-30),p(48,17)],grade)
  const surface=gradedCells([diagonal])
  for(let band=0;band<parts.length;band++)if(['lane','shared','path'].includes(parts[band][0]))
   cellsConnected(surface.filter(c=>c.band===band),grade+' 斜向车道 '+band)
  if(!reverse)tiled([diagonal])
 }
})

test('R1 端口须在同层中心采样线上，斜坡半格、负坐标和双层自交点可保存重开',()=>{
 const a=p(0,0),b=p(66,0,75),q=p(45,0,72),id='grade-break'
 for(const [start,end] of [[a,b],[b,a]]){
  const road=gradedRoad('incline',[start,end],'L4',{ports:[{...q,id,layer:0}]})
  validateNetworkRoad(JSON.parse(JSON.stringify(road)))
  assert.deepEqual(snapPort(start,end,(q.x-start.x)/(end.x-start.x)),q)
  assert.equal(sampledPort(start,end,q),(q.x-start.x)/(end.x-start.x))
  assert.deepEqual(gradedCells([road],{minX:q.x,maxX:q.x,minZ:q.z,maxZ:q.z}).map(cell=>cell.y),[72])
  for(const invalid of [p(45,0,71),p(45,0,73),p(45,1,72),p(-1,0),p(500,0)]){
   const corrupt=structuredClone(road)
   Object.assign(corrupt.network.ports[0],invalid)
   assert.throws(()=>validateNetworkRoad(corrupt),/接点不在同高道路中心线上 grade-break/)
   assert.throws(()=>gradedRoad('fail',[start,end],'L4',{ports:[{...invalid,id,layer:0}]}),/接点不在/)
  }
 }
 const crossing=[p(-81,-1),p(31,-1),p(31,-48,69),p(-17,-48,74),p(-17,34,74)]
 const ports=[{...p(-17,-1),id:'under',layer:0},{...p(-17,-1,74),id:'over',layer:1}]
 const high=gradedRoad('overpass',crossing,'L4',{ports})
 const moved=resample(high,crossing.map(c=>p(c.x-440,c.z+5,c.y+2)))
 validateNetworkRoad(JSON.parse(JSON.stringify(moved)))
 assert.deepEqual(moved.network.ports.slice(0,2),ports.map(t=>({...t,x:t.x-440,z:t.z+5,y:t.y+2})))
 const clip={minX:-457,maxX:-457,minZ:4,maxZ:4}
 assert.deepEqual(gradedCells([moved],clip).map(cell=>cell.y),[76,66])
})

test('R1、R2 拖动内部端口后，里程投影仍然落在斜向、弧形和跨区块坡道的采样格',()=>{
 const a=p(-100,-60,65),b=p(0,-60,65)
 const road=gradedRoad('edit',[a,b],'L4',{ports:[{...p(-83,-60,65),id:'mid',layer:0}]})
 const edited=resample(road,[a,p(-92,-57,66)])
 assert.deepEqual(edited.network.ports[0],{...p(-99,-60,65),id:'mid',layer:0})
 validateNetworkRoad(JSON.parse(JSON.stringify(edited)))
 for(const [x,z,h] of [[89,36,9],[36,-89,12],[-89,-36,-14],[-36,89,-12],[8,3,1],[8,5,1]]){
  const pair=[a,p(a.x+x,a.z+z,a.y+h)]
  for(const [u,v] of [pair,[...pair].reverse()]){
   const deck=gradedRoad('slope',[u,v],'L4')
   const actual=new Set(gradedCells([deck]).map(c=>key(c.x,c.y,c.z)))
   for(let i=0;i<=200;i++){
    const q=snapPort(u,v,i/200)
    const t=sampledPort(u,v,q)
    assert.ok(t!==undefined&&t>=0&&t<=1)
    assert.deepEqual(snapPort(u,v,t),q)
    assert.ok(actual.has(key(q.x,q.y,q.z)))
   }
  }
 }
 const ring=gradedRoad('ring',[a,p(a.x+40,a.z,a.y)],'L5',{shape:'circle',
  ports:[{...p(a.x,a.z-40,a.y),layer:0,id:'north'}]})
 const changed=resample(ring,[a,p(a.x+37,a.z+14,a.y)])
 assert.equal(changed.network.ports[0].id,'north')
 validateNetworkRoad(JSON.parse(JSON.stringify(changed)))
})

test('R1 里程断面覆盖、灯距、材质、改级与恢复预设',()=>{
 const parts=preset('L4').section
 parts[1].width=7
 const span={kind:'ground',from:21,to:81,section:parts,lampSpacing:8,material:'minecraft:bricks'}
 const road=gradedRoad('r',[p(-48,0),p(48,0)],'L4',{spans:[span],lampSpacing:14})
 assert.equal(road.width+2*road.sidewalk,11)
 const row=x=>gradedCells([road],{minX:x,maxX:x})
 for(const x of [-28,-27,0,32,33])assert.equal(row(x).length,x>=-27&&x<33?11:9)
 assert.equal(row(0).find(c=>c.z===1).state,'minecraft:bricks')
 const keep=road.network.ports.map(p=>p.id)
 assert.deepEqual(regrade(road,'L3').network.ports.map(p=>p.id),keep)
 assert.equal(regrade(road,'L3').network.spans[0].material,'minecraft:bricks')
 const reset=regrade(road,'L4',true)
 assert.equal(reset.network.spans[0].section,undefined)
 assert.equal(reset.width+reset.sidewalk*2,9)
 assert.deepEqual(gradedCells([road]).filter(c=>c.z>0&&c.lamp).map(c=>Math.round(c.along)).sort((a,b)=>a-b),
  [7,21,29,37,45,53,61,69,77,88])
 tiled([road])
})

test('R1 斜向灯位逐站成对落在最外格，单列裁剪不会另选灯位',()=>{
 const at=p(-76,-121)
 for(const grade of GRADES.slice(0,5))for(const [dx,dz] of [[89,36],[-36,89],[36,-89],[-89,-36],[68,68]]){
  const road=gradedRoad('lamps',[at,p(at.x+dx,at.z+dz)],grade)
  const lamps=gradedCells([road]).filter(light)
  const spacing=road.lampSpacing
  for(let station=spacing/2;station<chainage(road);station+=spacing){
   const pair=lamps.filter(c=>Math.abs(c.along-station)<1)
   assert.deepEqual(new Set(pair.map(c=>Math.sign(c.lateral))),new Set([-1,1]))
  }
  assert.equal(lamps.length,2*Math.ceil(chainage(road)/spacing-.5))
  for(const c of lamps){
   assert.ok(c.edge&&!c.junction)
   const clip={minX:c.x,maxX:c.x,minZ:c.z,maxZ:c.z}
   assert.deepEqual(gradedCells([road],clip),[c])
  }
 }
})

test('R1 改级保留人工选项，恢复预设清除风格引用与可选灯具配色，不丢结构和接点',()=>{
 const paints={material:'minecraft:andesite',sidewalkMaterial:'minecraft:calcite',markingMaterial:'minecraft:bricks',
  poleMaterial:'minecraft:iron_block',plinthMaterial:'minecraft:stone',lampMaterial:'minecraft:glowstone'}
 const props={name:'旧支路',markings:false,lamps:true,lampSpacing:18,clearance:7,foundation:2,...paints}
 const old={...makeRoad('hand',[p(-48,0),p(48,0)],props),manual:true}
 const upgraded=regrade(old,'L4')
 for(const [key,value] of Object.entries({...props,manual:true}))assert.equal(upgraded[key],value,key)
 assert.equal(regrade(old,'L7').markings,false)
 const span={kind:'bridge',from:16,to:79,material:'minecraft:bricks',lampSpacing:9,
  rail:'minecraft:iron_block',pierSpacing:10,keepWater:true}
 const style={id:'local',revision:2}
 const road={...gradedRoad('hand',old.points,'L4',{...props,spans:[span],style,freight:false,
  pedestrians:false,vehicles:false}),locked:true,manual:true}
 const saved=structuredClone(road)
 const changed=regrade(road,'L3')
 assert.deepEqual(changed.network.style,style)
 for(const type of ['freight','pedestrians','vehicles'])assert.equal(changed.network[type],false)
 assert.equal(changed.markings,false)
 const reset=regrade(road,'L4',true)
 assert.ok(!('style' in reset.network))
 for(const key of ['lampMaterial','poleMaterial','plinthMaterial'])assert.ok(!(key in reset),key)
 assert.deepEqual(reset.network.spans,[{kind:'bridge',from:16,to:79,rail:'minecraft:iron_block',pierSpacing:10,keepWater:true}])
 assert.deepEqual(reset.network.ports,road.network.ports)
 assert.equal(reset.foundation,2)
 assert.ok(reset.locked&&reset.manual&&reset.markings&&reset.network.vehicles&&reset.network.pedestrians&&reset.network.freight)
 assert.equal(reset.lampSpacing,14)
 assert.deepEqual(road,saved)
 validateNetworkRoad(JSON.parse(JSON.stringify(reset)))
})

test('R1、R2 狭窄人行带嵌灯后两侧步行四邻域连续，沿线不借车道',()=>{
 for(const grade of ['L2','L3','L4','L5'])for(const [dx,dz] of [[96,0],[89,36],[-36,89],[64,64],[-89,-36],[0,-96]]){
  const r=gradedRoad('r',[p(-42,-10),p(-42+dx,-10+dz)],grade)
  const cells=gradedCells([r]),map=baked([r])
  for(const sign of [-1,1]){
   const side=cells.filter(c=>Math.sign(c.lateral)===sign&&c.kind==='sidewalk'&&!c.lamp)
   cellsConnected(side,grade+' '+[dx,dz,sign])
   for(const c of side.filter(light)){
    assert.equal(c.state,'minecraft:sea_lantern')
    for(const y of [65,66])assert.equal(read(map,c.x,y,c.z),AIR)
   }
  }
  if(grade==='L5')assert.ok(cells.filter(light).every(c=>c.insetLight&&!c.lamp))
  if(dx===96){
   const split=gradedRoad('r',[r.points[0],p(-3,-10),r.points[1]],grade)
   assert.deepEqual(baked([split]),map)
  }
 }
 for(const radius of [8,16,32,64]){
  const r=gradedRoad('ring',[p(2,-3),p(radius+2,-3)],'L5',{shape:'circle'})
  const cells=gradedCells([r])
  for(const sign of [-1,1])cellsConnected(cells.filter(c=>c.kind==='sidewalk'&&!c.lamp&&Math.sign(c.lateral)===sign))
  cellsConnected(cells.filter(c=>c.kind==='lane'))
 }
})

test('R2 半径 8、16、32、64 的闭环保持四邻域，采样、方向、负坐标分块一致',()=>{
 for(const radius of [8,16,32,64])for(const grade of ['L6','L7']){
  const o=p(-35,-17),r=gradedRoad('ring',[o,p(o.x+radius,o.z)],grade,{shape:'circle'})
  assert.equal(r.network.ports.length,0)
  assert.equal(r.network.radius,radius)
  assert.deepEqual(r.points[0],r.points.at(-1))
  assert.ok(Math.abs(chainage(r)-Math.PI*2*radius)<2)
  assert.ok(r.points.length>8)
  for(const pt of r.points)assert.ok(Math.abs(Math.hypot(pt.x-o.x,pt.z-o.z)-radius)<.8)
  cellsConnected(gradedCells([r]),grade+' '+radius)
  assert.deepEqual(baked([r]),baked([{...r,network:{...r.network,direction:'reverse'}}]))
  tiled([r])
 }
 assert.throws(()=>gradedRoad('r',[p(0,0),p(8,0)],'L1',{shape:'circle'}),/半径至少/)
 assert.throws(()=>gradedRoad('r',[p(0,0),p(10,10)],'L4',{shape:'roundabout',direction:'both'}),/单向/)
 const override=gradedRoad('r',[p(0,0),p(10,0)],'L4',{shape:'roundabout',radius:10.5})
 const moved=resample(override,[p(3,5),p(13,5)])
 assert.equal(moved.network.radius,10.5)
 const resized=resample(moved,[p(3,5),p(25,5)])
 assert.equal(resized.network.radius,22)
 assert.deepEqual(resized.points[0],p(25,5))
 validateNetworkRoad(JSON.parse(JSON.stringify(resized)))
})

test('R2 跨区块曲线、圆角和闭环使用同一采样，反向连续、标高终点和逐格裁剪一致',()=>{
 const curves=[
  ['arc',[p(-32,-16),p(0,-48),p(32,-16)]],
  ['rounded',[p(-64,-32),p(-16,-32),p(-16,16),p(40,16)]],
  ['smooth',[p(-104,0),p(-52,-25),p(-1,0),p(53,25),p(103,0)]],
  ['loop',[p(-48,0),p(-12,-36),p(24,0),p(-12,36)]]
 ]
 for(const [shape,controls] of curves){
  const opts={shape,...shape==='rounded'?{radius:12}:{}}
  const r=gradedRoad('s',controls,'L5',opts)
  assert.ok(r.points.length>controls.length)
  assert.deepEqual(r.network.controls,controls)
  validateNetworkRoad(r)
  assert.deepEqual(r.points[0],controls[0])
  assert.deepEqual(r.points.at(-1),shape==='loop'?controls[0]:controls.at(-1))
  assert.equal(r.network.ports.length,shape==='loop'?0:2)
  const rev=gradedRoad('s',[...controls].reverse(),'L5',opts)
  if(shape!=='loop')assert.deepEqual(r.points,[...rev.points].reverse())
  for(const road of [r,rev]){
   cellsConnected(gradedCells([road]).filter(c=>c.kind==='lane'),shape)
   tiled([road])
   verifyClipped([road],[{minX:-17,maxX:0,minY:65,maxY:67,minZ:-48,maxZ:91}])
  }
  const moved=resample(r,controls.map(q=>({...q,x:q.x-61,z:q.z-12})))
  validateNetworkRoad(moved)
  assert.deepEqual(moved.points,r.points.map(q=>({...q,x:q.x-61,z:q.z-12})))
  assert.deepEqual(moved.network.ports.map(t=>t.id),r.network.ports.map(t=>t.id))
  assert.throws(()=>validateNetworkRoad({...r,points:r.points.slice(1)}),/采样/)
 }
 const diagonal=gradedRoad('s',[p(-48,-31,60),p(48,32,72)],'L4')
 assert.equal(positionAt(diagonal,chainage(diagonal)/2).y,66)
 assert.deepEqual(gradedCells([diagonal],{minX:0,maxX:0,minZ:0,maxZ:0}).map(c=>c.y),[66])
 tiled([diagonal])
 assert.throws(()=>gradedRoad('r',[p(0,0),p(1,0),p(2,0)],'L7',{shape:'arc'}),/共线/)
 assert.throws(()=>gradedRoad('r',[p(0,0),p(3,0),p(3,10)],'L4',{shape:'rounded',radius:7}),/容不下/)
})

test('R2 一格斜道不丢四邻接，万里道路只裁剪一个区块',()=>{
 for(const pair of [[1,1],[5,1],[-5,3],[-4,-7],[1,-8],[0,1]])for(const reverse of [false,true]){
  const points=[p(-39,-26),p(-39+8*pair[0],-26+8*pair[1])]
  const path=gradedRoad('one',reverse?points.reverse():points,'L7',{section:[{kind:'path',width:1}]})
  cellsConnected(gradedCells([path]),pair.join())
  tiled([path])
 }
 const r=gradedRoad('long',[p(-29000000,-29000000),p(29000000,29000000)],'L1')
 const clip={minX:-64,maxX:-49,minZ:-64,maxZ:-49,minY:64,maxY:64}
 assert.equal(baked([r],clip).size,256)
})
test('R3 多向路口切断标线和路灯，斑马线与指定过街点一致，跨层不合并',()=>{
 const a=gradedRoad('main',[p(-43,0),p(53,0)],'L4',{lampSpacing:8,crossings:[{id:'zebra',x:-18,y:64,z:0,width:3}]})
 const side=(id,x,z,y=64)=>gradedRoad(id,[p(0,0,y),p(x,z,y)],'L4',{lampSpacing:8})
 const u=side('up',0,-40),d=side('down',0,40),diag=side('diag',30,30)
 const fork=[u,side('left',-36,21),side('right',36,21)]
 for(const legs of [[a,u],[a,u,d],fork,[a,diag],[a,u,d,diag]]){
  const cells=gradedCells(legs),cross=cells.filter(c=>c.junction)
  assert.ok(cross.length>0)
  assert.ok(cells.every(c=>!c.lamp||!c.junction&&!c.crossing&&c.kind==='sidewalk'))
  assert.ok(cross.every(c=>c.state!==a.markingMaterial))
  const center=cross.find(c=>!c.x&&!c.z)
  assert.deepEqual(new Set(center.roadIds),new Set(legs.map(r=>r.id)))
  cellsConnected(cells.filter(c=>c.kind==='lane'))
  assert.deepEqual(tiled(legs),baked([...legs].reverse()))
 }
 const zebra=gradedCells([a]).filter(c=>c.crossing)
 assert.equal(zebra.length,27)
 assert.ok(zebra.every(c=>Math.abs(c.x+18)<=1))
 assert.deepEqual(new Set(zebra.filter(c=>c.kind==='lane').map(c=>c.state)),new Set([a.markingMaterial,a.material]))
 const high=side('high',0,36,74),q=gradedCells([a,high],{minX:0,maxX:0,minZ:0,maxZ:0})
 assert.deepEqual(q.map(c=>c.y),[74,64])
 assert.ok(q.every(c=>!c.junction&&!c.roadIds))
 tiled([a,high])
})

test('R3 尽端的圆形及 T 形回车空间、方向、净空和跨层结构',()=>{
 const make=end=>{
  const r=gradedRoad('end',[p(-28,-16),p(0,-16)],'L5')
  r.network.ports[1].end=end
  return r
 }
 const byType=['end','tee','circle'].map(type=>{
  const r=make(type)
  const cells=gradedCells([r])
  cellsConnected(cells.filter(c=>c.kind==='lane'))
  verifySingle(r);tiled([r])
  return cells.length
 })
 assert.ok(byType[0]<byType[1]&&byType[1]<byType[2])
 const r=gradedRoad('bridge',[p(-48,0,74),p(48,0,74)],'L4',{
  foundation:2,spans:[{from:10,to:86,kind:'bridge',clearance:6}]})
 r.network.works=[{x:0,z:0,lo:71,hi:73,state:'minecraft:stone_bricks',role:'deck'},
  {x:0,z:5,lo:73,hi:75,state:'minecraft:cobblestone',role:'rail'}]
 validateNetworkRoad(r)
 const map=tiled([r,gradedRoad('under',[p(0,-28),p(0,28)],'L4')])
 assert.equal(read(map,0,73,0),'minecraft:stone_bricks')
 assert.equal(read(map,0,75,5),'minecraft:cobblestone')
 assert.equal(read(map,-4,73,0),undefined)
 assert.equal(read(map,-40,73,0),'minecraft:stone')
 assert.equal(read(map,0,80,0),AIR)
 assert.equal(read(map,0,65,0),AIR)
 assert.ok(gradedCells([r]).filter(c=>c.structure==='bridge').every(c=>!c.lamp))
 assert.equal(objectBounds(r).minY,71)
 verifySingle(r)
})

test('R3 两条主干路的中心不留隔离带孤岛，交叉层、平行线及过街点标高分开校验',()=>{
 const a=gradedRoad('x',[p(-40,0),p(40,0)],'L2')
 const b=gradedRoad('z',[p(0,-40),p(0,40)],'L2')
 const center={minX:-1,maxX:1,minZ:-1,maxZ:1}
 const cells=gradedCells([a,b],center)
 assert.equal(cells.length,9)
 assert.ok(cells.every(c=>c.junction&&c.kind==='lane'&&c.state===a.material&&!c.lamp))
 assert.deepEqual(tiled([a,b]),baked([b,a]))
 const parallel=gradedRoad('other',a.points,'L2')
 assert.ok(gradedCells([a,parallel],center).every(c=>c.kind==='median'))
 const above=gradedRoad('above',[p(0,-40,74),p(0,40,74)],'L2')
 assert.ok(gradedCells([a,above],center).every(c=>c.kind==='median'&&!c.junction))
 for(const point of [p(7,0,74),p(7,28),p(-400,0)]){
  assert.throws(()=>gradedRoad('bad',a.points,'L2',{crossings:[{...point,id:'x'}]}),/过街点/)
 }
})

test('R1 未分级道路与新图层共存，旧灯座、净空、偶数宽与多层逐块不变',()=>{
 const far=gradedRoad('far',[p(400,-100),p(430,-100)],'L2')
 const clip={minX:-128,maxX:127,minZ:-128,maxZ:127}
 for(const width of [1,2,5,6,12])for(const sidewalk of [0,1,3]){
  const old=makeRoad('legacy',[p(-65,-32,63),p(-8,-13,67),p(53,47,63)],{width,sidewalk,lamps:true,lampSpacing:8,foundation:3,clearance:8})
  const other=makeRoad('deck',[p(0,-70,72),p(0,67,72)],{width:7,sidewalk:2,foundation:2,clearance:4,lamps:true})
  assert.deepEqual(baked([old,other,far],clip,true),baked([old,other],clip,true))
 }
 const o=makeRoad('old',[p(-40,0),p(36,0)],{lamps:true,lampSpacing:8,clearance:5})
 const n=gradedRoad('n',[p(-4,-30),p(-4,30)],'L5')
 const cells=gradedCells([o,n])
 assert.ok(cells.filter(c=>c.junction).every(c=>!c.lamp))
 assert.ok(cells.find(c=>c.x===-4&&c.z===0).roadIds.includes('old'))
 tiled([o,n])
})

test('R1 路面快照拒绝远离曲线、越出高度、过量写入与过期控制点',()=>{
 const r=gradedRoad('safe',[p(-96,-96),p(96,96)],'L4')
 const valid={x:0,z:0,lo:22,hi:63,state:'minecraft:stone',role:'pier'}
 const verify=works=>validateNetworkRoad({...r,network:{...r.network,works}})
 verify([valid])
 assert.throws(()=>verify([{...valid,x:-95,z:95}]),/施工范围/)
 assert.throws(()=>verify([{...valid,hi:78}]),/施工范围/)
 assert.throws(()=>verify([{...valid,lo:64}]),/结构区间/)
 assert.throws(()=>verify(Array(1200).fill({...valid,lo:-1200})),/125 万/)
 assert.throws(()=>validateNetworkRoad({...r,points:[p(-96,-96),p(90,96)]}),/采样/)
 assert.throws(()=>validateNetworkRoad({...r,network:{...r.network,ports:[...r.network.ports,r.network.ports[0]]}}),/重复/)
})
