'use strict'
const assert=require('node:assert/strict')

// Synthetic, deterministic input shared by the example pack and desktop QA.
// The project already contains a courtyard. The street is still editable.
async function streetscapeScene(){
 const {estateSite,context,stableExample}=await import('../tests/fixtures/estate.mjs')
 const {bundle}=await import('../tests/bundle.mjs')
 const {planDistrict,districtProject,makeRoad}=bundle(`
  export {planDistrict} from './src/urban/plan'
  export {districtProject} from './src/urban/stage'
  export {makeRoad} from './engine/index.ts'
 `)
 const initial=estateSite(),roadId=initial.road.id
 const area={minX:-88,maxX:88,minY:-64,maxY:319,minZ:-50,maxZ:85}
 initial.project.objects=[makeRoad(roadId,[-72,72].map(x=>({x,y:64,z:51})),{
  width:7,sidewalk:5,sidewalkProfile:'market',lamps:false,name:'青荫路'
 })]
 const estate={...initial.spec.estate,era:'garden'}
 const candidate=await planDistrict(context(initial.project),{...initial.spec,area,estate})
 assert.ok(candidate.ready,JSON.stringify(candidate.issues))
 const project=stableExample(districtProject(initial.project,candidate))
 project.name='青荫路 · 候车与步行'
 const street={roadId,streetscape:'auto',density:90,minimumTrees:6,seed:1997,clearWidth:3,spacing:9,setback:5,
  palette:'mixed',yard:true,furniture:true,crownRadius:3,heightRange:[8,12],avoidWindows:true,
  allowCanopyOverWalk:true,coveragePercent:18}
 const view={x:-4,y:69,z:48,zoom:18,angle:.51,pitch:.54}
 return {project,area,street,view}
}
module.exports={streetscapeScene}

if(require.main===module){
 const {runQA,fail}=require('./planning-ui-qa.cjs')
 streetscapeScene().then(site=>runQA('streetscape',{site},async ui=>{
  const {area,street}=site
  const {action,control,loc,fill,calculate,publish,save,open,shot,settle,content}=ui
  const field=k=>control('street.'+k)
  async function start(){
   await action('planDistrict')
   for(const [k,value] of Object.entries(area))await fill(k,value)
   await field('enabled').check()
   assert.equal(await field('roadId').inputValue(),street.roadId)
   await loc('#streetPlants details > summary').click()
  }
  async function view(name){
   if(!process.argv.includes('--shots'))return
   await action('3d')
   await loc('#layer').click({position:{x:82,y:96}})
   await action('panels')
   await settle()
   await shot(name)
   await action('panels')
  }
  await start()
  await field('streetscape').selectOption('auto')
  const values={density:90,minimumTrees:6,clearWidth:3,crownRadius:3,minTree:8,maxTree:12,coveragePercent:18}
  for(const [k,value] of Object.entries(values))await fill('street.'+k,value)
  for(const k of ['avoidWindows','allowCanopyOverWalk'])await field(k).selectOption('yes')
  await calculate()
  assert.match(await loc('#planDescription').textContent(),/左侧净宽 5 格.*右侧净宽 5 格.*要求 3 格/)
  assert.match(await loc('#planCounts').textContent(),/乔木 [1-9]\d* 棵.*设施 [1-9]/)
  await loc('#planLayerToggle').click()
  for(const [key,attribute] of [['facilities','facility'],['canopies','canopy']]){
   const input=loc('#planLayers [data-plan-layer="'+key+'"]')
   const mark=loc('#planningMap [data-'+attribute+']')
   assert.ok(await mark.isVisible())
   await input.uncheck()
   assert.equal(await mark.count(),0)
   await input.check()
   assert.ok(await mark.isVisible())
  }
  await shot('streetscape-width')
  await publish()
  const first=await save('shelters')
  const {spec,links}=first.streets[0]
  assert.deepEqual(spec,street)
  assert.ok(links.filter(l=>l.key.startsWith('shelter-')).length>=4)
  const original=first.objects.slice(0,site.project.objects.length)
  assert.deepEqual(original.map(o=>o.kind==='prefab'?{...o,template:first.assets[o.template]}:o),site.project.objects)
  await view('streetscape-shelter')
  await open('shelters',first)
  await start()
  for(const [k,value] of Object.entries(values))assert.equal(await field(k).inputValue(),String(value))
  for(const k of ['avoidWindows','allowCanopyOverWalk'])assert.equal(await field(k).inputValue(),'yes')
  await calculate()
  assert.match(await loc('#planReportBody').textContent(),/新增 0.*修改 0.*移除 0/)
  await field('streetscape').selectOption('arcade')
  await calculate()
  await publish()
  const changed=await save('arcades')
  assert.ok(changed.streets[0].links.filter(l=>l.key.startsWith('arcade-')).length>=8)
  assert.deepEqual(changed.estates,first.estates)
  await view('streetscape-arcade')
  await action('undo')
  assert.deepEqual(content(await save('before')),content(first))
  await action('redo')
  assert.deepEqual(content(await save('after')),content(changed))
  console.log('街景设施、五格净宽、树形参数、重开、切换柱廊与整组撤销重做通过')
 })).catch(fail)
}
