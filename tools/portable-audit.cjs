'use strict'
// Read-only verification of the packaged files and the Node MCP entry point.
const fs=require('node:fs/promises'),path=require('node:path'),assert=require('node:assert/strict')
const {spawn}=require('node:child_process'),{createInterface}=require('node:readline'),{once}=require('node:events')
const {folder}=require('./portable.cjs')
const root=path.join(__dirname,'..'),version=require('../package.json').version
const app=path.join(folder,'resources','app'),samples=path.join(folder,'示例')
async function check(){
 const data=JSON.parse(await fs.readFile(path.join(app,'package.json'),'utf8'))
 assert.equal(data.version,version)
 const page=await fs.readFile(path.join(app,'dist/index.html'),'utf8')
 for(const [,name] of page.matchAll(/(?:href|src)="([a-z0-9_./-]+\.(?:js|css))"/g))
  assert((await fs.stat(path.join(app,'dist',name))).size>0)
 const examples=(await fs.readdir(samples)).sort()
 const expected=(await fs.readdir(path.join(root,'docs/examples'))).filter(s=>/^v0\.[4-9]-[a-z0-9-]+\.(mcs|zip|json|png)$/.test(s)).sort()
 assert.deepEqual(examples,expected)
 for(const f of examples){
  const actual=await fs.readFile(path.join(samples,f))
  assert(actual.equals(await fs.readFile(path.join(root,'docs/examples',f))),f)
 }
 const entry=path.join(app,'mcp/stdio.cjs')
 const child=spawn(process.execPath,[entry,'--workspace',samples,'--project','v0.7-mixed.mcs'],{cwd:folder,windowsHide:true})
 const closed=once(child,'exit')
 const lines=createInterface({input:child.stdout})[Symbol.asyncIterator]()
 const send=(method,params,id)=>child.stdin.write(JSON.stringify({jsonrpc:'2.0',id,method,params})+'\n')
 let stderr=''
 child.stderr.on('data',s=>stderr+=s)
 let i=0
 async function request(method,params={}){
  send(method,params,++i)
  const {value}=await lines.next()
  assert(value,stderr)
  const {id,result,error}=JSON.parse(value)
  assert.equal(id,i)
  assert(!error,JSON.stringify(error))
  if(result?.isError)throw Error(result.content[0].text)
  return result
 }
 const timeout=setTimeout(()=>child.kill(),45000)
 try{
  const {serverInfo}=await request('initialize',{protocolVersion:'2025-11-25',capabilities:{},clientInfo:{name:'portable-audit',version:'1'}})
  assert.equal(serverInfo.version,version)
  send('notifications/initialized',{})
  const {tools}=await request('tools/list')
  assert.equal(tools.length,require('../mcp/tools.cjs').tools.length)
  const call=async(name,args={})=>(await request('tools/call',{name,arguments:args})).structuredContent
  const result=await call('studio_status')
  assert.equal(result.objects,11)
  const {column}=await call('inspect_terrain',{revision:result.revision,area:{minX:-1,maxX:1,minY:52,maxY:111,minZ:-1,maxZ:1},inspect:{kind:'column',at:{x:0,z:0}}})
  assert(column.runs.length>1)
  console.log(JSON.stringify({version,examples:examples.length,tools:tools.length,loaded:result.project,objects:result.objects,columnRuns:column.runs.length}))
 }finally{
  child.stdin.end()
  const [code]=await closed
  clearTimeout(timeout)
  assert.equal(code,0,stderr)
 }
}
check().catch(e=>{console.error(e);process.exitCode=1})
