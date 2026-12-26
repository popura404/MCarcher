import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {bundle} from './bundle.mjs'

const {checkRoadLesson,proposal,fresh,shift,pt,makeRoad,makePrefab}=bundle(
  "export * from './src/road-lesson.ts';export * from './src/planner.ts';"+
  "export * from './src/model.ts';export {makeRoad,makePrefab} from './engine/index.ts'"
)
const md=readFileSync(new URL('../skills/yuushya-roads/SKILL.md',import.meta.url),'utf8')
const example=JSON.parse(/\x60{3}mapstudio\s*([\s\S]*?)\x60{3}/.exec(md)[1])
const materials={
  'yuushya:asphalt':'沥青','yuushya:road_marking_arrow_forward':'箭头',
  'yuushya:road_fence':'护栏','yuushya:white_concrete_top':'横道',
  'doomsday_decoration:cement':'水泥'
}
const center=pt(-10003,83,20481)
function lesson(change=()=>{},origin=center){
  assert.equal(example.anchor,'center')
  const operations=structuredClone(example.operations)
  change(...operations)
  for(const o of operations){
    if(o.points)o.points=o.points.map(([x,y,z])=>[x+origin.x,y+origin.y,z+origin.z])
    else{ o.x+=origin.x; o.y+=origin.y; o.z+=origin.z } // boxes stay local
  }
  return proposal(JSON.stringify({operations}),fresh(),undefined,materials).objects
}
function paint(x,y,z,block){
  const t={name:'笔刷',width:1,depth:1,height:1,palette:[block],blocks:[0,0],warnings:[]}
  return {...makePrefab('paint',center.x+x,center.y+y,center.z+z,t,{includeAir:true}),manual:true}
}
function done(objects,selected){
  const steps=checkRoadLesson(objects,selected)
  assert.equal(steps.length,5)
  assert.ok(steps.every(s=>s.pass),JSON.stringify(steps))
  assert.ok(steps.some(s=>s.title.includes('草稿')))
}
function fails(objects,topic,detail,selected){
  const steps=checkRoadLesson(objects,selected)
  const step=steps.find(s=>s.title.includes(topic))
  assert.ok(step&&!step.pass,JSON.stringify(steps))
  if(detail)assert.match(step.detail,detail)
}

test('tutorial mapstudio proposal succeeds after translation, reversal and renaming without changing the draft',()=>{
  for(const origin of [center,pt(0,-22,0),pt(8999999,101,-15413)]){
    const objects=lesson(()=>{},origin)
    const before=structuredClone(objects)
    done(objects)
    done(objects,objects[0].id)
    assert.deepEqual(objects,before)
    objects[0].points.reverse()
    objects.forEach(o=>{o.name='未命名'})
    done(objects.map(o=>shift(o,12,9,-9)))
  }
})

test('finds a hand-drawn level run with intermediate nodes and unrelated roads',()=>{
  const items=lesson((r,m,f)=>{
    r.sidewalkMaterial='doomsday_decoration:cement'
    r.points=[[24,0,0],[12,0,0],[-7,0,0],[-24,0,0]]
    m.x+=3
    f.x-=1
  })
  const other=makeRoad('other',[pt(0,64,0),pt(48,64,0)],{name:'练习路 · 双向两车道'})
  done([...items,other],items[2].id)
  fails([...items,other],'沥青',/asphalt/,'other')
  const copy=shift(items[0],300,12,0)
  copy.id='same-shape'
  done([...items,copy])
  fails([...items,copy],'箭头',undefined,copy.id)
})

test('checks actual asphalt, both curbs and outer footpaths including last manual writes',()=>{
  const items=lesson()
  fails(lesson(r=>r.material='minecraft:black_concrete'),'沥青',/asphalt/)
  fails(lesson(r=>r.width=9),'横截面',/7 格/)
  fails(lesson(r=>r.sidewalk=1),'路缘',/2 格/)
  fails([paint(11,0,3,'minecraft:air'),...items],'沥青')
  fails([...items,paint(-6,0,-4,'minecraft:air')],'路缘')
  fails([...items,paint(4,2,5,'minecraft:stone')],'路缘',/净空/)
  done([...items,{...paint(-6,0,-4,'minecraft:air'),hidden:true}])
})

