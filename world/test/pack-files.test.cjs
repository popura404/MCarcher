'use strict'
const {test}=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs/promises')
const path=require('node:path')
const {archive,temporary}=require('./fixtures.cjs')
const {readPacks,readPack,installPack,setPackEnabled,removePack}=require('../pack-files.cjs')

const manifest={format:'mcarcher-pack-1',id:'harbor',title:'港湾',documents:['通道.md','fence.md']}
const files={'通道.md':'---\nname: route\n---\n通道','fence.md':'---\nname: fence\n---\n围栏'}
function validate(m,contents){
 if(!m.title||Object.values(contents).some(s=>!s.startsWith('---')))throw Error('无效的设计资料')
}
async function fixture(t){
 const test=await temporary()
 t.after(test.cleanup)
 const root=test.dir,builtin=path.join(root,'packs'),extra=path.join(root,'extra'),user=path.join(root,'local')
 const read=()=>readPacks(path.join(root,'dist'),extra,user,validate)
 await Promise.all([builtin,extra].map(folder=>fs.mkdir(folder)))
 async function folder(where=builtin,m=manifest){
  const dir=path.join(where,m.id)
  await fs.mkdir(dir)
  await fs.writeFile(path.join(dir,'pack.json'),'\ufeff'+JSON.stringify(m))
  for(const [name,text] of Object.entries(files))await fs.writeFile(path.join(dir,name),text)
  return dir
 }
 const zip=path.join(extra,'source.zip')
 const write=entries=>fs.writeFile(zip,Buffer.isBuffer(entries)?entries:archive(entries,'zip comment'))
 return {root,builtin,extra,user,read,folder,zip,write}
}
const entries=(prefix='')=>[[prefix+'pack.json',manifest],...Object.entries(files).map(([name,text])=>[prefix+name,text,0])]

test('pack source folders, manifests and single-wrapper ZIPs yield only declared text',async t=>{
 const {folder,zip,write}=await fixture(t)
 const dir=await folder()
 await fs.writeFile(path.join(dir,'run.cjs'),'throw Error("unsupported")')
 for(const source of [dir,path.join(dir,'pack.json')]){
  assert.deepEqual(await readPack(source,validate),{manifest,files})
 }
 for(const prefix of ['','港湾 2.0/','港湾 2.0\\']){
  const data=entries(prefix)
  if(prefix)data.unshift([prefix,'',0])
  data.push([prefix+'not-used.cjs','throw Error("unsupported")'])
  await write(data)
  assert.deepEqual(await readPack(zip,validate),{manifest,files})
 }
})

test('missing manifest is distinguished from an invalid pack for legacy import',async t=>{
 const {folder,write,extra,zip}=await fixture(t)
 await write([['legacy/SKILL.md',files['通道.md']]])
 await assert.rejects(readPack(zip,validate),{code:'PACK_ABSENT'})
 await assert.rejects(readPack(extra,validate),{code:'PACK_ABSENT'})
 const dir=await folder()
 await fs.writeFile(path.join(dir,'fence.md'),'invalid')
 await assert.rejects(readPack(dir,validate),/无效的设计资料/)
 await fs.writeFile(path.join(dir,'pack.json'),'broken')
 await assert.rejects(readPack(dir,validate),/JSON/)
 await assert.rejects(readPack('relative',validate),/绝对路径/)
})

test('ZIP reader rejects duplicate roots or documents, traversal, links, corrupt data and oversized resources',async t=>{
 const {write,zip}=await fixture(t)
 const altered=mutate=>{
  const data=archive(entries())
  mutate(data,data.readUInt32LE(data.length-6))
  return data
 }
 for(const data of [
  Buffer.alloc(0),Buffer.alloc(22),
  [['pack.json',manifest]],entries('a/b/'),
  [...entries(),...entries('outer/')],
  [...entries(),['FENCE.md','duplicate']],
  [...entries(),['../outside','ignored']],
  [...entries(),['..\\outside','ignored']],
  [...entries(),['C:/src','ignored']],
  [...entries(),['NUL.txt','ignored']],
  [['pack.json',manifest],['通道.md','x'.repeat(128*1024+1)],['fence.md','ok']],
  [['pack.json',manifest,8,true],...Object.entries(files)],
  [['pack.json',manifest],['通道.md',Buffer.from([0xff])],['fence.md','ok']],
  altered((b,p)=>b.writeUInt32LE(0xa0000000,p+38)),
  altered((b,p)=>b.writeUInt16LE(1,p+8)),
  altered(b=>b.writeUInt16LE(1,6)),
  altered(b=>b[30]=0x70+1),
  altered((b,p)=>b.writeUInt32LE(8*1024*1024,p+24))
 ]){
  await write(data)
  await assert.rejects(readPack(zip,validate))
 }
})

