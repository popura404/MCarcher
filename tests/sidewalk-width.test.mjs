import test from 'node:test'
import assert from 'node:assert/strict'
import {writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {temporary} from '../world/test/fixtures.cjs'
import {tools} from '../mcp/tools.cjs'
import {tools as desktopTools} from '../mcp/editor-tools.cjs'
import {districtClient,districtEditor} from './fixtures/city-mcp.mjs'
import {bundle} from './bundle.mjs'

const {fresh,initialView,serialize,createSession,makeRoad,gradedRoad,compileBoxes,canonicalState,auditWalkWidth}=bundle(`
 export {fresh,initialView,serialize} from './src/model'
 export {createSession} from './mcp/session'
 export {makeRoad,gradedRoad,canonicalState} from './engine/index.ts'
 export {compileBoxes} from './src/structure'
 export {auditWalkWidth} from './src/streets/width'
`)
const p=(x,y,z)=>({x,y,z})
const line=[p(-48,64,0),p(48,64,0)]
const street=(sidewalk=3,options={},points=line)=>makeRoad('street',points,{width:7,lamps:false,sidewalk,...options})
const change=(...boxes)=>compileBoxes('obstruction',p(0,0,0),'检查',
 boxes.map(b=>[...b.slice(0,-1),canonicalState(b.at(-1))]),{cells:0,writes:0,volume:0})
const one=(x,y,z,state='stone')=>change([x,y,z,x,y,z,state])
const check=(road,required=2,others=[],zones=[])=>auditWalkWidth({...fresh(),objects:[road,...others],zones},road,required)
function widths(a,left,right){
 assert.ok(a.complete,JSON.stringify(a))
 assert.deepEqual(a.sides.map(s=>[s.side,s.minimum,s.passed]),[
  ['left',left,left>=a.required],['right',right,right>=a.required]
 ])
 assert.equal(a.minimum,Math.min(left,right))
 assert.equal(a.passed,a.minimum>=a.required)
}

test('十档铺装的净宽由真实路带决定，手放墙柱扣除被占用的一侧',()=>{
 const profiles=[['old-alley',2,1],['plain',3,2],['shaded',4,2],['market',5,3],['arterial',6,3],
  ['riverside',3,2],['estate',3,2],['park',3,2],['arcade',3,2],['plaza',8,4]]
 for(const [sidewalkProfile,w,required] of profiles){
  const options={sidewalkProfile},road=street(w,options)
  widths(check(road,required),w,w)
  widths(check(street(w),required),w,w)
  const lost=change([0,65,-4-(w-required),0,66,-4,'stone'])
  const narrow=check(road,required,[lost])
  widths(narrow,required-1,w)
  assert.equal(narrow.sides[0].point.x,0)
  for(const points of [[p(0,64,0),p(70,64,70)],[p(0,64,0),p(70,64,0),p(70,64,70)]]){
   const curved=check(street(w,options,points),required)
   assert.ok(curved.passed,JSON.stringify(curved))
  }
 }
})

test('转向、偶数车道、负坐标和斜线按方块足迹复核，不能按名义宽度放行',()=>{
 const bends=[p(-78,64,-80),p(-8,64,-80),p(-8,64,-10)]
 widths(check(street(2,{},bends)),1,2)
 widths(check(street(2,{},bends.toReversed())),2,1)
 widths(check(street(3,{},[bends[0],bends[2]]),3),2,2)
 const pole=one(-1,65,-3)
 widths(check(street(3,{width:6}),3,[pole]),2,3)
 widths(check(street(3,{width:6},line.toReversed()),3,[pole]),3,2)
})

test('连续净宽要求整段可通行，紧邻错位瓶颈不可跳过，也不可借圆头绕行',()=>{
 const road=street()
 const stagger=dx=>change([0,65,-6,0,65,-6,'stone'],[dx,65,-4,dx,65,-4,'stone'])
 widths(check(road,2,[stagger(1)]),1,3)
 widths(check(road,2,[stagger(4)]),2,3)
 for(const x of [-48,0,48]){
  const wall=change([x,65,-6,x,65,-4,'bricks'])
  widths(check(road,1,[wall]),0,3)
 }
})

test('路灯、树池、净空、手工覆盖、保护格和隐藏图层均按合成结果复核',()=>{
 const road=street()
 widths(check(street(3,{lamps:true,lampSpacing:12}),3),2,2)
 for(const [y,state] of [[64,'smooth_stone'],[64,'air'],[64,'dirt'],[65,'oak_log'],[66,'oak_leaves'],[66,'iron_bars']]){
  const block=one(0,y,-5,state)
  const result=check(road,2,[{...block,manual:true}])
  widths(result,1,3)
  assert.deepEqual(result.sides[0].point,p(0,y,-5))
  widths(check(road,3,[{...block,hidden:true}]),3,3)
 }
 widths(check(road,3,[one(0,67,-5,'oak_leaves')]),3,3)
 for(const y of [64,65,66,67]){
  const zone={minX:0,maxX:0,minY:y,maxY:y,minZ:6,maxZ:6}
  widths(check(road,3,[],[zone]),3,y===67?3:2)
 }
 const wall=one(0,65,-5),erased={...one(0,65,-5,'air'),manual:true,id:'erased'}
 widths(check(road,3,[erased,wall]),3,3)
})

test('普通路与分级道路交会要区分同层禁行、立交和实际桥墩',()=>{
 const road=street(),across=y=>[p(0,y,-45),p(0,y,45)]
 const highway=gradedRoad('motor',across(64),'L1',{lamps:false})
 const crossing=makeRoad('crossing',across(64))
 for(const other of [highway,crossing])widths(check(road,1,[other]),0,0)
 const bridge=gradedRoad('bridge',across(70),'L1',
  {lamps:false,layer:1,spans:[{kind:'bridge',from:0,to:90,keepWater:true,pierSpacing:12}]})
 widths(check(road,3,[bridge]),3,3)
 bridge.network.works=[{x:0,z:-5,lo:65,hi:69,state:'minecraft:stone',role:'pier'}]
 widths(check(road,2,[bridge]),1,3)
})

test('未知、超限、自交与不支持的输入不会被标成完整通行，取消请求立即退出',()=>{
 const road=street(),project={...fresh(),objects:[road]}
 for(const invalid of [0,1.5,65])assert.throws(()=>auditWalkWidth(project,road,invalid))
 assert.throws(()=>auditWalkWidth(project,road,2,AbortSignal.abort()),{name:'AbortError'})
 widths(check(street(0)),0,0)
 const missing=check(road,2,[one(0,65,-6,'custom:unknown')])
 assert.equal(missing.sides[0].passed,false)
 assert.equal(missing.sides[1].passed,true)
 const large=check(street(3,{},[p(-2000000,64,0),p(2000000,64,0)]))
 assert.equal(large.stats.samples,0)
 const folded=street(5,{},[p(0,64,0),p(50,64,0),p(50,64,12),p(0,64,12)])
 const shortcut=check(folded,2,[change([25,65,4,25,66,9,'stone'])])
 assert.match(shortcut.sides[0].reason,/折返/)
 for(const result of [large,missing,shortcut,check({...road,hidden:true}),check(street(3,{},[...line,p(0,64,12),line[0]])),
  check(street(3,{},[line[0],p(48,65,0)])),check(gradedRoad('motor',line,'L1')),
  auditWalkWidth({...project,world:{path:'private-path'}},road,2)]){
  assert.equal(result.complete,false)
  assert.equal(result.passed,false)
  assert.doesNotMatch(JSON.stringify(result),/private-path/)
 }
})

test('桌面与独立 MCP 读取相同的净宽，独立端候选检查保持草稿版本不变',async t=>{
 const temp=await temporary()
 let session,editor,cli,desktop
 t.after(async()=>{
  cli?.close();desktop?.close();editor?.close()
  try{await session?.close()}finally{await temp.cleanup()}
 })
 const road=street(5,{sidewalkProfile:'market'}),project={...fresh(),objects:[road,one(-12,66,8)]}
 const area={minX:-60,maxX:60,minY:60,maxY:76,minZ:-24,maxZ:24}
 await writeFile(join(temp.dir,'roads.mcs'),serialize(project,initialView()))
 session=await createSession({root:temp.dir,project:'roads.mcs'})
 cli=await districtClient(tools,session.call)
 editor=await districtEditor({project,area},initialView())
 desktop=await districtClient(desktopTools,editor.dispatch)
 for(const {call} of [cli,desktop]){
  const {revision}=await call('studio_status')
  const inspect=extra=>call('inspect_district',{revision,mode:'sidewalkWidth',roadId:road.id,...extra})
  const draft=await inspect()
  assert.equal(draft.scope,'draft')
  assert.equal(draft.required,3)
  widths(draft,5,4)
  widths(await inspect({clearWidth:5}),5,4)
  for(const invalid of [{roadId:'missing'},{clearWidth:2},{includePath:true},{ids:[road.id]}])
   await assert.rejects(inspect(invalid))
  assert.doesNotMatch(JSON.stringify(draft),/"(?:path|objects|palette|template)":/)
  if(call===cli.call){
   const wall={type:'structure.add',x:0,y:65,z:-8,boxes:[[0,0,0,0,1,2,'minecraft:bricks']]}
   const blocked=await call('validate_design',{revision,operations:[wall]})
   assert.ok(blocked.valid,JSON.stringify(blocked.issues))
   const candidate=await inspect({planId:blocked.planId})
   assert.equal(candidate.scope,'candidate')
   widths(candidate,2,4)
  }
  assert.deepEqual(await inspect(),draft)
  assert.equal((await call('studio_status')).revision,revision)
 }
})
