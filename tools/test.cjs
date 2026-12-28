'use strict'
require('../tests/isolate-profile.cjs')
const path=require('node:path')
const fs=require('node:fs')
const cp=require('node:child_process')
const root=path.resolve(__dirname,'..')
process.chdir(root)
function node(args){
 const r=cp.spawnSync(process.execPath,args,{cwd:root,stdio:'inherit'})
 if(r.error)throw r.error
 if(r.status!==0)process.exit(r.status??1)
}
const suites=['world/test','engine/tests','tests']
const files=suites.flatMap(dir=>fs.readdirSync(dir).filter(f=>/\.test\.(cjs|mjs)$/.test(f)).map(f=>path.join(dir,f)))
node(['node_modules/typescript/bin/tsc','--noEmit'])
node(['tools/build.cjs'])
require('./build-pack-parser.cjs')
node(['--test','--test-concurrency=3',...files])
