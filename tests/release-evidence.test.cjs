'use strict'
const test=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const {requiredCommands,checkCommands,checkCity,testCounts,strataReadback,packetChunks}=require('../tools/release-evidence.cjs')

const proofs=['city','scale','strata','strata-source','bundle'].map(k=>
 require('../docs/verification/v0.9-'+k+'-forge.json'))
const bundle=proofs.at(-1)

test('发布包只包含随附清单及其文档，排除个人笔记、外部包和本机版本设置',async t=>{
 const path=require('node:path')
 const {releasePackFiles}=require('../tools/portable.cjs')
 const dir=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'pack-release-'))
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
 const expected=[]
 for(const {id,documents} of require('../packs/builtins.cjs')){
  fs.mkdirSync(path.join(dir,id))
  for(const file of ['pack.json',...documents]){
   fs.copyFileSync(path.join(__dirname,'../packs',id,file),path.join(dir,id,file))
   expected.push(id+'/'+file)
  }
  fs.writeFileSync(path.join(dir,id,'notes.md'),'private')
 }
 fs.mkdirSync(path.join(dir,'private'))
 for(const file of ['private/pack.json','profile.json','private.zip'])fs.writeFileSync(path.join(dir,file),'{}')
 assert.equal(expected.length,22)
 assert.deepEqual(await releasePackFiles(dir),expected)
 fs.unlinkSync(path.join(dir,expected[1]))
 await assert.rejects(releasePackFiles(dir))
})

test('扩展包场景归档须核实实际完成记录',()=>{
 const {checkPackScene}=require('../tools/release-evidence.cjs')
 for(const scene of ['packs','skills'])assert.throws(()=>checkPackScene(scene,'Viewport 1920x1080'))
 const removal='Pack ZIP drop, folder, opt-in, search, preview and removal OK'
 assert.throws(()=>checkPackScene('packs',removal))
 checkPackScene('packs',removal+'\nAll 5 built-in switches, persisted all-off state and 17 restored documents OK')
 checkPackScene('skills','Pack library, templates, review, AI references and removal OK')
})

test('发布核验保留 v0.6 至 v0.8 的历史命令，v0.9 明确增加联合规划桌面和 Forge 验证',()=>{
 for(const [version,total] of [['0.6.0',20],['0.7.0',25],['0.8.0',26]]){
  const prior=require('../docs/verification/v'+version+'.json')
  const commands=[...prior.core,...prior.desktop,...prior.scenes,...prior.forge]
  assert.equal(requiredCommands(version).length,total)
  checkCommands(version,commands)
  if(version==='0.8.0')assert.throws(()=>checkCommands('0.9.0',commands),/Missing qa-city-planning/)
 }
 const prior=require('../docs/verification/v0.9.0.json')
 const historical=[...prior.core,...prior.desktop,...prior.scenes,...prior.forge]
  .filter(c=>!['qa-packs','qa-skills'].includes(c.name))
 checkCommands('0.9.0',historical,{legacy:true})
 assert.throws(()=>checkCommands('0.9.0',historical),/Missing qa-packs/)
 const scenesNow=['packs','skills'].map(name=>({name:'qa-'+name,command:'node tools/qa.cjs --'+name,exit:0,milliseconds:1}))
 checkCommands('0.9.0',[...historical,...scenesNow])
 assert.throws(()=>checkCommands('0.9.0',[...historical,scenesNow[0]]),/Missing qa-skills/)
 const script=fs.readFileSync(require.resolve('../tools/verify-release.ps1'),'utf8')
 const scenes=script.match(/\$Scenes = @\(([^)]*)\)/)[1].split(',').map(s=>'qa-'+s.trim().replaceAll("'",''))
 const rivers={name:'qa-rivers',command:'node tools/qa.cjs --rivers',exit:0,milliseconds:1}
 assert.throws(()=>checkCommands('0.10.0',[...historical,...scenesNow]),/Missing qa-rivers/)
 checkCommands('0.10.0',[...historical,...scenesNow,rivers])
 assert.deepEqual(scenes,requiredCommands(require('../package.json').version).filter(s=>s.startsWith('qa-')))
 assert.equal(requiredCommands('0.10.0').length,31)
 assert.equal(requiredCommands('0.9.0').length,30)
 assert.equal(requiredCommands('0.9.0',{legacy:true}).length,28)
 assert.match(script,/\$env:MAP_STUDIO_WORLD_LIMIT_TEST = '1'\s+Invoke-ReleaseCheck test /)
 assert.match(script,/Invoke-ReleaseCheck forge-city \.\\gradlew\.bat \(\$flags \+ 'verifyCity'\)/)
})

test('本地可缺少可选资源，正式归档要求零跳过，主测试中必须真的通过 8,192 区块专项',()=>{
 const title='500,000 edits across exactly 8,192 chunks, verified block-by-block'
 const summary=(skips=0)=>['tests '+(2+skips),'pass 2','fail 0','cancelled 0','skipped '+skips,'todo 0']
  .map(row=>'ℹ '+row+'\r\n').join('')
 const options={strict:true}
 const ok='✔ '+title+' (4876.2ms)\r\n'
 assert.equal(testCounts(ok+summary(1),'test').skipped,1)
 for(const name of ['test','smoke','desktop-test'])
  assert.throws(()=>testCounts(ok+summary(1),name,options),/skipped/)
 for(const head of ['',ok+ok,'ℹ '+title+'\n','not ok 2 - '+title+'\n','ok 1 - '+title+' # SKIP\n'])
  assert.throws(()=>testCounts(head+summary(),'test',options),/8,192/)
 assert.equal(testCounts(ok+summary(),'test',options).pass,2)
 assert.equal(testCounts('ok 1 - '+title+'\n'+summary().replaceAll('ℹ','#'),'test',options).pass,2)
 assert.equal(testCounts(summary(),'desktop-test',options).skipped,0)
 assert.throws(()=>testCounts(ok+summary()+summary(1),'test',options))
})

