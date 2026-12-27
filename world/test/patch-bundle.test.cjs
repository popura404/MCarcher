'use strict'
const test=require('node:test')
const assert=require('node:assert/strict')
const path=require('node:path')
const fs=require('node:fs/promises')
const {temporary}=require('./fixtures.cjs')
const {publishBundle}=require('../patch-bundle.cjs')
const packet={parts:[{name:'mcarcher-001.json',text:'{"example":1}'},{name:'mcarcher-002.json',text:'{"example":2}'}],
 instructions:'施工顺序 1 2\n回退顺序 2 1\n'}
test('exclusive bundle publication never touches an existing folder, save or attempted escape',async t=>{
 const tmp=await temporary()
 t.after(()=>tmp.cleanup())
 const dst=path.join(tmp.dir,'reviewed')
 await assert.rejects(publishBundle(dst,{...packet,parts:[{name:'../escape.json',text:'{}'}]}),/编号/)
 assert.deepEqual(await fs.readdir(tmp.dir),[])
 assert.equal(await publishBundle(dst,packet),dst)
 await assert.rejects(publishBundle(dst,packet),/已存在/)
 assert.equal(await fs.readFile(path.join(dst,'mcarcher-002.json'),'utf8'),packet.parts[1].text)
 assert.match(await fs.readFile(path.join(dst,'施工与回退顺序.txt'),'utf8'),/回退顺序 2 1/)
 await fs.writeFile(path.join(tmp.dir,'session.lock'),'locked')
 await assert.rejects(publishBundle(path.join(dst,'nested'),packet),/存档内/)
 assert.deepEqual((await fs.readdir(dst)).sort(),['mcarcher-001.json','mcarcher-002.json','施工与回退顺序.txt'])
})

test('cancellation after writing a staged packet leaves no public bundle or partial files',async t=>{
 const tmp=await temporary()
 t.after(()=>tmp.cleanup())
 const abort=new AbortController(),signal=abort.signal
 let staged=0
 const check=signal.throwIfAborted.bind(signal)
 signal.throwIfAborted=()=>{
  const sync=require('node:fs')
  const dir=sync.readdirSync(tmp.dir).find(n=>n.startsWith('.mcarcher-'))
  if(dir&&sync.existsSync(path.join(tmp.dir,dir,'mcarcher-001.json'))){
   staged++;abort.abort()
  }
  check()
 }
 await assert.rejects(publishBundle(path.join(tmp.dir,'batch'),packet,signal),{name:'AbortError'})
 assert(staged>0)
 assert.deepEqual(await fs.readdir(tmp.dir),[])
})
