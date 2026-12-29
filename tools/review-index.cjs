'use strict'
// Inspect the index, including partially staged files. Never print a matched secret.
const {execFileSync}=require('node:child_process')
const {gunzipSync}=require('node:zlib')
const path=require('node:path')
const git=(...args)=>execFileSync('git',args,{cwd:path.resolve(__dirname,'..'),maxBuffer:128*1024*1024})
const list=(...args)=>git(...args).toString().split('\0').filter(Boolean)
const changed=new Set(list('diff','--cached','--name-only','--diff-filter=ACMRT','-z'))
const ignored=new Set(list('ls-files','-ci','--exclude-standard','-z'))
const entries=list('ls-files','-s','-z').map(s=>{
 const tab=s.indexOf('\t'),[mode,hash,stage]=s.slice(0,tab).split(' ')
 return {mode,hash,stage,file:s.slice(tab+1)}
})
const rules=[
 ['本机目录',/(?:[a-z]:[\\/]+(?:Users|Documents and Settings)|\/(?:Users|home))[/\\]+(?!public\b|default\b)[\p{L}\d._-]+/iu],
 ['私钥',/-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----/],
 ['凭据',/\b(?:gh[pousr]_[\w]{30,}|github_pat_[\w]{50,}|AKIA[A-Z0-9]{16}|sk-(?:proj-)?[\w-]{30,})\b/],
 ['带登录信息的链接',/https?:\/\/[^/\s:@]+:[^/\s@]+@/i],
 ['疑似密钥',/\b(?:api[_-]?key|auth[_-]?token|password|secret)\b["']?\s*[:=]\s*["'][\w./+=-]{16,}["']/i]
]
let issues=0,total=0
function flag(file,reason){
 console.error(reason,JSON.stringify(file))
 issues++
}
for(let i=0;i<entries.length;i+=64){
 const part=entries.slice(i,i+64)
 const data=execFileSync('git',['cat-file','--batch'],{cwd:path.resolve(__dirname,'..'),
  input:part.map(e=>e.hash+'\n').join(''),maxBuffer:128*1024*1024})
 let offset=0
 for(const {file,mode,stage,hash} of part){
  const end=data.indexOf(10,offset),[id,type,size]=data.toString('ascii',offset,end).split(' ')
  if(end<0||hash!==id||type!=='blob'||!Number.isSafeInteger(+size))throw Error('无法检查索引内容')
  let bytes=data.subarray(end+1,end+1+Number(size))
  total+=bytes.length
  offset=end+2+bytes.length
  if(stage!=='0'||!/^100(644|755)$/.test(mode))flag(file,'非普通文件或未合并')
  if(ignored.has(file)||/(^|\/)(?:\.qa|node_modules|dist|\.env(?!\.(?:example|sample)$)|[^/]*\.(?:log|bak|tmp|pem|key|pfx|exe|mca|tsbuildinfo))($|\/)/i.test(file))flag(file,'本地或生成文件')
  if(file.endsWith('.mcs')&&bytes[0]===31&&bytes[1]===139)bytes=gunzipSync(bytes,{maxOutputLength:64*1024*1024})
  const binary=bytes.subarray(0,8192).includes(0)
  if(changed.has(file)&&(binary||Number(size)>1024*1024||/\.(?:mcs|zip|jar)$/i.test(file)))flag(file,'需单独复核的大文件、二进制或工程')
  if(binary)continue
  const text=bytes.toString('utf8')
  for(const [name,rule] of rules)if(rule.test(text))flag(file,name)
 }
}
git('diff','--cached','--check')
console.log('索引文件 %d，合计 %s MiB，新增或修改 %d，待核对 %d',entries.length,(total/1048576).toFixed(1),changed.size,issues)
if(issues)process.exitCode=1