test('C7 地层独立读回与游戏内逐轴数量一致，拒绝缺失、重复、换轴及采样点漂移',()=>{
 const line='ℹ 纹层岩 Y、Z、X 三个轴向各 314897、317082、319234 格，后续挖填覆盖 31827 格\r\n'
 assert.deepEqual(strataReadback(line),{y:314897,z:317082,x:319234,replaced:31827})
 for(const log of ['',line+line,line.replace('314897、317082','317082、314897'),line.replace('31827','31828')])
  assert.throws(()=>strataReadback(log))
 for(const change of [
  p=>{p[1].phases[0].game.modded['mcarcher_strata:banded_stone[axis=x]']=1},
  p=>{
   const states=p[1].phases[0].game.modded
   states['mcarcher_strata:banded_stone[axis=y]']++
   states['mcarcher_strata:banded_stone[axis=z]']--
  },
  p=>{p[2].registry.version='0.0.0'},
  p=>{p[3].fixture.spawn.x++},
  p=>{p[4].fixture.city.geology.order.reverse()},
  p=>{p[4].fixture.city.geology.modded--}
 ]){
  const copy=structuredClone(proofs)
  change(copy)
  assert.throws(()=>checkCity(copy))
 }
})

test('按方块与群系各自坐标复算每包区块数，同一区块不得跨包',()=>{
 const seen=new Set()
 const first={changes:[[-16,64,15],[-1,63,0]],biomeChanges:[[-4,16,3],[-5,16,3]]}
 const part={count:4,biomeCount:2,chunks:2}
 packetChunks(first,part,seen)
 assert.deepEqual(seen,new Set(['-1,0','-2,0']))
 const next={changes:[[-17,30,1]]}
 assert.throws(()=>packetChunks(next,{count:1,biomeCount:0,chunks:1},seen),/Split chunk/)
 for(const bad of [{chunks:1},{biomeCount:1},{count:3}])
  assert.throws(()=>packetChunks(first,{...part,...bad},new Set()))
})

test('Forge 从工程在独立目录重建南汀机厂，原始采样世界按原路径读取',async t=>{
 const path=require('node:path')
 const {createHash}=require('node:crypto')
 const {prepareExampleArchive,extractExample}=await import('../forge/test/export-audit.mjs')
 const tmp=await require('../world/test/fixtures.cjs').temporary()
 t.after(()=>tmp.cleanup())
 await assert.rejects(prepareExampleArchive('../v0.9-city.zip',tmp.dir))
 for(const name of ['v0.7-source.zip','v0.9-strata-source.zip'])
  assert.equal(await prepareExampleArchive(name,tmp.dir),path.join(__dirname,'../docs/examples',name))
 const proof=proofs.find(p=>p.example==='v0.9-city.zip')
 const file=await prepareExampleArchive(proof.example,tmp.dir)
 assert.equal(file,path.join(tmp.dir,proof.example))
 assert.equal(createHash('sha256').update(fs.readFileSync(file)).digest('hex'),proof.archiveSHA256)
 const folder=path.join(tmp.dir,'original')
 await extractExample(file,folder)
 const hash=createHash('sha256')
 for(const name of ['level.dat',...fs.readdirSync(path.join(folder,'region')).sort().map(f=>'region/'+f)])
  hash.update(name).update(fs.readFileSync(path.join(folder,name)))
 assert.equal(hash.digest('hex'),proof.sourceSHA256)
})

test('发布核验要求五份实测、三次关联世界读回、工程和重建世界的摘要，不能重复使用其他报告',()=>{
 const result=checkCity(proofs)
 assert.equal(Object.keys(result).length,5)
 assert.equal(Object.values(result).reduce((n,r)=>n+r.phases.length,0),7)
 assert.equal(result.scale.blocks,140378112)
 assert.throws(()=>checkCity(proofs.slice(1)))
 assert.throws(()=>checkCity([...proofs.slice(1),bundle]))
 for(const [i,proof] of proofs.entries()){
  if(proof.example==='strata catalog')continue
  const copy=structuredClone(proofs)
  copy[i].archiveSHA256='0'.repeat(64)
  assert.throws(()=>checkCity(copy))
 }
 const stale=structuredClone(proofs)
 stale.at(-1).fixture.city.hashes['v0.9-city.mcs']='0'.repeat(64)
 assert.throws(()=>checkCity(stale))
})

test('发布核验拒绝只读阶段写入、缺少确认、漏验重载、错误回退次序或残留群系',()=>{
 const mutations=[
  p=>{p.phases[0].postSave.changedBlocks=1},
  p=>{p.phases[1].game.commands[1]=p.phases[1].game.commands[1].replace(' confirm','')},
  p=>{p.phases[2].game.cityReadback.mismatches=1},
  p=>{p.phases[2].game.commands.reverse()},
  p=>{p.phases[2].postSave.changedBiomes=1},
  p=>{p.phases[2].history.unavailable=1},
  p=>{p.phases[0].history.chunks=1},
  p=>{p.fixture.bundle['mcarcher-001'].chunks=1},
  p=>{p.phases[1].checkpoint['mcarcher-002'][0]=999999},
  p=>{p.phases[2].checkpoint['mcarcher-001'].splice(1,1)},
  p=>{p.phases[2].checkpoint['mcarcher-002'][1]++},
  p=>{p.phases[1].checkpoint['mcarcher-001'].pop()}
 ]
 for(const change of mutations){
  const copy=structuredClone(bundle)
  change(copy)
  assert.throws(()=>checkCity([...proofs.slice(0,-1),copy]))
 }
})