test('document names must be sibling Markdown files, never links or aliases to another file',async t=>{
 const {folder,root}=await fixture(t)
 const dir=await folder()
 const file=path.join(dir,'pack.json')
 for(const documents of [['../data.md'],['..\\outside.md'],['a.md','A.md'],['sub/a.md'],['NUL.md'],['a:b.md'],['bad.js'],null]){
  await fs.writeFile(file,JSON.stringify({...manifest,documents}))
  await assert.rejects(readPack(dir,validate),/同级 Markdown/)
 }
 await fs.writeFile(file,JSON.stringify(manifest))
 async function linkCheck(create,source){
  try{await create()}
  catch(e){
   if(!['EPERM','EACCES','ENOTSUP','ENOSYS'].includes(e.code))throw e
   t.diagnostic('This volume or sandbox disallows '+e.syscall+' ('+e.code+')')
   return
  }
  await assert.rejects(readPack(source,validate))
 }
 await linkCheck(()=>fs.link(path.join(dir,'通道.md'),path.join(root,'linked.md')),dir)
 const link=path.join(root,'junction')
 await linkCheck(()=>fs.symlink(dir,link,process.platform==='win32'?'junction':'dir'),link)
})

test('a local install, disabling, reloading, enabling and uninstalling preserve original files and unrelated settings',async t=>{
 const {user,root,read,folder,builtin}=await fixture(t)
 const source=await folder(root)
 await folder(builtin,{...manifest,id:'architecture'})
 const original=await readPack(source,validate)
 await setPackEnabled(user,'architecture',false)
 await setPackEnabled(user,'legacy-civic',false)
 await installPack(user,original,validate)
 const unrelated=path.join(user,'notes.txt')
 await fs.writeFile(unrelated,'keep me')
 original.files['通道.md']='changed after install'
 assert.deepEqual(read().packs.map(({origin,enabled})=>[origin,enabled]),[['builtin',false],['local',true]])
 assert.deepEqual(read().packs[1].files,files)
 const saved=read()
 await assert.rejects(installPack(user,{manifest:{...manifest,title:'replacement'},files},validate),/已安装/)
 await assert.rejects(removePack(user,'architecture'),/只能卸载/)
 await assert.rejects(setPackEnabled(user,'../outside',false))
 assert.deepEqual(read(),saved)
 await setPackEnabled(user,'harbor',false)
 assert.equal(read().packs[1].enabled,false)
 await setPackEnabled(user,'harbor',true)
 assert.equal(read().packs[1].enabled,true)
 await setPackEnabled(user,'harbor',false)
 await removePack(user,'harbor')
 assert.deepEqual(read().disabled,['architecture','legacy-civic'])
 assert.equal(read().packs.length,1)
 assert.deepEqual(await readPack(source,validate),{manifest,files})
 assert.equal(await fs.readFile(unrelated,'utf8'),'keep me')
})

test('discovery is deterministic and does not grant external or installed packages built-in status',async t=>{
 const {builtin,extra,user,read,folder,write}=await fixture(t)
 await folder(builtin)
 await folder(extra,{...manifest,title:'spoofed'})
 await folder(extra,{...manifest,id:'city',title:'City'})
 await folder(extra,{...manifest,id:'invalid',title:''})
 await write([['pack.json',{...manifest,id:'signal',documents:[]}]])
 await installPack(user,{manifest:{...manifest,id:'city'},files},validate)
 await installPack(user,{manifest:{...manifest,id:'civic'},files},validate)
 const {packs,warnings}=read()
 assert.deepEqual(packs.map(p=>[p.manifest.id,p.origin]),[
  ['harbor','builtin'],['city','external'],['signal','external'],['civic','local']
 ])
 assert.equal(packs[0].manifest.title,'港湾')
 assert.equal(warnings.length,3)
 assert.ok(warnings.some(w=>w.includes('无效的设计资料')))
 assert.equal(readPacks(path.dirname(builtin)+'/world',path.join(extra,'city'),undefined,validate).packs[1].origin,'external')
})

test('bad or locked local settings never get replaced, conflicting installations remain isolated',async t=>{
 const {user,folder,read}=await fixture(t)
 await folder()
 await fs.mkdir(user)
 const file=path.join(user,'mcarcher-packs.json')
 const install=()=>installPack(user,{manifest,files},validate)
 for(const original of ['broken',JSON.stringify({format:'mcarcher-packs-1',installed:[],disabled:[],unknown:1})]){
  await fs.writeFile(file,original)
  await assert.rejects(install())
  await assert.rejects(setPackEnabled(user,'harbor',false))
  await assert.rejects(removePack(user,'harbor'))
  assert.equal(await fs.readFile(file,'utf8'),original)
  assert.equal(read().warnings.length,1)
  assert.equal(read().packs.length,1)
 }
 await fs.writeFile(file+'.lock','other process')
 await assert.rejects(install(),{code:'EEXIST'})
 assert.equal(await fs.readFile(file+'.lock','utf8'),'other process')
})

test('an untrusted snapshot cannot bypass manifest or document validation when installing',async t=>{
 const {user,read}=await fixture(t)
 for(const data of [
  {manifest:{...manifest,id:'../invalid'},files},
  {manifest,files:{}},
  {manifest,files:{...files,more:'hidden'}},
  {manifest,files:{...files,'通道.md':'no heading'}},
  {manifest,files:{...files,'通道.md':'---'+'x'.repeat(128*1024)}}
 ])await assert.rejects(installPack(user,data,validate))
 assert.deepEqual(read(),{packs:[],warnings:[],disabled:[]})
})
