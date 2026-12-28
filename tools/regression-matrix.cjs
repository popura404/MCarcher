'use strict'
// Compare individual Node test names across the four release runs. Consume
// only release logs matching the archived command, exit status and duration.
const assert=require('node:assert/strict')
const fs=require('node:fs'),path=require('node:path')
const {testCounts}=require('./release-evidence.cjs')
const read=f=>fs.readFileSync(f,'utf8').replace(/^\uFEFF/,'')
const versions=['0.6.0','0.7.0','0.8.0','0.9.0']

function run(dir,version,name){
 const summary=JSON.parse(read(path.join(__dirname,'../docs/verification/v'+version+'.json')))
 const commands=JSON.parse(read(path.join(dir,'results.json')))
 const actual=commands.find(c=>c.name===name)
 assert.equal(actual?.exit,0,name)
 assert.deepEqual(actual,[...summary.core,...summary.desktop].find(c=>c.name===name),version+' '+name)
 const log=read(path.join(dir,name+'.log'))
 const counts=testCounts(log,name)
 if(summary.tests)assert.deepEqual(counts,summary.tests[name])
 const tests=new Map()
 for(const [,mark,title,elapsed] of log.matchAll(/^([✔﹣]) (.+) \(([\d.]+)ms\)(?: #.*)?\r?$/gm)){
  assert(!tests.has(title),'Duplicate test '+title)
  assert(Number.isFinite(Number(elapsed)))
  assert(!/(?:[a-z]:[\\/]|file:\/\/|\/Users\/|\/home\/)/i.test(title),'Review local path in '+name)
  tests.set(title,mark==='✔'?Number(elapsed):'skipped')
 }
 assert.equal(tests.size,counts.tests,version+' '+name)
 assert.equal([...tests.values()].filter(v=>v==='skipped').length,counts.skipped)
 if(version!=='0.6.0')assert.equal(counts.skipped,0)
 return {counts,tests}
}

function compare(dirs){
 assert.equal(dirs.length,5,'输入 v0.6 core、v0.6 desktop、v0.7 all、v0.8 all、v0.9 all 五个日志目录')
 const [core,desk,...all]=dirs
 const counts=[],suites={}
 for(const name of ['test','desktop-test','smoke']){
  const series=[name==='desktop-test'?desk:core,...all].map((folder,i)=>run(folder,versions[i],name))
  for(const [i,{tests,counts:stat}] of series.entries()){
   counts[i]??={version:versions[i]}
   const previous=series[i-1]?.tests??new Map()
   for(const key of previous.keys())assert(tests.has(key),versions[i]+' missing '+key)
   counts[i][name]={...stat,retained:previous.size,added:tests.size-previous.size}
  }
  suites[name]=[...series.at(-1).tests.keys()].sort().map(title=>
   [title,...series.map(({tests})=>tests.get(title)??null)])
 }
 const main=new Map(suites.test.map(([title,...runs])=>[title,runs]))
 for(const [title,...runs] of suites.smoke){
  assert(main.has(title))
  runs.forEach((ms,i)=>{if(ms!==null)assert.equal(typeof main.get(title)[i],'number')})
 }
 return {versions,columns:['name',...versions],counts,
  description:'原始 Node 测试名称逐项匹配。数字为通过耗时（毫秒），null 为当版未收录，skipped 为缺少外部资源。冒烟已计入主程序。各版不使用新增用例抵消旧用例。',suites}
}
if(require.main===module){
 const {suites,...head}=compare(process.argv.slice(2))
 const sections=Object.entries(suites).map(([k,rows])=>'    '+JSON.stringify(k)+': [\n'+
  rows.map(r=>'      '+JSON.stringify(r)).join(',\n')+'\n    ]')
 console.log(JSON.stringify(head,null,2).slice(0,-2)+',\n  "suites": {\n'+sections.join(',\n')+'\n  }\n}')
}
module.exports={compare}
