'use strict'
const assert=require('node:assert/strict')
const {runQA,fail}=require('./planning-ui-qa.cjs')

async function main(){
 const {bundle}=await import('../tests/bundle.mjs')
 const {fresh,makeBuilding,makeRoad}=bundle(`
  export {fresh} from './src/model'
  export {makeBuilding,makeRoad} from './engine/index.ts'
 `)
 const home=makeBuilding('home',-8,64,-6,{style:'residential',width:17,depth:13,floors:2})
 const road=makeRoad('street',[-30,30].map(x=>({x,y:64,z:27})),{width:7,sidewalk:2,lamps:false})
 const site={project:{...fresh('独立住宅入口'),objects:[home,road]},view:{x:0,y:66,z:10,zoom:11,selected:home.id}}
 const slope={kind:'terrain',id:'hill',name:'坡地',x:home.x,y:64,z:home.z,width:17,depth:13,sourceWidth:17,sourceDepth:13,
  heights:Uint16Array.from({length:17*13},(_,i)=>Math.floor((i%17)/5)*21845),
  min:62,max:65,sea:61,water:false,invert:false,sampling:'nearest',material:'minecraft:stone'}
 const hill={project:{...fresh('坡地住宅'),objects:[slope,{...home,y:62},road]},view:site.view}
 await runQA('porch',{site,hill},async({page,loc,action,control,fill,save,open,content})=>{
  const edit=k=>control('entry.'+k,'#inspector')
  const number=(k,v)=>fill('entry.'+k,v,'#inspector')
  const select=(k,v)=>edit(k).selectOption(v)
  async function audit(){
   await loc('#inspector [data-do="inspectDistrict"]').click()
   const result=loc('#districtPanel .districtResult')
   await result.waitFor()
   assert.equal(await result.getAttribute('data-status'),'pass',await result.textContent())
   await page.keyboard.press('Escape')
   await loc('#districtPanel').waitFor({state:'hidden'})
  }
  await edit('enabled').check()
  await number('height',3)
  await select('kind','piers')
  await number('maxFill',100)
  await select('approach','ramp')
  await edit('canopy').check()
  await edit('rails').check()
  assert.match(await loc('#inspector').textContent(),/地面 Y 64 · 门槛 Y 67 · 门前需留 15 格/)
  await audit()
  const ramp=await save('ramp')
  const d=ramp.objects[0].entranceDesign
  assert.deepEqual([d.base.kind,d.base.maxFill,d.porch.approach,d.porch.canopy,d.porch.rails],['piers',100,'ramp',true,true])
  await open('ramp',ramp)
  assert.equal(await edit('kind').inputValue(),'piers')
  assert.equal(await edit('maxFill').inputValue(),'100')
  assert.ok(await edit('canopy').isChecked())
  await select('approach','switchback')
  assert.match(await loc('#inspector').textContent(),/门前需留 5 格/)
  await audit()
  const turned=await save('switchback')
  assert.deepEqual(turned.objects[0].entranceDesign,{...d,porch:{...d.porch,approach:'switchback'}})
  await action('undo')
  assert.deepEqual(content(await save('undo')),content(ramp))
  await action('redo')
  assert.deepEqual(content(await save('redo')),content(turned))
  await open('switchback',turned)
  for(const kind of ['stepped','retaining','basement']){
   await select('kind',kind)
   assert.equal(await edit('kind').inputValue(),kind)
   await audit()
  }
  const underground=await save('basement')
  assert.equal(underground.objects[0].entranceDesign.base.kind,'basement')
  assert.deepEqual(underground.objects[1],ramp.objects[1])
  await edit('enabled').uncheck()
  const plain=await save('plain')
  assert.equal(plain.objects[0].entranceDesign,undefined)
  assert.equal(plain.objects[0].y,64)
  await open('hill',hill.project)
  assert.ok(!await edit('enabled').isChecked())
  await select('kind','piers')
  assert.ok(await edit('enabled').isChecked())
  assert.equal(await edit('height').inputValue(),'3')
  assert.match(await loc('#inspector').textContent(),/地面 Y 64 · 门槛 Y 67/)
  await audit()
  const measured=await save('measured')
  const house=measured.objects.find(o=>o.id===home.id)
  assert.deepEqual([house.foundationTerrain[0],house.foundationTerrain[16]],[-2,1])
  await action('undo')
  assert.ok(!await edit('enabled').isChecked())
  await action('redo')
  assert.deepEqual(content(await save('measured-redo')),content(measured))
  console.log('独立住宅四种台基、半砖坡道、折返梯、雨棚栏杆、街区巡检、重开和撤销重做通过')
 })
}
main().catch(fail)
