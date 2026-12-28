import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {bundle} from './bundle.mjs'

const {createSkills,exercise}=bundle("export {createSkills} from './mcp/skills'; export {exercise} from './src/skills'")
const local=(name,body)=>'---\nname: '+name+'\ndescription: local data\nmetadata:\n  mapstudio-category: street\n  mapstudio-mods: vanilla\n---\n# Local\n## Source\n'+body
function fixture(t){
 const temp=fs.mkdtempSync(path.join(os.tmpdir(),'mcarcher-skills-'))
 t.after(()=>fs.rmSync(temp,{recursive:true,force:true}))
 const root=path.join(temp,'工作区')
 const file=name=>path.join(root,'skills',name,'SKILL.md')
 function put(name,content){
  fs.mkdirSync(path.dirname(file(name)),{recursive:true})
  fs.writeFileSync(file(name),content)
 }
 return {root,temp,file,put}
}

test('default discovery exposes compact metadata, only requested sections and templates',t=>{
 const {root,put}=fixture(t)
 put('mine',local('mine','PRIVATE'))
 put('building-design',local('building-design','SHADOW'))
 const shelf=createSkills(root),index=shelf.list()
 assert.equal(index.total,13)
 assert.equal(index.skills.filter(s=>s.template).length,11)
 assert.ok(index.skills.every(s=>s.builtIn&&!('exercise' in s)&&!('description' in s)))
 assert.doesNotMatch(JSON.stringify(index),/PRIVATE|SHADOW|anchor|operations/)
 assert.throws(()=>shelf.get('mine'),/未启用/)
 assert.doesNotMatch(shelf.read({name:'building-design'}).markdown,/SHADOW/)
 for(const row of index.skills){
  const name=row.name,overview=shelf.read({name,part:'outline'})
  assert.equal(overview.part,'outline')
  assert.ok(overview.sections.length>=3)
  assert.ok(!('markdown' in overview))
  const guide=shelf.read({name})
  assert.doesNotMatch(guide.markdown,/教程|练习|编辑器|点击|上手|mapstudio\s*\n\{/)
  assert.ok(guide.markdown.length<1200)
  assert.ok(shelf.read({name,section:1}).markdown.startsWith('## '))
  if(row.template){
   const data=shelf.read({name,part:'template'})
   assert.equal(data.part,'template')
   assert.equal(data.template,true)
   const ops=JSON.parse(data.markdown).operations
   assert.deepEqual(ops,JSON.parse(exercise(shelf.get(name),{x:0,y:0,z:0})).operations)
  }else assert.throws(()=>shelf.read({name,part:'template'}),/没有模板/)
 }
 assert.equal(createSkills(root,[]).list().total,0)
})

// Larger plans can span MCP pages. Verify every boundary and the reassembled
// operations against what is actually placed at the template origin.
function checkTemplate(shelf,name,variant){
 const doc=shelf.get(name),source=variant?doc.variants[variant]:doc.example
 let markdown='',pages=0
 do{
  const page=shelf.read({name,part:'template',variant,offset:markdown.length})
  assert.equal(page.markdown,source.slice(markdown.length,markdown.length+12000))
  pages++
  markdown+=page.markdown
  assert.equal(page.nextOffset,markdown.length<source.length?markdown.length:undefined)
 }while(markdown.length<source.length)
 assert.deepEqual(JSON.parse(markdown).operations,JSON.parse(exercise(doc,{x:0,y:0,z:0},variant)).operations)
 return pages
}

test('irregular buildings are searchable by form and share a guide independently of the templates',t=>{
 const {root}=fixture(t),name='irregular-building'
 const defaults=createSkills(root)
 assert.throws(()=>defaults.read({name}),/未启用/)
 assert.match(defaults.read({name:'building-design'}).markdown,/irregular-building/)
 const shelf=createSkills(root,[name])
 for(const query of ['异形建筑','斜墙','椭圆 穹顶','波浪','退台','扭转']){
  const [entry]=shelf.list({query,mod:'vanilla',category:'building'}).skills
  assert.equal(entry?.packId,'architecture',query)
  assert.ok(entry.builtIn&&entry.template)
  assert.deepEqual(entry.variants,['wedge','wave','terrace','twist'])
 }
 const page=shelf.read({name})
 assert.equal(page.nextOffset,undefined)
 assert.doesNotMatch(page.markdown,/"operations"/)
 for(const variant of [undefined,...page.variants]){
  if(variant)assert.ok(page.markdown.includes(variant))
  assert.equal(checkTemplate(shelf,name,variant),1)
 }
})

test('exterior and millennium guides are packaged but require explicit opt-in',t=>{
 const {root}=fixture(t)
 const defaults=createSkills(root)
 for(const [name,category] of [['facade-depth','facade'],['china-millennium','building']]){
  assert.throws(()=>defaults.read({name}),/未启用/)
  const shelf=createSkills(root,[name])
  const [row]=shelf.list({mod:'vanilla',category}).skills
  assert.equal(row.name,name)
  assert.ok(row.builtIn&&row.template)
  const guide=shelf.read({name}).markdown
  assert.ok(guide.length<1200)
  assert.doesNotMatch(guide,/"operations"/)
  assert.ok(shelf.read({name,part:'outline'}).sections.length>=4)
  const variants=name==='china-millennium'?[
   'landmark','hall','arena','grand','school','campus','mixed','estate',
   'workshop','shed','bungalow','plaza','l-wing','h-wing','courtyard','u-wing','shop-house'
  ]:[]
  assert.deepEqual(row.variants??[],variants)
  assert.ok(Buffer.byteLength(shelf.get(name).text.replaceAll('\n','\r\n'))<=128*1024)
  for(const id of variants)assert.ok(guide.includes(id),id)
  for(const variant of [undefined,...variants])checkTemplate(shelf,name,variant)
 }
})

test('explicit names are lazy, author-classified and stable for one session',t=>{
 const {root,put}=fixture(t)
 const shelf=createSkills(root,['mine','mine','yuushya-roads'])
 put('mine',local('mine','yuushya:asphalt\n[never run](file:///private)'))
 assert.deepEqual(shelf.list({mod:'yuushya'}).skills.map(s=>s.name),['yuushya-roads'])
 const [one]=shelf.list({mod:'vanilla',category:'street',verbose:true}).skills
 assert.equal(one.description,'local data')
 assert.equal(one.builtIn,false)
 assert.equal(one.template,false)
 assert.throws(()=>shelf.get('bus-stop'),/未启用/)
 assert.throws(()=>shelf.read({name:'mine',part:'exercise'}),/内容类型/)
 assert.match(shelf.read({name:'mine'}).markdown,/never run/)
 put('mine',local('mine','changed'))
 assert.doesNotMatch(shelf.read({name:'mine'}).markdown,/changed/)
 assert.match(createSkills(root,['mine']).read({name:'mine'}).markdown,/changed/)
})

test('skill lookup rejects invalid names, unknown encodings, external files and directory junctions',t=>{
 const {root,temp,file,put}=fixture(t)
 for(const n of ['../mine','x/y','C:/mine','con','data:stream','.',null,5])
  assert.throws(()=>createSkills(root,[n]),/名称/)
 assert.throws(()=>createSkills(root,Array.from({length:65},(_,i)=>'n'+i)),/64/)
 put('huge',Buffer.alloc(131073))
 put('broken',Buffer.from([255,255]))
 put('mismatch',local('wrong','secret'))
 const outside=path.join(temp,'outside')
 fs.mkdirSync(outside)
 fs.writeFileSync(path.join(outside,'SKILL.md'),local('link','secret'))
 const invalid=['huge','broken','mismatch','missing']
 function addLink(name,create){
  try{create();invalid.push(name)}
  catch(e){
   if(!['EPERM','EACCES','ENOTSUP','ENOSYS'].includes(e.code))throw e
   t.diagnostic(name+' unavailable on this volume ('+e.code+')')
  }
 }
 addLink('link',()=>fs.symlinkSync(outside,path.dirname(file('link')),process.platform==='win32'?'junction':'dir'))
 fs.mkdirSync(path.dirname(file('hardlink')))
 fs.writeFileSync(path.join(outside,'copy'),local('hardlink','secret'))
 addLink('hardlink',()=>fs.linkSync(path.join(outside,'copy'),file('hardlink')))
 const shelf=createSkills(root,[...invalid,'corner-shop'])
 for(const n of invalid)assert.throws(()=>shelf.get(n),e=>!e.message.includes(temp))
 const index=shelf.list()
 assert.deepEqual(index.unavailable,invalid)
 assert.equal(index.total,1)
 assert.doesNotMatch(JSON.stringify(index),/secret/)
})