test('arrows must be on both halves, correctly faced at road height plus one, with asphalt support',()=>{
  const [r,m,f]=lesson()
  fails([r,f],'箭头')
  fails([r,shift(m,0,1,0),f],'箭头',/上方/)
  fails([r,shift(m,0,0,1),f],'箭头',/中心线/)
  fails([paint(9,0,-2,'minecraft:air'),r,m,f],'箭头',/支撑/)
  fails([paint(-9,1,2,'minecraft:air'),r,m,f],'箭头')
  fails(lesson((r,m)=>m.boxes[4][6]='yuushya:road_marking_arrow_forward[facing=east]'),'箭头',/朝西/)
  done(lesson((r,m)=>{m.boxes[4][6]='yuushya:road_marking_arrow_forward[facing=west,waterlogged=false]'}))
})

test('crossing requires all four three-wide stripes, alternating gaps and two-block clearance through sidewalks',()=>{
  const items=lesson()
  fails(lesson((r,m)=>m.boxes[0][3]=0),'人行横道',/3 格/)
  fails(lesson((r,m)=>m.boxes.splice(1,1)),'人行横道')
  fails([...items,paint(0,0,2,'yuushya:white_concrete_top')],'人行横道')
  fails([...items,paint(1,1,-4,'yuushya:road_fence[facing=south,pos=none]')],'开口',/护栏/)
  fails([...items,paint(-1,2,5,'minecraft:stone')],'开口')
  fails([...items,paint(0,0,4,'minecraft:air')],'开口')
  done([...items,paint(0,3,1,'minecraft:stone')])
})

test('each roadside guardrail must face inward and rest on the final inner curb',()=>{
  const [r,m,f]=lesson()
  fails([r,m,{...f,hidden:true}],'护栏')
  fails(lesson((r,m,f)=>f.boxes.splice(3)),'护栏')
  fails(lesson((r,m,f)=>f.boxes[3][6]='yuushya:road_fence[facing=south,pos=left]'),'护栏',/朝北/)
  fails([r,m,shift(f,0,0,1)],'护栏',/内侧/)
  fails([r,m,shift(f,0,1,0)],'护栏',/上方/)
  fails([...lesson(),paint(-16,0,-4,'minecraft:air')],'护栏',/落在/)
  fails([...lesson(),paint(10,1,5,'yuushya:road_fence[facing=north,pos=none]')],'护栏',/内侧/)
})

test('guardrail pos follows actual neighbours, including single posts and gaps made by a brush',()=>{
  const items=lesson()
  for(const [i,pos] of ['right','middle','left','left','middle','right'].entries()){
    const broken=lesson((r,m,f)=>{f.boxes[i][6]=f.boxes[i][6].replace('pos='+pos,'pos=none')})
    fails(broken,'护栏',new RegExp('pos='+pos))
  }
  fails([...items,paint(-18,1,-4,'minecraft:air')],'护栏',/pos=left/)
  fails([...items,paint(10,1,4,'yuushya:road_fence[facing=north,pos=right]')],'护栏',/pos=none/)
  done(lesson((r,m,f)=>{f.boxes=[
    [-8,0,-4,-8,0,-4,'yuushya:road_fence[facing=south,pos=none]'],
    [10,0,4,10,0,4,'yuushya:road_fence[pos=none,facing=north]']
  ]}))
})

test('gives one actionable draft instruction for missing, hidden, sloping, non-east-west or excessive work',()=>{
  const road=lesson()[0]
  const between=(x,y,z)=>makeRoad('chosen',[pt(0,64,0),pt(x,y,z)])
  for(const [items,why] of [
    [[],/可见道路/],[[{...road,hidden:true}],/可见道路/],
    [[between(0,64,48)],/东西向/],[[between(-48,64,1)],/东西向/],
    [[between(-48,63,0)],/高差/],[[between(2,64,0)],/太短/],
    [[between(29000000,64,0)],/过长/],[Array(257).fill(road),/过多/],
    [[{...road,points:Array(16385).fill(pt(0,0,0))}],/过多/]
  ]){
    const result=checkRoadLesson(items)
    assert.equal(result.length,1)
    assert.equal(result[0].pass,false)
    assert.match(result[0].detail,why)
  }
  fails([{...road,hidden:true},...lesson()],'草稿',/隐藏/,road.id)
})
